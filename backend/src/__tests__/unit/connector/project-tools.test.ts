/**
 * @fileoverview 案件の操作の単体の試験（claude-connector タスク 4.1）
 *
 * 判定の後に案件が論理削除され、サービスが `ProjectNotFoundError` を投げたとき、
 * 共通の手順の INTERNAL（再試行可）ではなく NOT_FOUND になることを確かめる（5.3）。
 * それ以外の例外は INTERNAL のまま（共通の手順に任せる）
 *
 * 受領見積書の件数は、画面の案件の詳細と同じく見積依頼の閲覧の権限（estimate_request:read）が
 * あるときだけ返し、無ければ欄を省く。権限の有無の確かめは拒否ではないため記録しない
 * （2.7。2026-11-28 の利用者の判断）
 *
 * list_projects の権限の判定・続きの手掛かり・一覧の形と、get_project の判定と詳細の形も確かめる（5.1, 5.2）
 *
 * Requirements (claude-connector): 2.7, 5.1, 5.2, 5.3
 */

import { describe, it, expect, vi } from 'vitest';
import { ProjectNotFoundError } from '../../../errors/projectError.js';
import type { ConnectorGuard } from '../../../connector/connector-guard.js';
import type { ConnectorCallContext, RunToolDeps } from '../../../connector/connector.types.js';
import { createResultBudget } from '../../../connector/result-budget.js';
import { createToolError } from '../../../connector/tool-errors.js';
import {
  createProjectTools,
  type ProjectToolDeps,
} from '../../../connector/tools/project-tools.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';

const ctx: ConnectorCallContext = {
  principal: { userId: 'user-1', clientId: 'client-1', connectionId: 'conn-1', scopes: ['read'] },
  request: {
    requestId: 'req-1',
    method: 'POST',
    path: '/mcp',
    ipAddress: '203.0.113.1',
    userAgent: 'Claude-User/1.0',
  },
  now: new Date('2026-11-28T00:00:00.000Z'),
};

function allowingGuard(): ConnectorGuard {
  return {
    requirePermission: vi.fn().mockResolvedValue({ allowed: true, projectId: null }),
    authorize: vi.fn().mockResolvedValue({ allowed: true, projectId: PROJECT_ID }),
    hasPermission: vi.fn().mockResolvedValue(true),
    projectScopeWhere: vi.fn().mockResolvedValue(null),
  };
}

function runDeps(): RunToolDeps & { exportAudit: { record: ReturnType<typeof vi.fn> } } {
  return {
    exportAudit: { record: vi.fn().mockResolvedValue({ ok: true, value: { recordId: 'r' } }) },
    budget: createResultBudget({ tool: 'run', target: {}, paging: 'list' }),
    logger: { error: vi.fn() },
  };
}

function errorOf(
  result: Awaited<ReturnType<ReturnType<typeof createProjectTools>[number]['run']>>
) {
  expect(result.isError).toBe(true);
  const block = result.content[0];
  return (
    JSON.parse(block?.type === 'text' ? block.text : '') as {
      error: { code: string; retryable: boolean };
    }
  ).error;
}

describe('get_project の判定の後の不在', () => {
  it.each([
    ['getProject', 'getRelatedCounts'],
    ['getRelatedCounts', 'getProject'],
  ] as const)(
    '%s が ProjectNotFoundError を投げれば NOT_FOUND にし、記録しない',
    async (thrower, other) => {
      const projectService: ProjectToolDeps['projectService'] = {
        getProjects: vi.fn(),
        getProject: vi.fn(),
        getRelatedCounts: vi.fn(),
      };
      vi.mocked(projectService[thrower]).mockRejectedValue(new ProjectNotFoundError(PROJECT_ID));
      // 片方の取得は終わらなくても、もう片方の不在で全体を NOT_FOUND にする
      vi.mocked(projectService[other]).mockReturnValue(new Promise<never>(() => undefined));
      const [, getProject] = createProjectTools({ guard: allowingGuard(), projectService });
      const deps = runDeps();

      const error = errorOf(await getProject!.run({ projectId: PROJECT_ID }, ctx, deps));
      expect(error).toMatchObject({ code: 'NOT_FOUND', retryable: false });
      expect(deps.exportAudit.record).not.toHaveBeenCalled();
      expect(deps.logger.error).not.toHaveBeenCalled();
    }
  );

  it('ほかの例外は INTERNAL（再試行可）のままにする', async () => {
    const projectService: ProjectToolDeps['projectService'] = {
      getProjects: vi.fn(),
      getProject: vi.fn().mockRejectedValue(new Error('db down')),
      getRelatedCounts: vi.fn().mockRejectedValue(new Error('db down')),
    };
    const [, getProject] = createProjectTools({ guard: allowingGuard(), projectService });
    const error = errorOf(await getProject!.run({ projectId: PROJECT_ID }, ctx, runDeps()));
    expect(error).toMatchObject({ code: 'INTERNAL', retryable: true });
  });
});

