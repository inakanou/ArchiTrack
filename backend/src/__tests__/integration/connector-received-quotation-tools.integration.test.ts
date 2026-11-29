/**
 * @fileoverview 受領見積書の一覧と詳細の操作の統合検証（claude-connector タスク 4.6）
 *
 * テスト用の実データベースで、操作の実行（`execute`）を呼び出しの文脈で直に呼んで確かめる。
 * /mcp の操作の表への登録と /mcp を通した確かめは結合のタスク（7）が持つ。
 * - 一覧は見積依頼の無いものを含めて、識別子・業者名・見積日・見積の区別・合計・原本の指紋・
 *   読取の確認と経路を、見積日の新しい順（同点は ID の昇順）に 1 回 50 件で返す（11.1）
 * - 論理削除された受領見積書と、論理削除された見積依頼の配下のものは、一覧にも詳細にも出ない（11.3）
 * - 詳細は一覧の欄・同じ指紋の件数・明細行を返す。同じ指紋の件数は同じ案件の生きているものだけを数える（11.2, 11.4）
 * - 明細行 300 行の受領見積書を、予算まで詰めた結果と続きの手掛かりで、重なりも抜けもなく全件取れる（4.1, 4.2）
 * - 範囲外・論理削除・親の食い違いは不在と同じ NOT_FOUND になる（2.4, 2.5）
 * - 出力の記録の内容（種別・案件・返した件数と ID）が返り、共通の手順で外部アプリつきの記録になる（3.1）
 *
 * 受領見積書の行は、論理削除と見積日・明細行の状態を直に作るため Prisma で作る。
 *
 * Requirements (claude-connector): 11.1, 11.2, 11.3, 11.4
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type { PrismaClient } from '../../generated/prisma/client.js';
import getPrismaClient from '../../db.js';
import { initRedis } from '../../redis.js';
import { getSharedRBACService } from '../../services/rbac.service.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { ReceivedQuotationService } from '../../services/received-quotation.service.js';
import { ExportAuditService } from '../../services/export-audit.service.js';
import { getSharedProjectScopeService } from '../../services/project-scope.service.js';
import { LocalStorageProvider } from '../../storage/local-storage.provider.js';
import { getSharedConnectorGuard } from '../../connector/connector-guard.js';
import {
  createResultBudget,
  ITEM_TEXT_FIELD_MAX_CHARS,
  RESULT_TARGET_CHARS,
} from '../../connector/result-budget.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  RunToolDeps,
  ToolOutcome,
} from '../../connector/connector.types.js';
import {
  createReceivedQuotationToolDefinitions,
  createReceivedQuotationTools,
  type GetReceivedQuotationResult,
  type ListReceivedQuotationsResult,
  type ReceivedQuotationToolDeps,
} from '../../connector/tools/received-quotation-tools.js';
import { seedPermissions, seedRolePermissions, seedRoles } from '../../utils/seed-helpers.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import { createTestUser } from './test-user-factory.js';

const MARK = 'test-cc46-rq-tools';
const MEMBER_ROLE = `${MARK}-member`;
const NO_PERMISSION_ROLE = `${MARK}-none`;
const CLIENT_ID = `${MARK}-client`;
/** 見積日がすべて同じ受領見積書の数（1 ページの 50 件を超える） */
const TIED_QUOTATION_COUNT = 55;
/** 明細行の多い受領見積書の行数 */
const MANY_LINE_COUNT = 300;
const MISSING_ID = '00000000-0000-4000-8000-000000000000';
const SHA_SHARED = 'd'.repeat(63) + '1';
const SHA_ALONE = 'e'.repeat(63) + '2';

/** 一覧と詳細の操作はアップロード先を使わない。呼ばれたら試験を失敗させる */
function unusedUploadSlotService(): ReceivedQuotationToolDeps['uploadSlotService'] {
  const unexpected = (): Promise<never> =>
    Promise.reject(new Error('読み取りの操作がアップロード先の使用のサービスを呼んだ'));
  return { claim: unexpected, release: unexpected, consume: unexpected };
}

