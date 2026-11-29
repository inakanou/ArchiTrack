/**
 * @fileoverview 受領見積書の登録の操作の統合検証（claude-connector タスク 6.2・6.3）
 *
 * テスト用の実データベースで、操作の実行（`execute`）を呼び出しの文脈で直に呼んで確かめる。
 * /mcp の操作の表への登録と /mcp を通した確かめは結合のタスク（7）が持つ。
 * - 見積依頼の有無で登録の文脈を決め、見積依頼の案件が指定の案件と合わなければ NOT_FOUND にする（10.1, 2.5）
 * - 確認済みと日時が添えられれば確認済み・確認者は接続した利用者・経路 ArchiBench、無ければ未確認にする（10.4, 10.5）
 * - 確認の日時の欠けと、受け付けた時刻より後の日時を拒み、何も保存しない（10.6）
 * - 二重登録は既存の受領見積書の識別子つきの DUPLICATE_ORIGINAL にする（10.7）
 * - 成功で識別子・指紋・読取の確認と経路・同じ指紋の件数を返す（10.8）
 * - 数量表の行のキーを受け取った文字のまま 1000 字（文字の数）まで保存する（10.9）
 * - 数量×単価と合わない金額と、正・負・0 の端数調整をそのまま保存する（10.10, 10.11）
 * - 作成の監査ログに出所と外部アプリが残る（3.2）
 *
 * - 原本の添付（タスク 6.3）：発行（issue）→ 受け取り（beginReceive・completeReceive）→ 登録の本当の経路で、
 *   原本を添えた登録の指紋がアップロードの応答の SHA-256 と一致し、アップロード先が使用済みになる（10.2）
 * - 別の案件・別の用途・まだ上げていない・使用済みのアップロード先を指定した登録は UPLOAD_SLOT_UNAVAILABLE で拒まれ、
 *   何も保存されない（10.3）
 * - 本当の経路で同じ原本を 2 度登録すると DUPLICATE_ORIGINAL になり、アップロード先が上げ済みに戻る（10.7）
 *   （途中の失敗で何も残らないことの網羅はタスク 6.4 が持つ）
 *
 * 6.2 の二重登録と指紋の確かめは、サービスの作成に原本を添えて渡す包みを通して、実のサービスが投げる誤りと
 * 実の DB の行で確かめる（本当の経路は上の 6.3 の確かめが持つ）。
 *
 * Requirements (claude-connector): 3.2, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createHash, randomUUID } from 'crypto';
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
  UploadSlotService,
  stagingKeyOf,
  type UploadPurpose,
} from '../../connector/upload/upload-slot.service.js';
import { createResultBudget } from '../../connector/result-budget.js';
import type {
  ConnectorCallContext,
  RunToolDeps,
  ToolOutcome,
} from '../../connector/connector.types.js';
import {
  createReceivedQuotationToolDefinitions,
  createReceivedQuotationTools,
  type ReceivedQuotationToolDeps,
  type RegisterReceivedQuotationResult,
} from '../../connector/tools/received-quotation-tools.js';
import {
  registerReceivedQuotationInputSchema,
  type RegisterReceivedQuotationInput,
} from '../../connector/tools/received-quotation-tools.schemas.js';
import { seedPermissions, seedRolePermissions, seedRoles } from '../../utils/seed-helpers.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import { createTestUser } from './test-user-factory.js';

const MARK = 'test-cc62-rq-register';
const MEMBER_ROLE = `${MARK}-member`;
const NO_PERMISSION_ROLE = `${MARK}-none`;
const CLIENT_ID = `${MARK}-client`;
const MISSING_ID = '00000000-0000-4000-8000-000000000000';
const PURPOSE: UploadPurpose = 'received_quotation_original';
const PDF = 'application/pdf';
const PUBLIC_ORIGIN = 'https://architrack.example.test';

function contextOf(userId: string): ConnectorCallContext {
  return {
    principal: {
      userId,
      clientId: CLIENT_ID,
      connectionId: `${MARK}-conn`,
      scopes: ['read', 'write'],
    },
    request: {
      requestId: `${MARK}-req`,
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.62',
      userAgent: 'Claude-User/1.0',
    },
    now: new Date(),
  };
}

function expectOk<T>(outcome: ToolOutcome<T>): Extract<ToolOutcome<T>, { ok: true }> {
  if (!outcome.ok) {
    throw new Error(`操作が失敗した: ${outcome.error.code} ${JSON.stringify(outcome.error)}`);
  }
  return outcome;
}

function expectError<T>(outcome: ToolOutcome<T>): Extract<ToolOutcome<T>, { ok: false }> {
  if (outcome.ok) {
    throw new Error('操作が成功した（失敗を期待した）');
  }
  return outcome;
}

/**
 * 符号位置でちょうど 1000 字の数量表の行のキー。前後の空白・サロゲートペア・結合文字（NFD）・全角の英数・
 * 区切りの記号を含め、trim・正規化・解釈のどれかが入れば値が変わるようにする
 */