describe('get_project の受領見積書の件数（2.7, 5.2）', () => {
  const AT = new Date('2026-11-01T00:00:00.000Z');

  function projectServiceOf(): ProjectToolDeps['projectService'] {
    return {
      getProjects: vi.fn(),
      getProject: vi.fn().mockResolvedValue({
        id: PROJECT_ID,
        name: '案件',
        tradingPartner: null,
        salesPerson: { id: 'user-1', displayName: '営業' },
        siteAddress: null,
        status: 'PREPARING',
        statusLabel: '準備中',
        description: null,
        createdAt: AT,
        updatedAt: AT,
      }),
      getRelatedCounts: vi.fn().mockResolvedValue({ siteSurveys: 2, receivedQuotations: 3 }),
    };
  }

  function dataOf(
    result: Awaited<ReturnType<ReturnType<typeof createProjectTools>[number]['run']>>
  ): { counts: Record<string, number> } {
    expect(result.isError).toBeUndefined();
    const block = result.content[0];
    return JSON.parse(block?.type === 'text' ? block.text : '') as {
      counts: Record<string, number>;
    };
  }

  it('見積依頼の閲覧の権限があれば、受領見積書の件数を返す', async () => {
    const guard = allowingGuard();
    const [, getProject] = createProjectTools({ guard, projectService: projectServiceOf() });
    const data = dataOf(await getProject!.run({ projectId: PROJECT_ID }, ctx, runDeps()));
    expect(data.counts).toEqual({ siteSurveys: 2, receivedQuotations: 3 });
    expect(guard.hasPermission).toHaveBeenCalledWith(ctx, 'estimate_request:read');
  });

  it('見積依頼の閲覧の権限が無ければ、受領見積書の件数の欄を省き、拒否にしない', async () => {
    const guard = allowingGuard();
    vi.mocked(guard.hasPermission).mockResolvedValue(false);
    const [, getProject] = createProjectTools({ guard, projectService: projectServiceOf() });
    const data = dataOf(await getProject!.run({ projectId: PROJECT_ID }, ctx, runDeps()));
    expect(data.counts).toEqual({ siteSurveys: 2 });
    expect(data.counts).not.toHaveProperty('receivedQuotations');
    // 記録を残す判定（requirePermission）で見積依頼の権限を問わない
    expect(guard.requirePermission).not.toHaveBeenCalledWith(ctx, 'estimate_request:read');
  });

  it('権限の確かめが失敗したときは、画面と同じく件数を出さない側に倒す', async () => {
    const guard = allowingGuard();
    vi.mocked(guard.hasPermission).mockRejectedValue(new Error('redis down'));
    const [, getProject] = createProjectTools({ guard, projectService: projectServiceOf() });
    const data = dataOf(await getProject!.run({ projectId: PROJECT_ID }, ctx, runDeps()));
    expect(data.counts).toEqual({ siteSurveys: 2 });
  });
});

