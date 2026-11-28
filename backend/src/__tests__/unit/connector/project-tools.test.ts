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
 * Requirements: 2.7, 5.2, 5.3
 */

import { describe, it, expect, vi } from 'vitest';
import { ProjectNotFoundError } from '../../../errors/projectError.js';
import type { ConnectorGuard } from '../../../connector/connector-guard.js';
import type { ConnectorCallContext, RunToolDeps } from '../../../connector/connector.types.js';
import { createResultBudget } from '../../../connector/result-budget.js';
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