function rawQuantityRowKey(): string {
  const head = '  ｋｅｙ:Ａ-1/が゙🏠\t';
  const tail = ' 末尾 ';
  const fill = Array.from('内装🏗️改修');
  const headLength = Array.from(head).length;
  const tailLength = Array.from(tail).length;
  const body = Array.from(
    { length: 1000 - headLength - tailLength },
    (_, i) => fill[i % fill.length]
  );
  return `${head}${body.join('')}${tail}`;
}

describe('受領見積書の登録の操作（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let storageRoot: string;
  let service: ReceivedQuotationService;
  let storageProvider: LocalStorageProvider;
  let uploadSlotService: UploadSlotService;
  let tools: ReturnType<typeof createReceivedQuotationToolDefinitions>;
  let memberId: string;
  let noPermissionId: string;
  let adminId: string;
  let tradingPartnerId: string;
  let alphaId: string;
  let betaId: string;
  let outsideId: string;
  let alphaRequestId: string;
  let deletedRequestId: string;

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
    const quotationIds = (
      await prisma.receivedQuotation.findMany({
        where: { projectId: { in: projectIds } },
        select: { id: true },
      })
    ).map((q) => q.id);
    await deleteAuditLogsWithArchivePermission(prisma, {
      OR: [
        { actorId: { in: userIds } },
        { targetId: { in: userIds } },
        { targetId: { in: projectIds } },
        { targetId: { in: quotationIds } },
      ],
    });
    await prisma.connectorUploadSlot.deleteMany({ where: { clientId: CLIENT_ID } });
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

  async function countQuotations(): Promise<number> {
    return prisma.receivedQuotation.count({
      where: { projectId: { in: [alphaId, betaId, outsideId] } },
    });
  }

  /** 明細行 1 行の最小の入力 */
  function simpleLine(name: string) {
    return { name, sortOrder: 0, quantity: 1, unitPrice: 1000 };
  }

  function baseInput(
    overrides: Partial<RegisterReceivedQuotationInput> = {}
  ): RegisterReceivedQuotationInput {
    return registerReceivedQuotationInputSchema.parse({
      projectId: alphaId,
      name: `${MARK}-見積`,
      submittedAt: '2026-11-20T00:00:00.000Z',
      vendorName: `${MARK}-業者`,
      lineItems: [simpleLine(`${MARK}-明細`)],
      ...overrides,
    });
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    await initRedis();
    await cleanup();
    await seedRoles(prisma);
    await seedPermissions(prisma);
    await seedRolePermissions(prisma);

    // estimate_request:update を持ち、project:read_all を持たないロール
    const member = await prisma.role.create({
      data: { name: MEMBER_ROLE, description: 'claude-connector タスク 6.2 の検証用' },
    });
    const permission = await prisma.permission.findFirstOrThrow({
      where: { resource: 'estimate_request', action: 'update' },
    });
    await prisma.rolePermission.create({
      data: { roleId: member.id, permissionId: permission.id },
    });
    await prisma.role.create({
      data: { name: NO_PERMISSION_ROLE, description: 'claude-connector タスク 6.2 の検証用' },
    });

    memberId = await createUser('member', MEMBER_ROLE);
    noPermissionId = await createUser('none', NO_PERMISSION_ROLE);
    adminId = await createUser('admin', 'admin');

    alphaId = await createProject('alpha', memberId);
    betaId = await createProject('beta', memberId);
    outsideId = await createProject('outside', adminId);

    tradingPartnerId = (
      await prisma.tradingPartner.create({
        data: {
          name: `${MARK}-partner`,
          nameKana: 'テストキョウリョクギョウシャ',
          address: `${MARK}-東京都千代田区1-1-1`,
          email: 'cc62-partner@example.com',
          types: { create: [{ type: 'SUBCONTRACTOR' }] },
        },
        select: { id: true },
      })
    ).id;
    alphaRequestId = (
      await prisma.estimateRequest.create({
        data: { projectId: alphaId, tradingPartnerId, name: `${MARK}-alpha-request` },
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

    storageRoot = await mkdtemp(join(tmpdir(), 'cc62-rq-register-'));
    storageProvider = new LocalStorageProvider({ basePath: storageRoot });
    await storageProvider.initialize();
    service = new ReceivedQuotationService({
      prisma,
      storageProvider,
      auditLogService: new AuditLogService({ prisma }),
    });
    uploadSlotService = new UploadSlotService({
      prisma,
      storage: storageProvider,
      auditLogService: new AuditLogService({ prisma }),
      publicOrigin: PUBLIC_ORIGIN,
    });
    tools = createReceivedQuotationToolDefinitions({
      guard: getSharedConnectorGuard(),
      receivedQuotationService: service,
      uploadSlotService,
    });
  });

  afterAll(async () => {
    await cleanup();
    await rm(storageRoot, { recursive: true, force: true });
  });

  describe('見積依頼の無い登録（10.1, 10.5, 10.8〜10.11, 3.2）', () => {
    it('行のキーを字のまま 1000 字まで、合わない金額と正・負・0 の端数調整をそのまま保存し、未確認で登録する', async () => {
      const key = rawQuantityRowKey();
      expect(Array.from(key)).toHaveLength(1000);
      // UTF-16 の単位では 1000 を超える（文字の数で数えることの確かめ）
      expect(key.length).toBeGreaterThan(1000);

      const input = baseInput({
        name: `${MARK}-未確認`,
        quoteNumber: '',
        overallConditions: '',
        siteLocation: '',
        useType: '',
        workConditions: '',
        lineItems: registerReceivedQuotationInputSchema.shape.lineItems.parse([
          {
            name: `${MARK}-行のキー`,
            sortOrder: 0,
            quantity: 2,
            unitPrice: 100,
            amount: 999,
            quantityRowKey: key,
            condition: '',
            classificationKey: '',
            referenceReason: '   ',
            conversion: { quantity: null, unit: null, unitPrice: null, basis: null },
          },
          { name: `${MARK}-端数+`, sortOrder: 1, category: 'ROUNDING', amount: 5 },
          { name: `${MARK}-端数-`, sortOrder: 2, category: 'ROUNDING', amount: -3 },
          { name: `${MARK}-端数0`, sortOrder: 3, category: 'ROUNDING', amount: 0 },
          {
            name: `${MARK}-換算`,
            sortOrder: 4,
            quantity: 3,
            unitPrice: 50,
            conversion: { quantity: 1.5, unit: 'm2', unitPrice: 100, basis: '面積で換算' },
            isReference: true,
            referenceReason: '参考の理由',
            quantityRowKey: '',
          },
        ]),
      });
      const before = new Date();
      const outcome = expectOk(
        await tools.registerReceivedQuotation.execute(input, contextOf(memberId))
      );

      // 書き込みの操作は出力の記録を持たない
      expect(outcome.export).toBeNull();
      expect(outcome.data).toEqual({
        receivedQuotationId: expect.any(String),
        fileSha256: null,
        readingStatus: 'UNCONFIRMED',
        readingConfirmationRoute: null,
        sharedOriginalCount: 0,
      } satisfies Record<keyof RegisterReceivedQuotationResult, unknown>);

      const saved = await prisma.receivedQuotation.findUniqueOrThrow({
        where: { id: outcome.data.receivedQuotationId },
        include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
      });
      expect(saved).toMatchObject({
        projectId: alphaId,
        estimateRequestId: null,
        vendorName: `${MARK}-業者`,
        readingStatus: 'UNCONFIRMED',
        readingConfirmedAt: null,
        readingConfirmedById: null,
        readingConfirmationRoute: null,
        netAmount: null,
        quoteNumber: null,
        overallConditions: null,
        siteLocation: null,
        useType: null,
        workConditions: null,
        quoteDiscriminator: '',
        fileSha256: null,
      });

      const [keyed, plus, minus, zero, converted] = saved.lineItems;
      // 10.9: 受け取った文字のまま（trim・正規化なし）
      expect(keyed?.quantityRowKey).toBe(key);
      // 10.10: 数量×単価（200）と合わない金額を保つ
      expect(Number(keyed?.amount)).toBe(999);
      expect(Number(keyed?.quantity)).toBe(2);
      expect(Number(keyed?.unitPrice)).toBe(100);
      // 6.1 の変換：'' と空白だけの理由は null、揃わない換算は null
      expect(keyed).toMatchObject({
        condition: null,
        classificationKey: null,
        referenceReason: null,
        conversionQuantity: null,
        conversionUnit: null,
        conversionUnitPrice: null,
        conversionBasis: null,
        category: 'DIRECT',
        isReference: false,
      });
      // 10.11: 正・負・0 の端数調整
      expect([plus, minus, zero].map((line) => [line?.category, Number(line?.amount)])).toEqual([
        ['ROUNDING', 5],
        ['ROUNDING', -3],
        ['ROUNDING', 0],
      ]);
      // 換算が揃えば 4 列に分ける。金額が無ければ数量×単価で求める（画面と同じ）
      expect(converted).toMatchObject({
        conversionUnit: 'm2',
        conversionBasis: '面積で換算',
        isReference: true,
        referenceReason: '参考の理由',
        quantityRowKey: null,
      });
      expect(Number(converted?.conversionQuantity)).toBe(1.5);
      expect(Number(converted?.conversionUnitPrice)).toBe(100);
      expect(Number(converted?.amount)).toBe(150);

      // 3.2: 作成の監査ログに実行した利用者と外部アプリが残る
      const logs = await prisma.auditLog.findMany({
        where: {
          action: 'RECEIVED_QUOTATION_CREATED',
          targetId: saved.id,
          createdAt: { gte: before },
        },
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]?.actorId).toBe(memberId);
      expect(logs[0]?.metadata).toEqual({
        source: 'claude_connector',
        externalClientId: CLIENT_ID,
      });
    });

    it('1000 字を超える行のキーは入力の検査で拒む', () => {
      const parsed = registerReceivedQuotationInputSchema.safeParse({
        projectId: alphaId,
        name: `${MARK}-長すぎ`,
        submittedAt: '2026-11-20T00:00:00.000Z',
        vendorName: `${MARK}-業者`,
        lineItems: [{ name: 'x', sortOrder: 0, quantityRowKey: `${rawQuantityRowKey()}あ` }],
      });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues.map((i) => i.path.join('.'))).toEqual([
        'lineItems.0.quantityRowKey',
      ]);
    });

    it('業者名の無い見積依頼なしの登録は VALIDATION_FAILED にし、何も保存しない', async () => {
      const before = await countQuotations();
      const { vendorName: _omitted, ...rest } = baseInput();
      const outcome = expectError(
        await tools.registerReceivedQuotation.execute(rest, contextOf(memberId))
      );
      expect(outcome.error.code).toBe('VALIDATION_FAILED');
      expect(await countQuotations()).toBe(before);
    });

    it('取引先の ID を渡す見積依頼なしの登録は、その取引先に紐づけ、業者名を取引先の名前にする', async () => {
      const outcome = expectOk(
        await tools.registerReceivedQuotation.execute(
          baseInput({
            name: `${MARK}-取引先`,
            // 取引先を選んだときは、送られた業者名ではなく取引先の名前を使う（画面と同じ。44.5）
            vendorName: `${MARK}-送った業者名`,
            tradingPartnerId,
          }),
          contextOf(memberId)
        )
      );
      const saved = await prisma.receivedQuotation.findUniqueOrThrow({
        where: { id: outcome.data.receivedQuotationId },
      });
      expect(saved).toMatchObject({
        projectId: alphaId,
        estimateRequestId: null,
        tradingPartnerId,
        vendorName: `${MARK}-partner`,
      });

      // 業者名を省いても、取引先の名前で登録する
      const { vendorName: _omitted, ...withoutVendorName } = baseInput({
        name: `${MARK}-取引先-業者名なし`,
        tradingPartnerId,
      });
      const second = expectOk(
        await tools.registerReceivedQuotation.execute(withoutVendorName, contextOf(memberId))
      );
      expect(
        await prisma.receivedQuotation.findUniqueOrThrow({
          where: { id: second.data.receivedQuotationId },
          select: { tradingPartnerId: true, vendorName: true },
        })
      ).toEqual({ tradingPartnerId, vendorName: `${MARK}-partner` });
    });
  });

  describe('見積依頼のある登録と確認済み（10.1, 10.4, 2.5）', () => {
    it('見積依頼の配下に確認済み・確認者は接続した利用者・日時は送られた値・経路 ArchiBench で登録する', async () => {
      const confirmedAt = '2026-11-27T09:00:00+09:00';
      const outcome = expectOk(
        await tools.registerReceivedQuotation.execute(
          baseInput({
            name: `${MARK}-確認済み`,
            estimateRequestId: alphaRequestId,
            vendorName: undefined,
            readingConfirmation: { confirmedAt },
          }),
          contextOf(memberId)
        )
      );
      expect(outcome.data).toEqual({
        receivedQuotationId: expect.any(String),
        fileSha256: null,
        readingStatus: 'CONFIRMED',
        readingConfirmationRoute: 'ARCHIBENCH',
        sharedOriginalCount: 0,
      });

      const saved = await prisma.receivedQuotation.findUniqueOrThrow({
        where: { id: outcome.data.receivedQuotationId },
      });
      expect(saved).toMatchObject({
        projectId: alphaId,
        estimateRequestId: alphaRequestId,
        // 業者名と取引先は見積依頼から写す
        vendorName: `${MARK}-partner`,
        tradingPartnerId,
        readingStatus: 'CONFIRMED',
        readingConfirmedById: memberId,
        readingConfirmationRoute: 'ARCHIBENCH',
      });
      expect(saved.readingConfirmedAt?.toISOString()).toBe(new Date(confirmedAt).toISOString());

      const log = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'RECEIVED_QUOTATION_CREATED', targetId: saved.id },
      });
      expect(log.metadata).toEqual({ source: 'claude_connector', externalClientId: CLIENT_ID });
    });

    it('見積依頼の案件が合わない・論理削除された・存在しない見積依頼は同じ NOT_FOUND にし、何も保存しない', async () => {
      const before = await countQuotations();
      const ctx = contextOf(memberId);
      const run = (projectId: string, estimateRequestId: string) =>
        tools.registerReceivedQuotation.execute(
          baseInput({ projectId, estimateRequestId, vendorName: undefined }),
          ctx
        );

      const mismatched = expectError(await run(betaId, alphaRequestId));
      const deleted = expectError(await run(alphaId, deletedRequestId));
      const missing = expectError(await run(alphaId, MISSING_ID));
      expect(missing.error.code).toBe('NOT_FOUND');
      expect(missing.error.retryable).toBe(false);
      expect(mismatched).toEqual(missing);
      expect(deleted).toEqual(missing);
      expect(await countQuotations()).toBe(before);
    });

    it('範囲外の案件は NOT_FOUND、権限が無ければ FORBIDDEN にし、何も保存しない', async () => {
      const before = await countQuotations();
      const outside = expectError(
        await tools.registerReceivedQuotation.execute(
          baseInput({ projectId: outsideId }),
          contextOf(memberId)
        )
      );
      expect(outside.error.code).toBe('NOT_FOUND');
      const forbidden = expectError(
        await tools.registerReceivedQuotation.execute(baseInput(), contextOf(noPermissionId))
      );
      expect(forbidden.error.code).toBe('FORBIDDEN');
      expect(await countQuotations()).toBe(before);
    });
  });

  describe('確認の日時の誤り（10.6）', () => {
    it('受け付けた時刻より後の日時と、欠けた日時は VALIDATION_FAILED にし、何も保存しない', async () => {
      const before = await countQuotations();
      const ctx = contextOf(memberId);
      const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();

      const futureOutcome = expectError(
        await tools.registerReceivedQuotation.execute(
          baseInput({ readingConfirmation: { confirmedAt: future } }),
          ctx
        )
      );
      expect(futureOutcome.error.code).toBe('VALIDATION_FAILED');
      expect(futureOutcome.error.fields?.map((f) => f.path)).toEqual([
        'readingConfirmation.confirmedAt',
      ]);

      // 検査を通らない値が実行に届いても（空の日時）、確認済みにしない
      const emptyOutcome = expectError(
        await tools.registerReceivedQuotation.execute(
          { ...baseInput(), readingConfirmation: { confirmedAt: '' } },
          ctx
        )
      );
      expect(emptyOutcome.error.code).toBe('VALIDATION_FAILED');
      expect(emptyOutcome.error.fields?.map((f) => f.path)).toEqual([
        'readingConfirmation.confirmedAt',
      ]);

      // 入力の検査：確認済みの指定に日時が無ければ拒む
      const [, , register] = createReceivedQuotationTools({
        guard: getSharedConnectorGuard(),
        receivedQuotationService: service,
        uploadSlotService,
      });
      const result = await register!.run(
        { ...baseInput(), readingConfirmation: {} },
        ctx,
        runDeps()
      );
      expect(result.isError).toBe(true);
      const block = result.content[0];
      const body = JSON.parse(block?.type === 'text' ? block.text : '') as {
        error: { code: string; fields: Array<{ path: string }> };
      };
      expect(body.error.code).toBe('VALIDATION_FAILED');
      expect(body.error.fields.map((f) => f.path)).toEqual(['readingConfirmation.confirmedAt']);

      expect(await countQuotations()).toBe(before);
    });
  });

  describe('アップロード先の原本の添付（10.2, 10.3, 10.7。タスク 6.3）', () => {
    /** 受け取りの応答（受け口が返す {slotId, sha256, size} と同じ値） */
    interface UploadResponse {
      readonly slotId: string;
      readonly sha256: string;
      readonly size: number;
    }

    function pdfBody(label: string): Buffer {
      return Buffer.from(`%PDF-1.4 ${MARK} ${label} ${randomUUID()}`);
    }

    /** 発行（5.1 の issue）だけを行い、まだ上げていないアップロード先を作る */
    async function issueSlot(projectId: string): Promise<{ slotId: string; token: string }> {
      const issued = await uploadSlotService.issue(contextOf(memberId), {
        projectId,
        purpose: PURPOSE,
        fileName: '見積書.pdf',
        contentType: PDF,
      });
      if (!issued.ok) {
        throw new Error(`発行が失敗した: ${issued.error.code}`);
      }
      return { slotId: issued.value.slotId, token: issued.value.token };
    }

    /** 発行 → 受け取り（受け口が呼ぶ beginReceive と completeReceive）の本当の経路で原本を上げる */
    async function uploadOriginal(projectId: string, body: Buffer): Promise<UploadResponse> {
      const { slotId, token } = await issueSlot(projectId);
      const begun = await uploadSlotService.beginReceive({
        slotId,
        token,
        contentType: PDF,
        contentLength: body.length,
      });
      if (!begun.ok) {
        throw new Error(`受け取りの開始が失敗した: ${begun.status}`);
      }
      const received = await uploadSlotService.completeReceive(slotId, body, body.length);
      if (!received.ok) {
        throw new Error(`受け取りが失敗した: ${received.status}`);
      }
      return { slotId: received.slotId, sha256: received.sha256, size: received.size };
    }

    async function slotOf(slotId: string) {
      return prisma.connectorUploadSlot.findUniqueOrThrow({ where: { id: slotId } });
    }

    /** 拒まれた登録の後に、アップロード先の状態と仮置きのファイルが変わっていないことを確かめる */
    async function expectRejected(
      input: RegisterReceivedQuotationInput,
      slotId: string,
      expectedStatus: 'ISSUED' | 'UPLOADED' | 'CONSUMED'
    ): Promise<void> {
      const before = await countQuotations();
      const slotBefore = await slotOf(slotId);
      const outcome = expectError(
        await tools.registerReceivedQuotation.execute(input, contextOf(memberId))
      );
      expect(outcome.error).toMatchObject({ code: 'UPLOAD_SLOT_UNAVAILABLE', retryable: false });
      expect(await countQuotations()).toBe(before);
      const slotAfter = await slotOf(slotId);
      expect(slotAfter.status).toBe(expectedStatus);
      expect(slotAfter.claimedAt).toEqual(slotBefore.claimedAt);
      expect(slotAfter.consumedAt).toEqual(slotBefore.consumedAt);
    }

    it('原本を添えた登録の指紋はアップロードの応答の SHA-256 と一致し、アップロード先は使用済みになって仮置きが消える', async () => {
      const body = pdfBody('指紋');
      const uploaded = await uploadOriginal(alphaId, body);
      // 応答の SHA-256 は上げた中身の SHA-256（16 進の小文字 64 字）
      expect(uploaded.sha256).toBe(createHash('sha256').update(body).digest('hex'));
      expect(uploaded.size).toBe(body.length);

      const registered = expectOk(
        await tools.registerReceivedQuotation.execute(
          baseInput({
            name: `${MARK}-原本の添付`,
            quoteDiscriminator: '指紋',
            uploadSlotId: uploaded.slotId,
          }),
          contextOf(memberId)
        )
      );
      expect(registered.data.fileSha256).toBe(uploaded.sha256);

      const row = await prisma.receivedQuotation.findUniqueOrThrow({
        where: { id: registered.data.receivedQuotationId },
      });
      expect(row).toMatchObject({
        projectId: alphaId,
        fileSha256: uploaded.sha256,
        fileName: '見積書.pdf',
        fileMimeType: PDF,
        fileSize: body.length,
      });
      // 原本は受領見積書の格納先に、上げた中身のまま保存される
      expect(row.filePath).not.toBeNull();
      const stored = await storageProvider.get(row.filePath!);
      expect(stored?.equals(body)).toBe(true);

      const slot = await slotOf(uploaded.slotId);
      expect(slot.status).toBe('CONSUMED');
      expect(slot.consumedAt).not.toBeNull();
      expect(await storageProvider.get(stagingKeyOf(uploaded.slotId))).toBeNull();
    });

    it('使用済みのアップロード先を指定した登録は拒まれ、何も保存しない', async () => {
      const uploaded = await uploadOriginal(alphaId, pdfBody('使用済み'));
      expectOk(
        await tools.registerReceivedQuotation.execute(
          baseInput({
            name: `${MARK}-使用済み-1`,
            quoteDiscriminator: '使用済み-1',
            uploadSlotId: uploaded.slotId,
          }),
          contextOf(memberId)
        )
      );
      expect((await slotOf(uploaded.slotId)).status).toBe('CONSUMED');

      // 見積の区別を変えても（二重登録にならない入力でも）、使用済みのアップロード先は使えない
      await expectRejected(
        baseInput({
          name: `${MARK}-使用済み-2`,
          quoteDiscriminator: '使用済み-2',
          uploadSlotId: uploaded.slotId,
        }),
        uploaded.slotId,
        'CONSUMED'
      );
    });

    it('別の案件で発行したアップロード先を指定した登録は拒まれ、何も保存せず、アップロード先も上げ済みのまま残る', async () => {
      const uploaded = await uploadOriginal(betaId, pdfBody('別の案件'));
      await expectRejected(
        baseInput({ name: `${MARK}-別の案件`, uploadSlotId: uploaded.slotId }),
        uploaded.slotId,
        'UPLOADED'
      );
      expect(await storageProvider.get(stagingKeyOf(uploaded.slotId))).not.toBeNull();
    });

    it('別の用途で発行したアップロード先を指定した登録は拒まれ、何も保存しない', async () => {
      const uploaded = await uploadOriginal(alphaId, pdfBody('別の用途'));
      // 発行の入口は受領見積書の原本の用途しか受けないので、行の用途を直に別の値にする
      await prisma.connectorUploadSlot.update({
        where: { id: uploaded.slotId },
        data: { purpose: 'site_survey_photo' },
      });
      await expectRejected(
        baseInput({ name: `${MARK}-別の用途`, uploadSlotId: uploaded.slotId }),
        uploaded.slotId,
        'UPLOADED'
      );
    });

    it('まだ上げていないアップロード先を指定した登録は拒まれ、何も保存しない', async () => {
      const { slotId } = await issueSlot(alphaId);
      await expectRejected(
        baseInput({ name: `${MARK}-未アップロード`, uploadSlotId: slotId }),
        slotId,
        'ISSUED'
      );
    });

    it('本当の経路で同じ原本を 2 度登録すると、2 度目は DUPLICATE_ORIGINAL になり、そのアップロード先は上げ済みに戻る', async () => {
      const body = pdfBody('二重');
      const first = await uploadOriginal(alphaId, body);
      const second = await uploadOriginal(alphaId, Buffer.from(body));
      expect(second.sha256).toBe(first.sha256);

      const registered = expectOk(
        await tools.registerReceivedQuotation.execute(
          baseInput({
            name: `${MARK}-二重-1`,
            quoteDiscriminator: '二重',
            uploadSlotId: first.slotId,
          }),
          contextOf(memberId)
        )
      );
      expect(registered.data.fileSha256).toBe(first.sha256);

      const before = await countQuotations();
      const duplicate = expectError(
        await tools.registerReceivedQuotation.execute(
          baseInput({
            name: `${MARK}-二重-2`,
            quoteDiscriminator: '二重',
            uploadSlotId: second.slotId,
          }),
          contextOf(memberId)
        )
      );
      expect(duplicate.error).toMatchObject({
        code: 'DUPLICATE_ORIGINAL',
        retryable: false,
        existingId: registered.data.receivedQuotationId,
      });
      expect(await countQuotations()).toBe(before);

      const slot = await slotOf(second.slotId);
      expect(slot.status).toBe('UPLOADED');
      expect(slot.claimedAt).toBeNull();
      expect(slot.consumedAt).toBeNull();
      // 戻したアップロード先の仮置きは残る（入力を直して使い直せる）
      expect(await storageProvider.get(stagingKeyOf(second.slotId))).not.toBeNull();
    });
  });

  describe('二重登録と同じ指紋の件数（10.7, 10.8）', () => {
    it('同じ案件の同じ指紋・同じ見積の区別は既存の識別子つきの DUPLICATE_ORIGINAL にし、区別が違えば同じ指紋の件数を返す', async () => {
      const buffer = Buffer.from(`${MARK}-原本の中身`);
      const sha = createHash('sha256').update(buffer).digest('hex');
      // 6.3 が行う原本の添付の代わりに、サービスの作成へ原本を添える
      const withOriginal: ReceivedQuotationToolDeps['receivedQuotationService'] = {
        findByProjectId: (...args) => service.findByProjectId(...args),
        findById: (...args) => service.findById(...args),
        countSharedOriginals: (...args) => service.countSharedOriginals(...args),
        create: (context, input, actorId) =>
          service.create(
            context,
            {
              ...input,
              file: {
                buffer,
                originalName: 'quote.pdf',
                mimeType: 'application/pdf',
                size: buffer.length,
              },
            },
            actorId
          ),
      };
      const register = createReceivedQuotationToolDefinitions({
        guard: getSharedConnectorGuard(),
        receivedQuotationService: withOriginal,
        uploadSlotService,
      }).registerReceivedQuotation;
      const ctx = contextOf(memberId);

      const first = expectOk(
        await register.execute(
          baseInput({ name: `${MARK}-原本-1`, quoteDiscriminator: '本体' }),
          ctx
        )
      );
      expect(first.data.fileSha256).toBe(sha);
      expect(first.data.sharedOriginalCount).toBe(0);

      const before = await countQuotations();
      const duplicate = expectError(
        await register.execute(
          baseInput({ name: `${MARK}-原本-2`, quoteDiscriminator: '本体' }),
          ctx
        )
      );
      expect(duplicate.error).toMatchObject({
        code: 'DUPLICATE_ORIGINAL',
        retryable: false,
        existingId: first.data.receivedQuotationId,
      });
      expect(await countQuotations()).toBe(before);

      const other = expectOk(
        await register.execute(
          baseInput({ name: `${MARK}-原本-3`, quoteDiscriminator: '別途' }),
          ctx
        )
      );
      expect(other.data).toEqual({
        receivedQuotationId: expect.any(String),
        fileSha256: sha,
        readingStatus: 'UNCONFIRMED',
        readingConfirmationRoute: null,
        sharedOriginalCount: 1,
      });
    });
  });

  describe('共通の手順を通した登録（runTool）', () => {
    it('書き込みの範囲の操作として登録の結果を返し、出力の記録をしない', async () => {
      const registered = createReceivedQuotationTools({
        guard: getSharedConnectorGuard(),
        receivedQuotationService: service,
        uploadSlotService,
      });
      expect(registered.map((t) => [t.name, t.scope])).toEqual([
        ['list_received_quotations', 'read'],
        ['get_received_quotation', 'read'],
        ['register_received_quotation', 'write'],
      ]);
      const register = registered[2]!;
      expect(register.meta.annotations.readOnlyHint).toBe(false);
      const before = new Date();

      const result = await register.run(
        {
          projectId: alphaId,
          name: `${MARK}-手順`,
          submittedAt: '2026-11-20T00:00:00.000Z',
          vendorName: `${MARK}-業者`,
          lineItems: [simpleLine(`${MARK}-手順の明細`)],
        },
        contextOf(memberId),
        runDeps()
      );
      expect(result.isError).toBeUndefined();
      const block = result.content[0];
      const data = JSON.parse(
        block?.type === 'text' ? block.text : ''
      ) as RegisterReceivedQuotationResult;
      expect(data.readingStatus).toBe('UNCONFIRMED');
      expect(
        await prisma.receivedQuotation.count({ where: { id: data.receivedQuotationId } })
      ).toBe(1);
      expect(
        await prisma.auditLog.count({
          where: { action: 'DATA_EXPORTED', actorId: memberId, createdAt: { gte: before } },
        })
      ).toBe(0);
    });
  });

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
});