describe('list_projects（5.1）', () => {
  const AT = new Date('2026-11-01T00:00:00.000Z');

  function listItem(index: number, overrides: Record<string, unknown> = {}) {
    return {
      id: `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`,
      name: `案件${index}`,
      tradingPartner: null,
      salesPerson: { id: 'sales-1', displayName: '営業', email: 'sales@example.com' },
      constructionPerson: undefined,
      siteAddress: undefined,
      status: 'SURVEYING',
      statusLabel: '調査中',
      createdAt: AT,
      updatedAt: AT,
      ...overrides,
    };
  }

  function serviceReturning(data: unknown[], total: number): ProjectToolDeps['projectService'] {
    return {
      getProjects: vi.fn().mockResolvedValue({
        data,
        pagination: { page: 1, limit: 50, total, totalPages: Math.ceil(total / 50) },
      }),
      getProject: vi.fn(),
      getRelatedCounts: vi.fn(),
    };
  }

  function listData(
    result: Awaited<ReturnType<ReturnType<typeof createProjectTools>[number]['run']>>
  ) {
    expect(result.isError).toBeUndefined();
    const block = result.content[0];
    return JSON.parse(block?.type === 'text' ? block.text : '') as {
      projects: Array<Record<string, unknown>>;
      total: number;
      nextCursor?: string;
      asOf: string;
    };
  }

  it('権限の判定で拒まれれば、一覧を読まずに拒否を返す', async () => {
    const guard = allowingGuard();
    vi.mocked(guard.requirePermission).mockResolvedValue({
      allowed: false,
      error: createToolError('FORBIDDEN'),
    });
    const projectService = serviceReturning([], 0);
    const [listProjects] = createProjectTools({ guard, projectService });
    const deps = runDeps();

    const error = errorOf(await listProjects!.run({}, ctx, deps));

    expect(error.code).toBe('FORBIDDEN');
    expect(guard.requirePermission).toHaveBeenCalledWith(ctx, 'project:read');
    expect(projectService.getProjects).not.toHaveBeenCalled();
    expect(deps.exportAudit.record).not.toHaveBeenCalled();
  });

  it('壊れた続きの手掛かりは、一覧を読まずに VALIDATION_FAILED にする', async () => {
    const projectService = serviceReturning([], 0);
    const [listProjects] = createProjectTools({ guard: allowingGuard(), projectService });

    const error = errorOf(await listProjects!.run({ cursor: 'not-a-cursor' }, ctx, runDeps()));

    expect(error.code).toBe('VALIDATION_FAILED');
    expect(projectService.getProjects).not.toHaveBeenCalled();
  });

  it('閲覧範囲と画面と同じ並びで 1 回 50 件を読み、顧客・担当者・住所を一覧の形にして記録する', async () => {
    const guard = allowingGuard();
    const scopeWhere = { OR: [{ salesPersonId: 'user-1' }] };
    vi.mocked(guard.projectScopeWhere).mockResolvedValue(scopeWhere as never);
    const projectService = serviceReturning(
      [
        listItem(1, {
          tradingPartner: { id: 'tp-1', name: '取引先', nameKana: 'トリヒキサキ' },
          constructionPerson: { id: 'cons-1', displayName: '工事', email: 'c@example.com' },
          siteAddress: '東京都',
        }),
        listItem(2),
      ],
      2
    );
    const [listProjects] = createProjectTools({ guard, projectService });
    const deps = runDeps();

    const data = listData(
      await listProjects!.run(
        { search: '改修', status: ['SURVEYING', 'PREPARING', 'SURVEYING'] },
        ctx,
        deps
      )
    );

    // 状態は並べ替えて重複を除く（手掛かりの鍵を指定の順に依らなくする）
    expect(projectService.getProjects).toHaveBeenCalledWith(
      { search: '改修', status: ['PREPARING', 'SURVEYING'] },
      { page: 1, limit: 50 },
      { sort: 'updatedAt', order: 'desc' },
      scopeWhere
    );
    expect(data.projects).toEqual([
      {
        id: listItem(1).id,
        name: '案件1',
        customer: { id: 'tp-1', name: '取引先' },
        status: 'SURVEYING',
        statusLabel: '調査中',
        siteAddress: '東京都',
        salesPerson: { id: 'sales-1', displayName: '営業' },
        constructionPerson: { id: 'cons-1', displayName: '工事' },
        updatedAt: AT.toISOString(),
      },
      {
        id: listItem(2).id,
        name: '案件2',
        customer: null,
        status: 'SURVEYING',
        statusLabel: '調査中',
        siteAddress: null,
        salesPerson: { id: 'sales-1', displayName: '営業' },
        constructionPerson: null,
        updatedAt: AT.toISOString(),
      },
    ]);
    expect(data.total).toBe(2);
    expect(data).not.toHaveProperty('nextCursor');
    expect(data.asOf).toBe(ctx.now.toISOString());
    const recorded = deps.exportAudit.record.mock.calls[0]?.[1] as {
      kind: string;
      projectId: string | null;
      targetIds: string[];
      itemCount: number;
    };
    expect(recorded).toMatchObject({
      kind: 'connector_project_list',
      projectId: null,
      targetIds: [listItem(1).id, listItem(2).id],
      itemCount: 2,
    });
  });

  it('続きがあれば nextCursor を返し、それを渡すと次の 50 件を読む', async () => {
    const page = Array.from({ length: 50 }, (_, i) => listItem(i));
    const projectService = serviceReturning(page, 120);
    const [listProjects] = createProjectTools({ guard: allowingGuard(), projectService });

    const first = listData(await listProjects!.run({ status: ['SURVEYING'] }, ctx, runDeps()));
    expect(first.total).toBe(120);
    expect(typeof first.nextCursor).toBe('string');

    await listProjects!.run({ status: ['SURVEYING'], cursor: first.nextCursor }, ctx, runDeps());
    expect(vi.mocked(projectService.getProjects).mock.calls[1]?.[1]).toEqual({
      page: 2,
      limit: 50,
    });

    // 絞り込みの条件を変えて同じ手掛かりを渡すと拒む
    const mismatch = errorOf(
      await listProjects!.run({ status: ['PREPARING'], cursor: first.nextCursor }, ctx, runDeps())
    );
    expect(mismatch.code).toBe('VALIDATION_FAILED');
  });
});

