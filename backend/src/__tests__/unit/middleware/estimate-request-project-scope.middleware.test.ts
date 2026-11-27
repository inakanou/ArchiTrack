/**
 * @fileoverview 見積依頼・受領見積書・内訳書の ID から案件 ID を引く解決関数と範囲の判定部品の単体テスト
 * （estimate-request タスク103.1）
 *
 * 判定は ProjectScopeService の偽物で与え、応答は本番のエラーハンドラーで組み立てる。
 * 本物の経路への適用は統合テスト（estimate-request-project-scope.api.integration.test.ts）が確かめる。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import type { ProjectAccessDecision } from '../../../services/project-scope.service.js';
import type { PrismaClient } from '../../../generated/prisma/client.js';

const mockPrisma = vi.hoisted(() => ({
  estimateRequest: { findUnique: vi.fn() },
  receivedQuotation: { findUnique: vi.fn() },
  itemizedStatement: { findUnique: vi.fn() },
}));

vi.mock('../../../db.js', () => ({
  default: () => mockPrisma,
}));

import {
  findProjectIdOfReceivedQuotation,
  requireBodyItemizedStatementProjectScope,
  requireEstimateRequestProjectScope,
  requireProjectParamScope,
  requireReceivedQuotationProjectScope,
} from '../../../middleware/estimate-request-project-scope.middleware.js';
import { errorHandler } from '../../../middleware/errorHandler.middleware.js';

const USER_ID = 'user-1';
const DECISIONS: Record<string, ProjectAccessDecision> = {
  'project-in-scope': 'allowed',
  'project-sibling-in-scope': 'allowed',
  'project-out-of-scope': 'out_of_scope',
};

function fakeScope() {
  return {
    evaluateProjectAccess: vi.fn(
      async (_userId: string, projectId: string): Promise<ProjectAccessDecision> =>
        DECISIONS[projectId] ?? 'not_found'
    ),
  };
}

function buildApp(
  method: 'get' | 'post',
  paths: string[],
  guard: express.RequestHandler
): { app: express.Express; reached: ReturnType<typeof vi.fn> } {
  const reached = vi.fn();
  const app = express();
  app.use(express.json());
  app.use((req: Request, _res: Response, next: NextFunction) => {
    req.user = { userId: USER_ID, email: 'user@example.com' } as Request['user'];
    next();
  });
  app[method](paths, guard, (_req: Request, res: Response) => {
    reached();
    res.status(200).json({ ok: true });
  });
  app.use(errorHandler);
  return { app, reached };
}

const audit = { createLog: vi.fn().mockResolvedValue({}) };

beforeEach(() => {
  vi.clearAllMocks();
});

/** 範囲外の 404 が不在の 404 と同じ汎用の本文で、案件 ID を含まないことを確かめる */
function expectGenericNotFound(body: Record<string, unknown>): void {
  expect(body.code).toBe('NOT_FOUND');
  // 要求の経路を写す instance を除いて、案件 ID を含まない
  const { instance: _instance, ...rest } = body;
  expect(JSON.stringify(rest)).not.toContain('project-');
}