function contextOf(userId: string): ConnectorCallContext {
  return {
    principal: { userId, clientId: CLIENT_ID, connectionId: `${MARK}-conn`, scopes: ['read'] },
    request: {
      requestId: `${MARK}-req`,
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.46',
      userAgent: 'Claude-User/1.0',
    },
    now: new Date('2026-11-28T00:00:00.000Z'),
  };
}

function expectOk<T>(outcome: ToolOutcome<T>): Extract<ToolOutcome<T>, { ok: true }> {
  if (!outcome.ok) {
    throw new Error(`操作が失敗した: ${outcome.error.code}`);
  }
  return outcome;
}

function errorCodeOf<T>(outcome: ToolOutcome<T>): string | null {
  return outcome.ok ? null : outcome.error.code;
}

/** 符号位置で n 字の文字（サロゲートペアを含む） */
function longText(prefix: string, n: number): string {
  const unit = '内装🏠';
  const body = Array.from(unit.repeat(Math.ceil(n / Array.from(unit).length)));
  return Array.from(`${prefix}${body.join('')}`)
    .slice(0, n)
    .join('');
}

describe('受領見積書の一覧と詳細の操作（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let storageRoot: string;
  let service: ReceivedQuotationService;
  let tools: ReturnType<typeof createReceivedQuotationToolDefinitions>;
  let memberId: string;
  let noPermissionId: string;
  let adminId: string;
  let tradingPartnerId: string;
  let alphaId: string;
  let tiedId: string;
  let outsideId: string;
  let liveRequestId: string;
  let deletedRequestId: string;
  /** 名前 → 受領見積書 ID */
  const quotations = new Map<string, string>();
  /** 見積日が同じ受領見積書の ID */
  const tiedQuotationIds: string[] = [];
  /** 明細行の多い受領見積書の明細行の ID（並び順、同点は ID の昇順） */
  let manyLineIds: string[] = [];
  let longRemarksLineId: string;

  function quotationId(name: string): string {
    const id = quotations.get(name);
    if (id === undefined) {
      throw new Error(`前提の欠落: 受領見積書 ${name} が無い`);
    }
    return id;
  }

  async function cleanup(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { email: { contains: MARK } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    const rbac = getSharedRBACService();
    for (const id of userIds) {
      await rbac.invalidateUserPermissionsCache(id);
    }
    const found = await prisma.project.findMany({
      where: { name: { contains: MARK } },
      select: { id: true },
    });
    const projectIds = found.map((p) => p.id);
    await deleteAuditLogsWithArchivePermission(prisma, {
      OR: [
        { actorId: { in: userIds } },
        { targetId: { in: userIds } },
        { targetId: { in: projectIds } },
      ],
    });
    // 明細行は受領見積書の削除に連なって消える
    await prisma.receivedQuotation.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.estimateRequest.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.projectStatusHistory.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.tradingPartner.deleteMany({ where: { name: { contains: MARK } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.rolePermission.deleteMany({
      where: { role: { name: { in: [MEMBER_ROLE, NO_PERMISSION_ROLE] } } },
    });
    await prisma.role.deleteMany({ where: { name: { in: [MEMBER_ROLE, NO_PERMISSION_ROLE] } } });
  }

  async function createUser(suffix: string, roleName: string): Promise<string> {
    const role = await prisma.role.findUnique({ where: { name: roleName } });
    if (!role) {
      throw new Error(`前提の欠落: ロール ${roleName} が試験 DB に無い`);
    }
    const user = await createTestUser(prisma, {
      email: `${MARK}-${suffix}@example.com`,
      displayName: `${MARK}-${suffix}`,
      passwordHash: 'not-used',
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    return user.id;
  }

  async function createProject(suffix: string, salesPersonId: string): Promise<string> {
    const project = await prisma.project.create({
      data: { name: `${MARK}-${suffix}`, salesPersonId, createdById: salesPersonId },
      select: { id: true },
    });
    return project.id;
  }

  async function insertQuotation(
    name: string,
    params: {
      projectId: string;
      submittedAt: string;
      estimateRequestId?: string;
      fileSha256?: string;
      quoteDiscriminator?: string;
      deletedAt?: Date;
      readingConfirmed?: boolean;
    }
  ): Promise<string> {
    const row = await prisma.receivedQuotation.create({
      data: {
        projectId: params.projectId,
        estimateRequestId: params.estimateRequestId ?? null,
        vendorName: `${MARK}-業者-${name}`,
        name: `${MARK}-${name}`,
        submittedAt: new Date(`${params.submittedAt}T00:00:00.000Z`),
        fileSha256: params.fileSha256 ?? null,
        quoteDiscriminator: params.quoteDiscriminator ?? '',
        deletedAt: params.deletedAt ?? null,
        ...(params.readingConfirmed === true
          ? {
              readingStatus: 'CONFIRMED' as const,
              readingConfirmedAt: new Date('2026-11-25T01:02:03.000Z'),
              readingConfirmationRoute: 'SCREEN' as const,
            }
          : {}),
      },
      select: { id: true },
    });
    quotations.set(name, row.id);
    return row.id;
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    await initRedis();
    await cleanup();
    await seedRoles(prisma);
    await seedPermissions(prisma);
    await seedRolePermissions(prisma);

    // estimate_request:read を持ち、project:read_all を持たないロール
    const member = await prisma.role.create({
      data: { name: MEMBER_ROLE, description: 'claude-connector タスク 4.6 の検証用' },
    });
    const permission = await prisma.permission.findFirstOrThrow({
      where: { resource: 'estimate_request', action: 'read' },
    });
    await prisma.rolePermission.create({
      data: { roleId: member.id, permissionId: permission.id },
    });
    await prisma.role.create({
      data: { name: NO_PERMISSION_ROLE, description: 'claude-connector タスク 4.6 の検証用' },
    });

    memberId = await createUser('member', MEMBER_ROLE);
    noPermissionId = await createUser('none', NO_PERMISSION_ROLE);
    adminId = await createUser('admin', 'admin');

    alphaId = await createProject('alpha', memberId);
    tiedId = await createProject('tied', memberId);
    outsideId = await createProject('outside', adminId);

    tradingPartnerId = (
      await prisma.tradingPartner.create({
        data: {
          name: `${MARK}-partner`,
          nameKana: 'テストキョウリョクギョウシャ',
          address: `${MARK}-東京都千代田区1-1-1`,
          email: 'cc46-partner@example.com',
          types: { create: [{ type: 'SUBCONTRACTOR' }] },
        },
        select: { id: true },
      })
    ).id;
    liveRequestId = (
      await prisma.estimateRequest.create({
        data: { projectId: alphaId, tradingPartnerId, name: `${MARK}-live-request` },
        select: { id: true },
      })
    ).id;
    deletedRequestId = (
      await prisma.estimateRequest.create({
        data: {
          projectId: alphaId,
          tradingPartnerId,
          name: `${MARK}-deleted-request`,
          deletedAt: new Date('2026-11-21T00:00:00.000Z'),
        },
        select: { id: true },
      })
    ).id;

    // alpha：見積依頼の配下・見積依頼なし・論理削除・論理削除された見積依頼の配下
    const manyId = await insertQuotation('many', {
      projectId: alphaId,
      submittedAt: '2026-11-22',
      estimateRequestId: liveRequestId,
      fileSha256: SHA_SHARED,
      quoteDiscriminator: '本体',
      readingConfirmed: true,
    });
    await insertQuotation('standalone', {
      projectId: alphaId,
      submittedAt: '2026-11-20',
      fileSha256: SHA_SHARED,
      quoteDiscriminator: '別途',
    });
    await insertQuotation('alone', {
      projectId: alphaId,
      submittedAt: '2026-11-18',
      fileSha256: SHA_ALONE,
    });
    await insertQuotation('deleted', {
      projectId: alphaId,
      submittedAt: '2026-11-25',
      fileSha256: SHA_SHARED,
      quoteDiscriminator: '消した',
      deletedAt: new Date('2026-11-26T00:00:00.000Z'),
    });
    await insertQuotation('under-deleted-request', {
      projectId: alphaId,
      submittedAt: '2026-11-24',
      estimateRequestId: deletedRequestId,
      fileSha256: SHA_SHARED,
      quoteDiscriminator: '依頼ごと消した',
    });
    // 他の案件の同じ指紋は数えない
    await insertQuotation('outside', {
      projectId: outsideId,
      submittedAt: '2026-11-19',
      fileSha256: SHA_SHARED,
      quoteDiscriminator: '外',
    });

    // 明細行 300 行。備考を 2,000 字まで埋め、1 回に入らないようにする。並び順は 2 行ずつ同点にする
    const rows = Array.from({ length: MANY_LINE_COUNT }, (_, i) => ({
      receivedQuotationId: manyId,
      sortOrder: Math.floor((MANY_LINE_COUNT - 1 - i) / 2),
      name: `${MARK}-明細-${i}`,
      specification: '規格',
      unit: 'm2',
      quantity: '12.5',
      unitPrice: '3400',
      amount: '42500',
      remarks: longText(`r${i}-`, i === 0 ? ITEM_TEXT_FIELD_MAX_CHARS + 300 : 1_900),
    }));
    await prisma.receivedQuotationLineItem.createMany({ data: rows });
    const created = await prisma.receivedQuotationLineItem.findMany({
      where: { receivedQuotationId: manyId },
      select: { id: true, sortOrder: true, name: true },
    });
    manyLineIds = [...created]
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((line) => line.id);
    const longLine = created.find((line) => line.name === `${MARK}-明細-0`);
    if (longLine === undefined) {
      throw new Error('前提の欠落: 長い備考の明細行が無い');
    }
    longRemarksLineId = longLine.id;

    // 同点の検証用：見積日がすべて同じ 55 件（並びは ID の昇順で決まる）
    for (let i = 0; i < TIED_QUOTATION_COUNT; i += 1) {
      tiedQuotationIds.push(
        await insertQuotation(`tied-${String(i).padStart(2, '0')}`, {
          projectId: tiedId,
          submittedAt: '2026-09-01',
        })
      );
    }

    storageRoot = await mkdtemp(join(tmpdir(), 'cc46-rq-tools-'));
    const storageProvider = new LocalStorageProvider({ basePath: storageRoot });
    await storageProvider.initialize();
    service = new ReceivedQuotationService({
      prisma,
      storageProvider,
      auditLogService: new AuditLogService({ prisma }),
    });
    tools = createReceivedQuotationToolDefinitions({
      guard: getSharedConnectorGuard(),
      receivedQuotationService: service,
      uploadSlotService: unusedUploadSlotService(),
    });
  });

  afterAll(async () => {
    await cleanup();
    await rm(storageRoot, { recursive: true, force: true });
  });

  describe('list_received_quotations（11.1, 11.3）', () => {
    it('見積依頼の無いものを含めて一覧の欄を見積日の新しい順に返し、論理削除と論理削除された見積依頼の配下を出さない', async () => {
      const outcome = expectOk(
        await tools.listReceivedQuotations.execute({ projectId: alphaId }, contextOf(memberId))
      );
      expect(outcome.data.receivedQuotations.map((q) => q.id)).toEqual([
        quotationId('many'),
        quotationId('standalone'),
        quotationId('alone'),
      ]);
      expect(outcome.data.receivedQuotations[0]).toEqual({
        id: quotationId('many'),
        name: `${MARK}-many`,
        estimateRequestId: liveRequestId,
        vendorName: `${MARK}-業者-many`,
        submittedAt: '2026-11-22',
        quoteDiscriminator: '本体',
        // 300 行 × 42,500 円
        totalAmount: 12_750_000,
        fileSha256: SHA_SHARED,
        readingStatus: 'CONFIRMED',
        readingConfirmedAt: '2026-11-25T01:02:03.000Z',
        readingConfirmationRoute: 'SCREEN',
      });
      expect(outcome.data.receivedQuotations[1]).toEqual({
        id: quotationId('standalone'),
        name: `${MARK}-standalone`,
        estimateRequestId: null,
        vendorName: `${MARK}-業者-standalone`,
        submittedAt: '2026-11-20',
        quoteDiscriminator: '別途',
        totalAmount: null,
        fileSha256: SHA_SHARED,
        readingStatus: 'UNCONFIRMED',
        readingConfirmedAt: null,
        readingConfirmationRoute: null,
      });
      expect(outcome.data.total).toBe(3);
      expect(outcome.data.nextCursor).toBeUndefined();
      expect(outcome.data.asOf).toBe('2026-11-28T00:00:00.000Z');
      // 明細行は一覧に入れない
      expect(JSON.stringify(outcome.data)).not.toContain(`${MARK}-明細-`);

      expect(outcome.export).toEqual({
        kind: 'connector_received_quotation_list',
        projectId: alphaId,
        targetIds: [quotationId('many'), quotationId('standalone'), quotationId('alone')],
        itemCount: 3,
      });
    });

    it('見積日が同じものは ID の昇順に並び、1 回 50 件と続きの手掛かりで重なりも抜けもなく取る', async () => {
      const ctx = contextOf(memberId);
      const expected = [...tiedQuotationIds].sort();

      const first = expectOk(
        await tools.listReceivedQuotations.execute({ projectId: tiedId }, ctx)
      );
      expect(first.data.total).toBe(TIED_QUOTATION_COUNT);
      expect(first.data.receivedQuotations.map((q) => q.id)).toEqual(expected.slice(0, 50));
      expect(first.export).toMatchObject({ itemCount: 50, targetIds: expected.slice(0, 50) });
      expect(typeof first.data.nextCursor).toBe('string');

      const second = expectOk(
        await tools.listReceivedQuotations.execute(
          { projectId: tiedId, cursor: first.data.nextCursor },
          ctx
        )
      );
      expect(second.data.receivedQuotations.map((q) => q.id)).toEqual(expected.slice(50));
      expect(second.data.nextCursor).toBeUndefined();
      expect(second.export).toMatchObject({ itemCount: 5, targetIds: expected.slice(50) });
    });

    it('別の案件の手掛かりは VALIDATION_FAILED にする', async () => {
      const ctx = contextOf(memberId);
      const first = expectOk(
        await tools.listReceivedQuotations.execute({ projectId: tiedId }, ctx)
      );
      const mismatched = await tools.listReceivedQuotations.execute(
        { projectId: alphaId, cursor: first.data.nextCursor },
        ctx
      );
      expect(errorCodeOf(mismatched)).toBe('VALIDATION_FAILED');
    });

    it('範囲外と存在しない案件は同じ NOT_FOUND にし、権限が無ければ FORBIDDEN にする', async () => {
      const ctx = contextOf(memberId);
      const outside = await tools.listReceivedQuotations.execute({ projectId: outsideId }, ctx);
      const missing = await tools.listReceivedQuotations.execute({ projectId: MISSING_ID }, ctx);
      expect(errorCodeOf(outside)).toBe('NOT_FOUND');
      expect(outside).toEqual(missing);
      const forbidden = await tools.listReceivedQuotations.execute(
        { projectId: alphaId },
        contextOf(noPermissionId)
      );
      expect(errorCodeOf(forbidden)).toBe('FORBIDDEN');
    });
  });

  describe('get_received_quotation（11.2, 11.3, 11.4）', () => {
    it('明細行 300 行を予算まで詰めて返し、続きの手掛かりで全件を重なりなく取る', async () => {
      const ctx = contextOf(memberId);
      const id = quotationId('many');
      const pages: Array<Extract<ToolOutcome<GetReceivedQuotationResult>, { ok: true }>> = [];
      let cursor: string | undefined;
      do {
        const page = expectOk(
          await tools.getReceivedQuotation.execute(
            { projectId: alphaId, receivedQuotationId: id, cursor },
            ctx
          )
        );
        pages.push(page);
        cursor = page.data.nextCursor;
      } while (cursor !== undefined && pages.length < 50);

      // 1 回に入らず、続きに分かれる
      expect(pages.length).toBeGreaterThan(1);
      expect(cursor).toBeUndefined();

      const all = pages.flatMap((p) => p.data.lineItems);
      expect(all).toHaveLength(MANY_LINE_COUNT);
      expect(all.map((l) => l.id)).toEqual(manyLineIds);

      // 1 回目だけが一覧の欄と同じ指紋の件数を持ち、2 回目からは明細行だけ
      const [first, ...rest] = pages;
      expect(first?.data.receivedQuotation).toMatchObject({
        id,
        estimateRequestId: liveRequestId,
        vendorName: `${MARK}-業者-many`,
        submittedAt: '2026-11-22',
        quoteDiscriminator: '本体',
        totalAmount: 12_750_000,
        fileSha256: SHA_SHARED,
        readingStatus: 'CONFIRMED',
        readingConfirmationRoute: 'SCREEN',
      });
      // 同じ案件の生きている standalone だけを数える（論理削除・論理削除された見積依頼の配下・他の案件は数えない）
      expect(first?.data.sharedOriginalCount).toBe(1);
      for (const page of rest) {
        expect(page.data.receivedQuotation).toBeUndefined();
        expect(page.data.sharedOriginalCount).toBeUndefined();
        expect(page.data.receivedQuotationId).toBe(id);
      }

      for (const page of pages) {
        // 結果の文字は詰める目安（145,000 字）に収まり、画像は返さない
        expect(JSON.stringify(page.data).length).toBeLessThanOrEqual(RESULT_TARGET_CHARS);
        expect(page.images).toBeUndefined();
        expect(page.data.lineItemCount).toBe(MANY_LINE_COUNT);
        // 出力の記録は、その回に返した明細行の件数と ID
        const lineIds = page.data.lineItems.map((l) => l.id);
        expect(page.export).toEqual({
          kind: 'connector_received_quotation_detail',
          projectId: alphaId,
          targetIds: [id, ...lineIds],
          itemCount: lineIds.length,
        });
      }

      // 金額と数量は数で返し、2,000 字を超える備考は切って欄の名前を示す
      const longLine = all.find((l) => l.id === longRemarksLineId);
      expect(longLine).toMatchObject({
        quantity: 12.5,
        unitPrice: 3400,
        amount: 42500,
        unit: 'm2',
        category: 'DIRECT',
        truncatedFields: ['remarks'],
      });
      expect(Array.from(longLine?.remarks ?? '').length).toBe(ITEM_TEXT_FIELD_MAX_CHARS);
      expect(all.filter((l) => l.truncatedFields !== undefined)).toHaveLength(1);
    });

    it('明細行の無い受領見積書も一覧の欄と空の明細行を返し、出力を記録する', async () => {
      const id = quotationId('alone');
      const outcome = expectOk(
        await tools.getReceivedQuotation.execute(
          { projectId: alphaId, receivedQuotationId: id },
          contextOf(memberId)
        )
      );
      expect(outcome.data.lineItems).toEqual([]);
      expect(outcome.data.lineItemCount).toBe(0);
      expect(outcome.data.sharedOriginalCount).toBe(0);
      expect(outcome.data.receivedQuotation).toMatchObject({ id, fileSha256: SHA_ALONE });
      expect(outcome.data.nextCursor).toBeUndefined();
      expect(outcome.export).toEqual({
        kind: 'connector_received_quotation_detail',
        projectId: alphaId,
        targetIds: [id],
        itemCount: 0,
      });
    });

    it('別の受領見積書や別の操作の手掛かりは VALIDATION_FAILED にする', async () => {
      const ctx = contextOf(memberId);
      const detail = expectOk(
        await tools.getReceivedQuotation.execute(
          { projectId: alphaId, receivedQuotationId: quotationId('many') },
          ctx
        )
      );
      const other = await tools.getReceivedQuotation.execute(
        {
          projectId: alphaId,
          receivedQuotationId: quotationId('standalone'),
          cursor: detail.data.nextCursor,
        },
        ctx
      );
      expect(errorCodeOf(other)).toBe('VALIDATION_FAILED');

      const list = expectOk(await tools.listReceivedQuotations.execute({ projectId: tiedId }, ctx));
      const otherTool = await tools.getReceivedQuotation.execute(
        {
          projectId: tiedId,
          receivedQuotationId: tiedQuotationIds[0]!,
          cursor: list.data.nextCursor,
        },
        ctx
      );
      expect(errorCodeOf(otherTool)).toBe('VALIDATION_FAILED');
    });

    it('論理削除・論理削除された見積依頼の配下・親の食い違い・範囲外・不在は同じ NOT_FOUND にし、範囲外だけを記録する', async () => {
      const ctx = contextOf(memberId);
      const run = (projectId: string, receivedQuotationId: string) =>
        tools.getReceivedQuotation.execute({ projectId, receivedQuotationId }, ctx);
      const before = new Date();

      const deleted = await run(alphaId, quotationId('deleted'));
      const underDeletedRequest = await run(alphaId, quotationId('under-deleted-request'));
      const mismatched = await run(tiedId, quotationId('many'));
      const outside = await run(outsideId, quotationId('outside'));
      const missing = await run(alphaId, MISSING_ID);
      expect(errorCodeOf(missing)).toBe('NOT_FOUND');
      expect(deleted).toEqual(missing);
      expect(underDeletedRequest).toEqual(missing);
      expect(mismatched).toEqual(missing);
      expect(outside).toEqual(missing);

      // 範囲内の食い違い・論理削除・不在は記録せず、範囲外の案件だけを外部アプリつきで記録する
      const logs = await prisma.auditLog.findMany({
        where: { action: 'PROJECT_SCOPE_DENIED', actorId: memberId, createdAt: { gte: before } },
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]?.targetId).toBe(outsideId);
      expect(logs[0]?.metadata).toMatchObject({ externalClientId: CLIENT_ID });
    });

    it('見積依頼の閲覧の権限が無ければ FORBIDDEN にする', async () => {
      const outcome = await tools.getReceivedQuotation.execute(
        { projectId: alphaId, receivedQuotationId: quotationId('many') },
        contextOf(noPermissionId)
      );
      expect(errorCodeOf(outcome)).toBe('FORBIDDEN');
    });
  });

  describe('共通の手順を通した出力の記録（3.1）', () => {
    function runDeps(): RunToolDeps {
      return {
        exportAudit: new ExportAuditService({
          auditLogService: new AuditLogService({ prisma }),
          scopeService: getSharedProjectScopeService(),
        }),
        budget: createResultBudget({ tool: 'run', target: {}, paging: 'list' }),
        logger: { error: vi.fn() },
      };
    }

    function textOf(result: Awaited<ReturnType<RegisteredTool['run']>>): string {
      expect(result.isError).toBeUndefined();
      expect(result.content).toHaveLength(1);
      const block = result.content[0];
      return block?.type === 'text' ? block.text : '';
    }

    it('一覧と詳細の結果が返した件数と ID で外部アプリつきに記録される', async () => {
      const registered = createReceivedQuotationTools({
        guard: getSharedConnectorGuard(),
        receivedQuotationService: service,
        uploadSlotService: unusedUploadSlotService(),
      });
      // 3 つ目は登録の書き込みの操作（タスク 6.2）
      expect(registered.map((t) => [t.name, t.scope])).toEqual([
        ['list_received_quotations', 'read'],
        ['get_received_quotation', 'read'],
        ['register_received_quotation', 'write'],
      ]);
      const [list, detail] = registered;
      const ctx = contextOf(memberId);
      const before = new Date();

      const listData = JSON.parse(
        textOf(await list!.run({ projectId: alphaId }, ctx, runDeps()))
      ) as ListReceivedQuotationsResult;
      expect(listData.receivedQuotations).toHaveLength(3);

      const detailText = textOf(
        await detail!.run(
          { projectId: alphaId, receivedQuotationId: quotationId('many') },
          ctx,
          runDeps()
        )
      );
      expect(detailText.length).toBeLessThanOrEqual(RESULT_TARGET_CHARS);
      const detailData = JSON.parse(detailText) as GetReceivedQuotationResult;
      const lineIds = detailData.lineItems.map((l) => l.id);
      expect(lineIds.length).toBeGreaterThan(0);

      const logs = await prisma.auditLog.findMany({
        where: { action: 'DATA_EXPORTED', actorId: memberId, createdAt: { gte: before } },
        orderBy: { createdAt: 'asc' },
      });
      expect(logs.map((l) => l.metadata)).toEqual([
        expect.objectContaining({
          kind: 'connector_received_quotation_list',
          projectId: alphaId,
          targetIds: listData.receivedQuotations.map((q) => q.id),
          itemCount: 3,
          externalClientId: CLIENT_ID,
        }),
        expect.objectContaining({
          kind: 'connector_received_quotation_detail',
          projectId: alphaId,
          targetIds: [quotationId('many'), ...lineIds],
          itemCount: lineIds.length,
          externalClientId: CLIENT_ID,
        }),
      ]);
    });

    it('入力の検査に通らない値は VALIDATION_FAILED と、欄と日本語の理由を返す', async () => {
      const [list, detail] = createReceivedQuotationTools({
        guard: getSharedConnectorGuard(),
        receivedQuotationService: service,
        uploadSlotService: unusedUploadSlotService(),
      });
      const ctx = contextOf(memberId);

      /** 結果の誤りの欄（path → reason）。英語の既定の文が混ざらないことも確かめる */
      async function fieldsOf(
        tool: RegisteredTool['run'],
        input: unknown
      ): Promise<Record<string, string>> {
        const result = await tool(input, ctx, runDeps());
        expect(result.isError).toBe(true);
        const block = result.content[0];
        const body = JSON.parse(block?.type === 'text' ? block.text : '') as {
          error: { code: string; fields: Array<{ path: string; reason: string }> };
        };
        expect(body.error.code).toBe('VALIDATION_FAILED');
        for (const field of body.error.fields) {
          expect(field.reason).not.toMatch(/Invalid input|Unrecognized key|expected/);
        }
        return Object.fromEntries(body.error.fields.map((f) => [f.path, f.reason]));
      }

      expect(await fieldsOf(list!.run, {})).toEqual({
        projectId: '案件の ID の形が正しくありません',
      });
      expect(await fieldsOf(list!.run, { projectId: alphaId, cursor: 1 })).toEqual({
        cursor: '続きの手掛かりは文字で指定してください',
      });
      expect(await fieldsOf(list!.run, { projectId: alphaId, cursor: '' })).toEqual({
        cursor: '続きの手掛かりが空です',
      });
      expect(await fieldsOf(list!.run, { projectId: alphaId, include: 'all' })).toEqual({
        input: '知らない欄があります（include）。この操作が受ける欄だけを渡してください',
      });
      expect(await fieldsOf(detail!.run, { projectId: alphaId, receivedQuotationId: 'x' })).toEqual(
        { receivedQuotationId: '受領見積書の ID の形が正しくありません' }
      );
      expect(await fieldsOf(detail!.run, 'many')).toEqual({
        input: '入力はオブジェクトで渡してください',
      });
    });
  });
});
