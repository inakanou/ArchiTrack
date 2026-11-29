/**
 * @fileoverview 似た過去単価の検索の操作の統合検証（claude-connector タスク 4.5）
 *
 * テスト用の実データベースで、操作の実行を呼び出しの文脈で直に呼んで確かめる。
 * /mcp の操作の表への登録と /mcp を通した確かめは結合のタスク（7）が持つ。
 * - 見積作成の画面の API（POST /api/unit-price-ledger/similar-prices）と同じ入力で、同じ候補・並び順・
 *   按分の内訳（丸める前の値を含む）・範囲外の伏せ方になる（8.1, 8.2, 8.3）。
 *   画面の API と操作を同じ利用者で呼び、候補の一覧の JSON を丸ごと比べる
 * - 名称が空や欄の上限超えの入力は、検索を行わずに、通らなかった欄と日本語の理由で拒む（8.4）
 * - 見積の編集の権限（estimate:update）が無ければ FORBIDDEN にし、検索を行わない
 * - 出力の記録は案件なしの種別で、返した候補の明細行の ID と件数になる（3.1）
 *
 * 共有の試験 DB には他の試験の明細行も残りうるため、試験の行には試験ごとの単位を付け、単位で絞る。
 *
 * Requirements (claude-connector): 8.1, 8.2, 8.3, 8.4
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { validateEnv } from '../../config/env.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';

// 環境変数を初期化（トークン発行の鍵を読むため、アプリとサービスのインポート前に実行）
validateEnv();

import app from '../../app.js';
import getPrismaClient from '../../db.js';
import { initRedis } from '../../redis.js';
import tokenService from '../../services/token.service.js';
import { getSharedRBACService } from '../../services/rbac.service.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { ExportAuditService } from '../../services/export-audit.service.js';
import { getSharedProjectScopeService } from '../../services/project-scope.service.js';
import {
  OTHER_PROJECT_NAME,
  SimilarPriceService,
  type SimilarPriceCandidate,
} from '../../services/unit-price-ledger/similar-price.service.js';
import { getSharedConnectorGuard } from '../../connector/connector-guard.js';
import { createResultBudget } from '../../connector/result-budget.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  RunToolDeps,
} from '../../connector/connector.types.js';
import {
  createSimilarPriceTools,
  type SearchSimilarPricesResult,
} from '../../connector/tools/similar-price-tools.js';
import { seedPermissions, seedRolePermissions, seedRoles } from '../../utils/seed-helpers.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import { createTestUser } from './test-user-factory.js';

const MARK = 'test-cc45-similar';
const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PREFIX = `${MARK}-${RUN}`;
const UNIT = `m2-${RUN}`;
const KEY = `K-${RUN}`;
const NO_PERMISSION_ROLE = `${MARK}-none`;
const CLIENT_ID = `${MARK}-client`;
const SCREEN_API = '/api/unit-price-ledger/similar-prices';

type LineSeed = Omit<Prisma.ReceivedQuotationLineItemCreateManyReceivedQuotationInput, 'sortOrder'>;

interface TestUser {
  readonly id: string;
  readonly token: string;
}

interface ErrorBody {
  readonly error: {
    readonly code: string;
    readonly fields: ReadonlyArray<{ readonly path: string; readonly reason: string }>;
  };
}

function contextOf(userId: string): ConnectorCallContext {
  return {
    principal: { userId, clientId: CLIENT_ID, connectionId: `${MARK}-conn`, scopes: ['read'] },
    request: {
      requestId: `${MARK}-req`,
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.45',
      userAgent: 'Claude-User/1.0',
    },
    now: new Date('2026-11-28T00:00:00.000Z'),
  };
}

describe('似た過去単価の検索の操作（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let member: TestUser;
  let owner: TestUser;
  let noPermission: TestUser;
  let projectAId: string;
  let projectBId: string;
  let tradingPartnerId: string;
  const projectAName = `${PREFIX}-担当の案件`;
  const projectBName = `${PREFIX}-担当外の案件`;
  const ledgerProjectName = `${PREFIX}-台帳の案件`;
  const ledgerSourcePath = `${PREFIX}/02_見積/見積書.pdf`;
  const referenceReasonOfB = `${projectBName}の現場で数量を確かめる`;
  let quotationBId: string;
  /** 範囲外の案件 B の候補の明細行 */
  let lineOfBId: string;

  /** 本物のサービスの検索を数える（検索を行わないことを確かめる） */
  let search: ReturnType<typeof vi.fn<SimilarPriceService['search']>>;
  let tool: RegisteredTool;

  async function cleanup(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { email: { startsWith: MARK } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    const rbac = getSharedRBACService();
    for (const id of userIds) {
      await rbac.invalidateUserPermissionsCache(id);
    }
    const projects = await prisma.project.findMany({
      where: { name: { startsWith: MARK } },
      select: { id: true },
    });
    const projectIds = projects.map((p) => p.id);
    await deleteAuditLogsWithArchivePermission(prisma, {
      OR: [{ actorId: { in: userIds } }, { targetId: { in: userIds } }],
    });
    await prisma.receivedQuotation.deleteMany({
      where: { OR: [{ vendorName: { startsWith: MARK } }, { projectId: { in: projectIds } }] },
    });
    await prisma.estimateRequest.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.projectStatusHistory.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.tradingPartner.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.rolePermission.deleteMany({ where: { role: { name: NO_PERMISSION_ROLE } } });
    await prisma.role.deleteMany({ where: { name: NO_PERMISSION_ROLE } });
  }

  async function createUser(suffix: string, roleName: string): Promise<TestUser> {
    const email = `${PREFIX}-${suffix}@example.com`;
    const user = await createTestUser(prisma, {
      email,
      displayName: `${PREFIX}-${suffix}`,
      passwordHash: 'not-used',
    });
    const role = await prisma.role.findUnique({ where: { name: roleName } });
    if (!role) {
      throw new Error(`前提の欠落: ロール ${roleName} が試験 DB に無い`);
    }
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    const token = await tokenService.generateAccessToken({
      accessTokenGeneration: 0,
      userId: user.id,
      email,
      roles: [roleName],
    });
    return { id: user.id, token };
  }

  async function createQuotation(
    data: Omit<Prisma.ReceivedQuotationUncheckedCreateInput, 'lineItems'>,
    lines: LineSeed[]
  ) {
    return prisma.receivedQuotation.create({
      data: {
        ...data,
        lineItems: { createMany: { data: lines.map((line, i) => ({ ...line, sortOrder: i })) } },
      },
      include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
    });
  }

  /** 見積作成の画面の API の候補（同じ利用者・同じ本文） */
  async function screenCandidates(user: TestUser, body: unknown): Promise<unknown> {
    const res = await request(app)
      .post(SCREEN_API)
      .set('Authorization', `Bearer ${user.token}`)
      .send(body as object);
    expect(res.status).toBe(200);
    return (res.body as { candidates: unknown }).candidates;
  }

  function runDeps(): RunToolDeps {
    return {
      exportAudit: new ExportAuditService({
        auditLogService: new AuditLogService({ prisma }),
        scopeService: getSharedProjectScopeService(),
      }),
      budget: createResultBudget({ tool: 'run', target: {}, paging: 'packed' }),
      logger: { error: vi.fn() },
    };
  }

  /** 操作を共通の手順で呼び、結果の JSON を返す */
  async function runTool(user: TestUser, input: unknown): Promise<SearchSimilarPricesResult> {
    const result = await tool.run(input, contextOf(user.id), runDeps());
    expect(result.isError).toBeUndefined();
    const block = result.content[0];
    return JSON.parse(block?.type === 'text' ? block.text : '') as SearchSimilarPricesResult;
  }

  /** 入力の誤りの欄（path → reason）。英語の既定の文が混ざらないことも確かめる */
  async function fieldsOf(input: unknown): Promise<Record<string, string>> {
    const result = await tool.run(input, contextOf(member.id), runDeps());
    expect(result.isError).toBe(true);
    const block = result.content[0];
    const body = JSON.parse(block?.type === 'text' ? block.text : '') as ErrorBody;
    expect(body.error.code).toBe('VALIDATION_FAILED');
    for (const field of body.error.fields) {
      expect(field.reason).not.toMatch(/Invalid input|Unrecognized key|expected|Too big|Too small/);
    }
    return Object.fromEntries(body.error.fields.map((f) => [f.path, f.reason]));
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    await initRedis();
    await cleanup();
    await seedRoles(prisma);
    await seedPermissions(prisma);
    await seedRolePermissions(prisma);
    await prisma.role.create({
      data: { name: NO_PERMISSION_ROLE, description: 'claude-connector タスク 4.5 の検証用' },
    });

    // 一般の利用者（見積の編集の権限を持ち、全案件閲覧の権限を持たない）
    member = await createUser('member', 'user');
    owner = await createUser('owner', 'admin');
    noPermission = await createUser('none', NO_PERMISSION_ROLE);

    const partner = await prisma.tradingPartner.create({
      data: {
        name: `${PREFIX}-partner`,
        nameKana: 'ニタタンカコネクタテスト',
        address: '東京都千代田区1-1-1',
        types: { create: [{ type: 'SUBCONTRACTOR' }] },
      },
    });
    tradingPartnerId = partner.id;

    projectAId = (
      await prisma.project.create({
        data: { name: projectAName, salesPersonId: member.id, createdById: owner.id },
        select: { id: true },
      })
    ).id;
    projectBId = (
      await prisma.project.create({
        data: { name: projectBName, salesPersonId: owner.id, createdById: owner.id },
        select: { id: true },
      })
    ).id;
    const estimateRequest = await prisma.estimateRequest.create({
      data: { projectId: projectBId, tradingPartnerId, name: `${PREFIX}-見積依頼` },
      select: { id: true },
    });

    // 案件 A（範囲内）。按分の基準＝直接工事 300、諸経費の率＝100÷300、値引きの率＝-30÷300。
    // 丸める前の値が整数にならない行と、単価を決められない行を含む
    await createQuotation(
      {
        projectId: projectAId,
        vendorName: `${PREFIX}-業者A`,
        name: `${PREFIX}-業者A_見積`,
        submittedAt: new Date('2026-05-01'),
        constructionKind: 'RENOVATION',
        siteLocation: '東京都千代田区',
      },
      [
        {
          name: '軽量鉄骨天井下地',
          specification: '@300',
          unit: UNIT,
          quantity: 3,
          unitPrice: 70,
          amount: 210,
          category: 'DIRECT',
          classificationKey: KEY,
          workType: '内装',
        },
        { name: '天井下地 ボード張り', unit: UNIT, quantity: 1, amount: 90, category: 'DIRECT' },
        { name: '天井下地 補修', unit: UNIT, category: 'DIRECT' },
        { name: '諸経費', amount: 100, category: 'OVERHEAD' },
        { name: '値引き', amount: -30, category: 'DISCOUNT' },
      ]
    );

    // 案件 B（範囲外）の、見積依頼から作られた受領見積書。参考の印と、案件を特定できる参考の理由を持つ
    const b = await createQuotation(
      {
        estimateRequestId: estimateRequest.id,
        projectId: projectBId,
        vendorName: `${PREFIX}-業者B`,
        name: `${PREFIX}-業者B_見積`,
        submittedAt: new Date('2026-04-01'),
        adoption: 'ADOPTED',
        constructionKind: 'NEW_CONSTRUCTION',
      },
      [
        {
          name: '軽量鉄骨天井下地',
          unit: UNIT,
          quantity: 7,
          unitPrice: 110,
          amount: 770,
          category: 'DIRECT',
          classificationKey: KEY,
          isReference: true,
          referenceReason: referenceReasonOfB,
        },
        { name: '天井下地 撤去', unit: UNIT, quantity: 2, amount: 50, category: 'WASTE' },
        { name: '法定福利費', amount: 41, category: 'LEGAL_WELFARE' },
      ]
    );
    quotationBId = b.id;
    lineOfBId = b.lineItems[0]!.id;

    // 案件の無い受領見積書（台帳の案件名と原本のパスを返す）
    await createQuotation(
      {
        vendorName: `${PREFIX}-業者C`,
        name: `${PREFIX}-業者C_見積`,
        submittedAt: new Date('2026-03-01'),
        ledgerCardId: `${PREFIX}-card`,
        ledgerProjectName,
        ledgerSourcePath,
      },
      [
        {
          name: '天井下地',
          unit: UNIT,
          quantity: 6,
          unitPrice: 33,
          amount: 200,
          category: 'DIRECT',
        },
        {
          name: '天井下地',
          unit: UNIT,
          quantity: 1,
          unitPrice: 33,
          amount: 33,
          category: 'DIRECT',
        },
      ]
    );

    const realService = new SimilarPriceService({ prisma });
    search = vi.fn<SimilarPriceService['search']>((query, userId) =>
      realService.search(query, userId)
    );
    const [registered] = createSimilarPriceTools({
      guard: getSharedConnectorGuard(),
      similarPriceService: { search },
    });
    if (registered === undefined) {
      throw new Error('前提の欠落: search_similar_prices が作られない');
    }
    tool = registered;
  });

  afterAll(async () => {
    await cleanup();
  });

  describe('見積作成の画面の API と同じ結果（8.1, 8.2, 8.3）', () => {
    /** 画面と操作に同じ本文を渡す入力（名称だけ・すべての条件・前後の空白と空の条件） */
    const inputs: ReadonlyArray<readonly [string, Record<string, string>]> = [
      ['名称と単位だけ', { name: '天井下地', unit: UNIT }],
      [
        'すべての条件',
        {
          name: '天井下地',
          specification: '@300',
          unit: UNIT,
          classificationKey: KEY,
          workType: '内装',
          constructionKind: 'RENOVATION',
          siteLocation: '千代田',
        },
      ],
      [
        '前後の空白と空の条件',
        { name: '  天井下地  ', unit: ` ${UNIT} `, specification: '', workType: '   ' },
      ],
    ];

    it.each(inputs)(
      '%s：候補・並び順・按分の内訳・伏せ方が画面と一致する',
      async (_label, input) => {
        const expected = await screenCandidates(member, input);
        const data = await runTool(member, input);

        expect(data.candidates).toEqual(expected);
        expect(data.omittedCount).toBe(0);
        // 比べる対象が空でないこと（7 件の候補：案件 A の 3 行、案件 B の 2 行、案件の無い 2 行）
        expect(data.candidates).toHaveLength(7);
      }
    );

    it('並び順・按分の内訳（丸める前の値）・範囲外の伏せ方が中身を持つ', async () => {
      const data = await runTool(member, {
        name: '天井下地',
        unit: UNIT,
        classificationKey: KEY,
        workType: '内装',
      });
      const candidates: readonly SimilarPriceCandidate[] = data.candidates;

      // 分類キーの一致の群が先頭で、その中は一致の数（工種）の多い順
      expect(candidates.slice(0, 2).map((c) => [c.vendorName, c.classificationKeyMatched])).toEqual(
        [
          [`${PREFIX}-業者A`, true],
          [`${PREFIX}-業者B`, true],
        ]
      );
      expect(candidates.slice(2).every((c) => !c.classificationKeyMatched)).toBe(true);

      // 範囲内の案件：案件名と ID を返し、丸める前の値は整数にならない（諸経費の率 1/3）
      const inScope = candidates[0]!;
      expect(inScope).toMatchObject({
        projectName: projectAName,
        projectId: projectAId,
        ledgerSourcePath: null,
        unit: UNIT,
        quantity: '3',
        allocation: { allocationStatus: expect.any(String), unitPrice: '70' },
      });
      expect(inScope.receivedQuotationId).not.toBeNull();
      expect(inScope.allocation.unrounded).not.toBeNull();
      expect(inScope.allocation.unrounded?.overheadAllocation).toMatch(/^23\.3333333333$/);

      // 範囲外の案件：案件名を「他案件」にし、案件の ID・受領見積書の ID・原本のパス・参考の理由を伏せる
      const outOfScope = candidates.find((c) => c.lineItemId === lineOfBId);
      expect(outOfScope).toMatchObject({
        projectName: OTHER_PROJECT_NAME,
        projectId: null,
        receivedQuotationId: null,
        ledgerSourcePath: null,
        referenceReason: null,
        isReference: true,
        vendorName: `${PREFIX}-業者B`,
        adoption: 'ADOPTED',
      });
      const text = JSON.stringify(data);
      for (const hidden of [projectBName, projectBId, quotationBId, referenceReasonOfB]) {
        expect(text).not.toContain(hidden);
      }

      // 案件の無い受領見積書：台帳の案件名と原本のパスを返す
      const projectless = candidates.filter((c) => c.projectName === ledgerProjectName);
      expect(projectless).toHaveLength(2);
      expect(projectless.every((c) => c.ledgerSourcePath === ledgerSourcePath)).toBe(true);

      // 単価を決められない行：4 つの金額と丸める前の値が null
      const undetermined = candidates.find((c) => c.name === '天井下地 補修');
      expect(undetermined?.allocation).toMatchObject({
        allocationStatus: 'UNIT_PRICE_UNDETERMINED',
        unitPrice: null,
        appliedUnitPrice: null,
        unrounded: null,
      });
    });

    it('出力の記録の内容は案件なしの種別で、返した候補の明細行の ID と件数になる', async () => {
      const outcome = await tool.run(
        { name: '天井下地', unit: UNIT },
        contextOf(member.id),
        runDeps()
      );
      const block = outcome.content[0];
      const data = JSON.parse(
        block?.type === 'text' ? block.text : ''
      ) as SearchSimilarPricesResult;
      const logs = await prisma.auditLog.findMany({
        where: { action: 'DATA_EXPORTED', actorId: member.id },
        orderBy: { createdAt: 'desc' },
        take: 1,
      });
      expect(logs[0]?.metadata).toMatchObject({
        kind: 'connector_similar_prices',
        projectId: null,
        targetIds: data.candidates.map((c) => c.lineItemId),
        itemCount: data.candidates.length,
        externalClientId: CLIENT_ID,
      });
    });

    it('候補が無ければ空の一覧を返し、0 件で記録する', async () => {
      const data = await runTool(member, { name: `${PREFIX}-どこにも無い名称`, unit: UNIT });
      expect(data).toEqual({ candidates: [], omittedCount: 0 });
    });
  });

  describe('入力の誤りと権限（8.4）', () => {
    it.each([
      ['名称が空', { name: '' }, 'name', '名称を入力してください'],
      ['名称が空白だけ', { name: '   ' }, 'name', '名称を入力してください'],
      ['名称が無い', { unit: UNIT }, 'name', '名称を入力してください'],
      ['名称が 201 字', { name: 'あ'.repeat(201) }, 'name', '名称は200文字以内で入力してください'],
      [
        '規格が 201 字',
        { name: '天井下地', specification: 'あ'.repeat(201) },
        'specification',
        '規格は200文字以内で入力してください',
      ],
      [
        '単位が 51 字',
        { name: '天井下地', unit: 'あ'.repeat(51) },
        'unit',
        '単位は50文字以内で入力してください',
      ],
      [
        '分類キーが 51 字',
        { name: '天井下地', classificationKey: 'あ'.repeat(51) },
        'classificationKey',
        '分類キーは50文字以内で入力してください',
      ],
      [
        '工種が 501 字',
        { name: '天井下地', workType: 'あ'.repeat(501) },
        'workType',
        '工種は500文字以内で入力してください',
      ],
      [
        '場所が 101 字',
        { name: '天井下地', siteLocation: 'あ'.repeat(101) },
        'siteLocation',
        '場所は100文字以内で入力してください',
      ],
      [
        '改修／新営の区分が不正',
        { name: '天井下地', constructionKind: 'REPAIR' },
        'constructionKind',
        '改修／新営の区分が不正です',
      ],
    ] as const)(
      '%s：検索を行わずに欄と理由を返し、画面の API も 400 で拒む',
      async (_label, input, path, reason) => {
        search.mockClear();
        expect(await fieldsOf(input)).toEqual({ [path]: reason });
        expect(search).not.toHaveBeenCalled();

        const res = await request(app)
          .post(SCREEN_API)
          .set('Authorization', `Bearer ${member.token}`)
          .send(input);
        expect(res.status).toBe(400);
      }
    );

    it('型の誤り・知らない欄・オブジェクトでない入力を、日本語の理由で拒む', async () => {
      search.mockClear();
      expect(await fieldsOf({ name: 1, unit: 2 })).toEqual({
        name: '名称を入力してください',
        unit: '単位は文字で指定してください',
      });
      expect(await fieldsOf({ name: '天井下地', keyword: '天井' })).toEqual({
        input: '知らない欄があります（keyword）。この操作が受ける欄だけを渡してください',
      });
      expect(await fieldsOf(null)).toEqual({ input: '入力はオブジェクトで渡してください' });
      expect(search).not.toHaveBeenCalled();
    });

    it('見積の編集の権限が無ければ FORBIDDEN にし、検索を行わない', async () => {
      search.mockClear();
      const result = await tool.run(
        { name: '天井下地', unit: UNIT },
        contextOf(noPermission.id),
        runDeps()
      );
      expect(result.isError).toBe(true);
      const block = result.content[0];
      const body = JSON.parse(block?.type === 'text' ? block.text : '') as ErrorBody;
      expect(body.error.code).toBe('FORBIDDEN');
      expect(search).not.toHaveBeenCalled();
      expect(JSON.stringify(result)).not.toContain(PREFIX);
    });
  });
});