describe('見積依頼・受領見積書・案件の ID からの解決関数', () => {
  it('見積依頼の ID から引いた案件が範囲内なら通し、範囲外・見積依頼の不在は同じ汎用の 404 にして範囲外だけを記録する', async () => {
    const scope = fakeScope();
    const { app, reached } = buildApp(
      'get',
      ['/estimate-requests/:id'],
      requireEstimateRequestProjectScope('id', { scopeService: scope, auditLogService: audit })
    );

    mockPrisma.estimateRequest.findUnique.mockResolvedValueOnce({ projectId: 'project-in-scope' });
    await request(app).get('/estimate-requests/er-1').expect(200);
    expect(mockPrisma.estimateRequest.findUnique).toHaveBeenCalledWith({
      where: { id: 'er-1' },
      select: { projectId: true },
    });

    mockPrisma.estimateRequest.findUnique.mockResolvedValueOnce({
      projectId: 'project-out-of-scope',
    });
    const outOfScope = await request(app).get('/estimate-requests/er-2').expect(404);
    mockPrisma.estimateRequest.findUnique.mockResolvedValueOnce(null);
    const missing = await request(app).get('/estimate-requests/er-3').expect(404);

    expectGenericNotFound(outOfScope.body);
    expect(outOfScope.body.detail).toBe(missing.body.detail);
    expect(reached).toHaveBeenCalledTimes(1);
    expect(audit.createLog).toHaveBeenCalledTimes(1);
    expect(audit.createLog.mock.calls[0]?.[0]).toMatchObject({
      action: 'PROJECT_SCOPE_DENIED',
      targetId: 'project-out-of-scope',
    });
  });

  it('二重マウントで経路の案件 ID と見積依頼の案件が食い違い、見積依頼の案件が範囲内のときは、不在と同じ 404 にし、記録しない（42.11）', async () => {
    const scope = fakeScope();
    const { app, reached } = buildApp(
      'get',
      ['/projects/:projectId/estimate-requests/:id'],
      requireEstimateRequestProjectScope('id', { scopeService: scope, auditLogService: audit })
    );

    mockPrisma.estimateRequest.findUnique.mockResolvedValueOnce({ projectId: 'project-in-scope' });
    await request(app).get('/projects/project-in-scope/estimate-requests/er-1').expect(200);
    expect(reached).toHaveBeenCalledTimes(1);

    // 見積依頼の不在: 汎用の 404 で記録しない
    mockPrisma.estimateRequest.findUnique.mockResolvedValueOnce(null);
    const missing = await request(app)
      .get('/projects/project-in-scope/estimate-requests/er-0')
      .expect(404);

    // 見積依頼の案件は範囲内だが、経路の案件と食い違う（経路の誤り）
    mockPrisma.estimateRequest.findUnique.mockResolvedValueOnce({ projectId: 'project-in-scope' });
    const misrouted = await request(app)
      .get('/projects/project-other/estimate-requests/er-1')
      .expect(404);
    expectGenericNotFound(misrouted.body);
    expect(misrouted.body.detail).toBe(missing.body.detail);
    expect(reached).toHaveBeenCalledTimes(1);
    expect(audit.createLog).not.toHaveBeenCalled();
    // 経路の案件（project-other）は判定しない
    expect(scope.evaluateProjectAccess).not.toHaveBeenCalledWith(USER_ID, 'project-other');
  });

  it('二重マウントで経路の案件 ID と見積依頼の案件が食い違い、見積依頼の案件が範囲外のときは、不在と同じ 404 にし、見積依頼の案件を対象に 1 件記録する（42.11）', async () => {
    const scope = fakeScope();
    const { app, reached } = buildApp(
      'get',
      ['/projects/:projectId/estimate-requests/:id'],
      requireEstimateRequestProjectScope('id', { scopeService: scope, auditLogService: audit })
    );

    mockPrisma.estimateRequest.findUnique.mockResolvedValueOnce(null);
    const missing = await request(app)
      .get('/projects/project-in-scope/estimate-requests/er-9')
      .expect(404);

    // 見積依頼の案件が範囲外で、経路の案件（範囲内）と食い違う
    mockPrisma.estimateRequest.findUnique.mockResolvedValueOnce({
      projectId: 'project-out-of-scope',
    });
    const mismatched = await request(app)
      .get('/projects/project-in-scope/estimate-requests/er-2')
      .expect(404);
    expectGenericNotFound(mismatched.body);
    expect(mismatched.body.detail).toBe(missing.body.detail);
    expect(reached).not.toHaveBeenCalled();
    expect(scope.evaluateProjectAccess).toHaveBeenCalledWith(USER_ID, 'project-out-of-scope');
    expect(scope.evaluateProjectAccess).not.toHaveBeenCalledWith(USER_ID, 'project-in-scope');
    expect(audit.createLog).toHaveBeenCalledTimes(1);
    expect(audit.createLog.mock.calls[0]?.[0]).toMatchObject({
      action: 'PROJECT_SCOPE_DENIED',
      targetId: 'project-out-of-scope',
    });
  });

  it('受領見積書の ID は受領見積書の案件の列で案件を引く（43.12。design の D1）', async () => {
    const scope = fakeScope();
    const { app, reached } = buildApp(
      'get',
      ['/quotations/:quotationId'],
      requireReceivedQuotationProjectScope('quotationId', {
        scopeService: scope,
        auditLogService: audit,
      })
    );

    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce({
      estimateRequestId: 'er-1',
      projectId: 'project-in-scope',
    });
    await request(app).get('/quotations/q-1').expect(200);
    // 経路の見積依頼との照合のため、受領見積書の見積依頼の ID も引く（42.12）
    expect(mockPrisma.receivedQuotation.findUnique).toHaveBeenCalledWith({
      where: { id: 'q-1' },
      select: { estimateRequestId: true, projectId: true },
    });

    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce({
      estimateRequestId: 'er-2',
      projectId: 'project-out-of-scope',
    });
    expectGenericNotFound((await request(app).get('/quotations/q-2').expect(404)).body);
    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce(null);
    expectGenericNotFound((await request(app).get('/quotations/q-3').expect(404)).body);
    expect(reached).toHaveBeenCalledTimes(1);
  });

  /**
   * 見積依頼の配下の経路（`/api/estimate-requests/:id/quotations/:quotationId`）では、受領見積書が
   * 経路の見積依頼に属さなければ範囲の内外にかかわらず不在と同じ汎用の 404 にし、受領見積書の
   * 実際の案件が範囲外のときだけ記録する（タスク106.1、user-authentication の要件39.8）
   *
   * @requirement estimate-request/REQ-42.12
   */
  it('見積依頼の配下の経路で、経路の見積依頼に属さない受領見積書は不在と同じ汎用の 404 にし、受領見積書の案件が範囲外のときだけ記録する（42.12）', async () => {
    const scope = fakeScope();
    const { app, reached } = buildApp(
      'get',
      ['/estimate-requests/:id/quotations/:quotationId'],
      requireReceivedQuotationProjectScope('quotationId', {
        scopeService: scope,
        auditLogService: audit,
      })
    );

    // 経路の見積依頼に属する受領見積書は通る
    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce({
      estimateRequestId: 'er-1',
      projectId: 'project-in-scope',
    });
    await request(app).get('/estimate-requests/er-1/quotations/q-1').expect(200);
    expect(reached).toHaveBeenCalledTimes(1);

    // 受領見積書の不在: 汎用の 404 で記録しない
    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce(null);
    const missing = await request(app).get('/estimate-requests/er-1/quotations/q-0').expect(404);
    expectGenericNotFound(missing.body);

    // 範囲内の別の見積依頼（同じ案件）の受領見積書（経路の誤り）: 不在と同じ汎用の 404 で記録しない
    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce({
      estimateRequestId: 'er-sibling',
      projectId: 'project-in-scope',
    });
    const sibling = await request(app)
      .get('/estimate-requests/er-1/quotations/q-sibling')
      .expect(404);
    expectGenericNotFound(sibling.body);
    expect(sibling.body.detail).toBe(missing.body.detail);
    expect(JSON.stringify(sibling.body)).not.toContain('er-sibling');
    expect(audit.createLog).not.toHaveBeenCalled();

    // 範囲外の案件の受領見積書: 不在と同じ汎用の 404 で、受領見積書の案件を対象に 1 件記録する
    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce({
      estimateRequestId: 'er-foreign',
      projectId: 'project-out-of-scope',
    });
    const foreign = await request(app)
      .get('/estimate-requests/er-1/quotations/q-foreign')
      .expect(404);
    expectGenericNotFound(foreign.body);
    expect(foreign.body.detail).toBe(missing.body.detail);
    expect(audit.createLog).toHaveBeenCalledTimes(1);
    expect(audit.createLog.mock.calls[0]?.[0]).toMatchObject({
      action: 'PROJECT_SCOPE_DENIED',
      targetId: 'project-out-of-scope',
    });

    expect(reached).toHaveBeenCalledTimes(1);
    // 経路の見積依頼そのものは引かない（記録の対象は受領見積書の実際の案件）
    expect(mockPrisma.estimateRequest.findUnique).not.toHaveBeenCalled();
  });

  it('見積依頼の ID を持たない経路（/api/quotations）では、受領見積書の見積依頼と照合せずに従来どおり判定する', async () => {
    const scope = fakeScope();
    const { app, reached } = buildApp(
      'get',
      ['/quotations/:quotationId'],
      requireReceivedQuotationProjectScope('quotationId', {
        scopeService: scope,
        auditLogService: audit,
      })
    );

    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce({
      estimateRequestId: 'er-sibling',
      projectId: 'project-sibling-in-scope',
    });
    await request(app).get('/quotations/q-sibling').expect(200);
    expect(reached).toHaveBeenCalledTimes(1);
    expect(audit.createLog).not.toHaveBeenCalled();
  });

  /**
   * 見積依頼に紐づかない受領見積書（案件の文脈。タスク113.1）は、受領見積書の案件の列で範囲を判定する。
   * 案件の無い受領見積書は不在と同じ汎用の 404 にし、記録しない
   *
   * @requirement estimate-request/REQ-43.12
   * @requirement estimate-request/REQ-43.14
   */
  it('見積依頼の無い受領見積書は受領見積書の案件で判定し、案件の無い受領見積書は不在と同じ汎用の 404 にして記録しない', async () => {
    const scope = fakeScope();
    const { app, reached } = buildApp(
      'get',
      ['/quotations/:quotationId', '/estimate-requests/:id/quotations/:quotationId'],
      requireReceivedQuotationProjectScope('quotationId', {
        scopeService: scope,
        auditLogService: audit,
      })
    );

    // 範囲内の案件の、見積依頼の無い受領見積書は通る
    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce({
      estimateRequestId: null,
      projectId: 'project-in-scope',
    });
    await request(app).get('/quotations/q-project').expect(200);
    expect(reached).toHaveBeenCalledTimes(1);

    // 不在の 404 の本文（比べる基準）
    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce(null);
    const missing = await request(app).get('/quotations/q-0').expect(404);

    // 案件の無い受領見積書（過去の見積カード）: 不在と同じ汎用の 404 で、判定も記録もしない
    const evaluatedBefore = scope.evaluateProjectAccess.mock.calls.length;
    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce({
      estimateRequestId: null,
      projectId: null,
    });
    const orphan = await request(app).get('/quotations/q-orphan').expect(404);
    expectGenericNotFound(orphan.body);
    expect(orphan.body.detail).toBe(missing.body.detail);
    expect(scope.evaluateProjectAccess).toHaveBeenCalledTimes(evaluatedBefore);
    expect(audit.createLog).not.toHaveBeenCalled();

    // 見積依頼の配下の経路で見積依頼の無い受領見積書を指すと、経路の見積依頼に属さないため不在と同じ 404
    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce({
      estimateRequestId: null,
      projectId: 'project-in-scope',
    });
    const underRequest = await request(app)
      .get('/estimate-requests/er-1/quotations/q-project')
      .expect(404);
    expect(underRequest.body.detail).toBe(missing.body.detail);
    expect(audit.createLog).not.toHaveBeenCalled();

    // 範囲外の案件の、見積依頼の無い受領見積書: 不在と同じ汎用の 404 で、その案件を対象に 1 件記録する
    mockPrisma.receivedQuotation.findUnique.mockResolvedValueOnce({
      estimateRequestId: null,
      projectId: 'project-out-of-scope',
    });
    const foreign = await request(app).get('/quotations/q-foreign').expect(404);
    expectGenericNotFound(foreign.body);
    expect(foreign.body.detail).toBe(missing.body.detail);
    expect(audit.createLog).toHaveBeenCalledTimes(1);
    expect(audit.createLog.mock.calls[0]?.[0]).toMatchObject({
      action: 'PROJECT_SCOPE_DENIED',
      targetId: 'project-out-of-scope',
    });
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it('案件の ID を経路のパラメータから読んで判定する', async () => {
    const scope = fakeScope();
    const { app } = buildApp(
      'get',
      ['/projects/:projectId/estimate-requests'],
      requireProjectParamScope('projectId', { scopeService: scope, auditLogService: audit })
    );
    await request(app).get('/projects/project-in-scope/estimate-requests').expect(200);
    expectGenericNotFound(
      (await request(app).get('/projects/project-out-of-scope/estimate-requests').expect(404)).body
    );
    expect(scope.evaluateProjectAccess).toHaveBeenCalledWith(USER_ID, 'project-out-of-scope');
  });
});

describe('作成の要求が指す内訳書の判定（42.4）', () => {
  it('内訳書を指さない要求は判定せずに通し、指す要求は内訳書の案件を判定して範囲外と不在を同じ 404 にする', async () => {
    const scope = fakeScope();
    const { app, reached } = buildApp(
      'post',
      ['/estimate-requests'],
      requireBodyItemizedStatementProjectScope('itemizedStatementId', {
        scopeService: scope,
        auditLogService: audit,
      })
    );

    await request(app).post('/estimate-requests').send({ name: 'x' }).expect(200);
    await request(app)
      .post('/estimate-requests')
      .send({ name: 'x', itemizedStatementId: null })
      .expect(200);
    expect(mockPrisma.itemizedStatement.findUnique).not.toHaveBeenCalled();

    mockPrisma.itemizedStatement.findUnique.mockResolvedValueOnce({
      projectId: 'project-in-scope',
    });
    await request(app).post('/estimate-requests').send({ itemizedStatementId: 'is-1' }).expect(200);
    expect(mockPrisma.itemizedStatement.findUnique).toHaveBeenCalledWith({
      where: { id: 'is-1' },
      select: { projectId: true },
    });

    mockPrisma.itemizedStatement.findUnique.mockResolvedValueOnce({
      projectId: 'project-out-of-scope',
    });
    const outOfScope = await request(app)
      .post('/estimate-requests')
      .send({ itemizedStatementId: 'is-2' })
      .expect(404);
    mockPrisma.itemizedStatement.findUnique.mockResolvedValueOnce(null);
    const missing = await request(app)
      .post('/estimate-requests')
      .send({ itemizedStatementId: 'is-3' })
      .expect(404);

    expectGenericNotFound(outOfScope.body);
    expect(outOfScope.body.detail).toBe(missing.body.detail);
    expect(JSON.stringify(outOfScope.body)).not.toContain('is-2');
    expect(reached).toHaveBeenCalledTimes(3);
  });

  it('経路のプロジェクトに属さない内訳書は範囲の内外にかかわらず不在と同じ汎用の 404 にし、範囲外のときだけ記録する（42.10）', async () => {
    const scope = fakeScope();
    const { app, reached } = buildApp(
      'post',
      ['/projects/:projectId/estimate-requests'],
      requireBodyItemizedStatementProjectScope('itemizedStatementId', {
        scopeService: scope,
        auditLogService: audit,
      })
    );
    const path = '/projects/project-in-scope/estimate-requests';

    // 経路のプロジェクトと同じ案件の内訳書は通る
    mockPrisma.itemizedStatement.findUnique.mockResolvedValueOnce({
      projectId: 'project-in-scope',
    });
    await request(app).post(path).send({ itemizedStatementId: 'is-1' }).expect(200);
    expect(reached).toHaveBeenCalledTimes(1);

    // 内訳書の不在: 汎用の 404 で記録しない
    mockPrisma.itemizedStatement.findUnique.mockResolvedValueOnce(null);
    const missing = await request(app).post(path).send({ itemizedStatementId: 'is-0' }).expect(404);
    expectGenericNotFound(missing.body);

    // 範囲内の他のプロジェクトの内訳書: 不在と同じ汎用の 404 で記録しない
    mockPrisma.itemizedStatement.findUnique.mockResolvedValueOnce({
      projectId: 'project-sibling-in-scope',
    });
    const sibling = await request(app)
      .post(path)
      .send({ itemizedStatementId: 'is-sibling' })
      .expect(404);
    expectGenericNotFound(sibling.body);
    expect(sibling.body.detail).toBe(missing.body.detail);
    expect(JSON.stringify(sibling.body)).not.toContain('is-sibling');
    expect(audit.createLog).not.toHaveBeenCalled();

    // 範囲外の他のプロジェクトの内訳書: 不在と同じ汎用の 404 で、内訳書の案件を対象に 1 件記録する
    mockPrisma.itemizedStatement.findUnique.mockResolvedValueOnce({
      projectId: 'project-out-of-scope',
    });
    const foreign = await request(app)
      .post(path)
      .send({ itemizedStatementId: 'is-foreign' })
      .expect(404);
    expectGenericNotFound(foreign.body);
    expect(foreign.body.detail).toBe(missing.body.detail);
    expect(audit.createLog).toHaveBeenCalledTimes(1);
    expect(audit.createLog.mock.calls[0]?.[0]).toMatchObject({
      action: 'PROJECT_SCOPE_DENIED',
      targetId: 'project-out-of-scope',
    });

    expect(reached).toHaveBeenCalledTimes(1);
  });
});

describe('受領見積書から案件を引く（claude-connector タスク1.5）', () => {
  const DELETED_AT = new Date('2026-11-01T00:00:00.000Z');
  const prismaWith = (row: unknown) => {
    const findUnique = vi.fn().mockResolvedValue(row);
    return {
      prisma: { receivedQuotation: { findUnique } } as unknown as PrismaClient,
      findUnique,
    };
  };

  it('受領見積書の案件を返し、渡された Prisma で論理削除と見積依頼の案件を読む', async () => {
    const { prisma, findUnique } = prismaWith({
      projectId: 'project-a',
      deletedAt: null,
      estimateRequest: { projectId: 'project-a', deletedAt: null },
    });

    await expect(findProjectIdOfReceivedQuotation(prisma, 'rq-1')).resolves.toBe('project-a');
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'rq-1' },
      select: {
        projectId: true,
        deletedAt: true,
        estimateRequest: { select: { projectId: true, deletedAt: true } },
      },
    });
    expect(mockPrisma.receivedQuotation.findUnique).not.toHaveBeenCalled();
  });

  it('見積依頼に紐づかない受領見積書は受領見積書の案件を返す', async () => {
    const { prisma } = prismaWith({
      projectId: 'project-b',
      deletedAt: null,
      estimateRequest: null,
    });

    await expect(findProjectIdOfReceivedQuotation(prisma, 'rq-2')).resolves.toBe('project-b');
  });

  it('受領見積書に案件が無ければ見積依頼の案件を返す', async () => {
    const { prisma } = prismaWith({
      projectId: null,
      deletedAt: null,
      estimateRequest: { projectId: 'project-c', deletedAt: null },
    });

    await expect(findProjectIdOfReceivedQuotation(prisma, 'rq-3')).resolves.toBe('project-c');
  });

  /**
   * @requirement claude-connector/REQ-11.3
   */
  it('受領見積書が無いか、受領見積書か見積依頼が論理削除されているか、案件が引けなければ null を返す', async () => {
    const rows: Array<{ label: string; row: unknown }> = [
      { label: '無い', row: null },
      {
        label: '受領見積書の論理削除',
        row: { projectId: 'project-a', deletedAt: DELETED_AT, estimateRequest: null },
      },
      {
        label: '見積依頼の論理削除',
        row: {
          projectId: 'project-a',
          deletedAt: null,
          estimateRequest: { projectId: 'project-a', deletedAt: DELETED_AT },
        },
      },
      { label: '案件なし', row: { projectId: null, deletedAt: null, estimateRequest: null } },
    ];

    for (const { label, row } of rows) {
      const { prisma } = prismaWith(row);
      expect({ label, projectId: await findProjectIdOfReceivedQuotation(prisma, 'rq-x') }).toEqual({
        label,
        projectId: null,
      });
    }
  });
});