describe('get_project の判定と詳細の形（5.2）', () => {
  const AT = new Date('2026-11-01T00:00:00.000Z');

  it('案件の閲覧範囲の判定で拒まれれば、詳細を読まずに拒否を返す', async () => {
    const guard = allowingGuard();
    vi.mocked(guard.authorize).mockResolvedValue({
      allowed: false,
      error: createToolError('NOT_FOUND'),
    });
    const projectService: ProjectToolDeps['projectService'] = {
      getProjects: vi.fn(),
      getProject: vi.fn(),
      getRelatedCounts: vi.fn(),
    };
    const [, getProject] = createProjectTools({ guard, projectService });

    const error = errorOf(await getProject!.run({ projectId: PROJECT_ID }, ctx, runDeps()));

    expect(error.code).toBe('NOT_FOUND');
    expect(guard.authorize).toHaveBeenCalledWith(ctx, 'project:read', {
      kind: 'project',
      projectId: PROJECT_ID,
    });
    expect(projectService.getProject).not.toHaveBeenCalled();
  });

  it('顧客（フリガナつき）・工事担当・住所・概要を画面の詳細と同じ欄で返し、1 件として記録する', async () => {
    const projectService: ProjectToolDeps['projectService'] = {
      getProjects: vi.fn(),
      getProject: vi.fn().mockResolvedValue({
        id: PROJECT_ID,
        name: '案件',
        tradingPartner: { id: 'tp-1', name: '取引先', nameKana: 'トリヒキサキ' },
        salesPerson: { id: 'sales-1', displayName: '営業', email: 's@example.com' },
        constructionPerson: { id: 'cons-1', displayName: '工事', email: 'c@example.com' },
        siteAddress: '東京都',
        status: 'SURVEYING',
        statusLabel: '調査中',
        description: '概要',
        createdAt: AT,
        updatedAt: AT,
      }),
      getRelatedCounts: vi.fn().mockResolvedValue({ siteSurveys: 1, receivedQuotations: 0 }),
    };
    const [, getProject] = createProjectTools({ guard: allowingGuard(), projectService });
    const deps = runDeps();

    const result = await getProject!.run({ projectId: PROJECT_ID }, ctx, deps);
    const block = result.content[0];
    const data = JSON.parse(block?.type === 'text' ? block.text : '') as {
      project: Record<string, unknown>;
    };

    expect(data.project).toEqual({
      id: PROJECT_ID,
      name: '案件',
      customer: { id: 'tp-1', name: '取引先', nameKana: 'トリヒキサキ' },
      salesPerson: { id: 'sales-1', displayName: '営業' },
      constructionPerson: { id: 'cons-1', displayName: '工事' },
      siteAddress: '東京都',
      status: 'SURVEYING',
      statusLabel: '調査中',
      description: '概要',
      createdAt: AT.toISOString(),
      updatedAt: AT.toISOString(),
    });
    expect(deps.exportAudit.record.mock.calls[0]?.[1]).toMatchObject({
      kind: 'connector_project_detail',
      projectId: PROJECT_ID,
      targetIds: [PROJECT_ID],
      itemCount: 1,
    });
  });
});
