/**
 * @fileoverview 現場調査の操作の単体の試験（claude-connector タスク 4.2）
 *
 * - 判定の後に現場調査が論理削除され、サービスが null を返したとき、NOT_FOUND にして記録しない
 * - それ以外の例外は INTERNAL（再試行可）のまま（共通の手順に任せる）
 * - 注釈は返す写真の分だけを 1 回でまとめて読む（写真ごとに問い合わせない）
 * - 読み取りの操作は 0 件でも出力の記録を返す（3.1）
 *
 * Requirements: 6.1, 6.2, 6.4
 */

import { describe, it, expect, vi } from 'vitest';
import type { ConnectorGuard } from '../../../connector/connector-guard.js';
import type { ConnectorCallContext, RunToolDeps } from '../../../connector/connector.types.js';
import { createResultBudget } from '../../../connector/result-budget.js';
import {
  createSiteSurveyToolDefinitions,
  createSiteSurveyTools,
  type SiteSurveyToolDeps,
} from '../../../connector/tools/site-survey-tools.js';
import type { SiteSurveyDetail } from '../../../services/site-survey.service.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const SURVEY_ID = '22222222-2222-4222-8222-222222222222';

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
  result: Awaited<ReturnType<ReturnType<typeof createSiteSurveyTools>[number]['run']>>
) {
  expect(result.isError).toBe(true);
  const block = result.content[0];
  return (
    JSON.parse(block?.type === 'text' ? block.text : '') as {
      error: { code: string; retryable: boolean };
    }
  ).error;
}

function surveyDetail(imageCount: number): SiteSurveyDetail {
  const images = Array.from({ length: imageCount }, (_, i) => ({
    id: `image-${String(i).padStart(3, '0')}`,
    surveyId: SURVEY_ID,
    originalPath: `o/${i}.jpg`,
    thumbnailPath: `t/${i}.jpg`,
    annotatedThumbnailPath: null,
    fileName: `${i}.jpg`,
    fileSize: 1,
    width: 1,
    height: 1,
    displayOrder: i,
    comment: null,
    includeInReport: false,
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    hasAnnotations: false,
    hasDrawnAnnotations: false,
  }));
  return {
    id: SURVEY_ID,
    projectId: PROJECT_ID,
    name: '調査',
    surveyDate: new Date('2026-11-01T00:00:00.000Z'),
    memo: null,
    thumbnailUrl: null,
    thumbnailImageId: null,
    thumbnailOriginalPath: null,
    annotatedThumbnailPath: null,
    imageCount,
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: new Date('2026-11-01T00:00:00.000Z'),
    project: { id: PROJECT_ID, name: '案件' },
    images,
  };
}

function depsWith(overrides: {
  findById?: SiteSurveyToolDeps['siteSurveyService']['findById'];
  findByImageIds?: SiteSurveyToolDeps['annotationService']['findByImageIds'];
}): SiteSurveyToolDeps {
  return {
    guard: allowingGuard(),
    siteSurveyService: {
      findByProjectId: vi.fn(),
      findById: overrides.findById ?? vi.fn(),
    },
    annotationService: {
      findByImageIds: overrides.findByImageIds ?? vi.fn().mockResolvedValue({}),
    },
  };
}

describe('get_site_survey の判定の後の不在', () => {
  it('findById が null を返せば NOT_FOUND にし、記録しない', async () => {
    const [, getSiteSurvey] = createSiteSurveyTools(
      depsWith({ findById: vi.fn().mockResolvedValue(null) })
    );
    const deps = runDeps();
    const error = errorOf(
      await getSiteSurvey!.run({ projectId: PROJECT_ID, siteSurveyId: SURVEY_ID }, ctx, deps)
    );
    expect(error).toMatchObject({ code: 'NOT_FOUND', retryable: false });
    expect(deps.exportAudit.record).not.toHaveBeenCalled();
    expect(deps.logger.error).not.toHaveBeenCalled();
  });

  it('ほかの例外は INTERNAL（再試行可）のままにする', async () => {
    const [, getSiteSurvey] = createSiteSurveyTools(
      depsWith({ findById: vi.fn().mockRejectedValue(new Error('db down')) })
    );
    const error = errorOf(
      await getSiteSurvey!.run({ projectId: PROJECT_ID, siteSurveyId: SURVEY_ID }, ctx, runDeps())
    );
    expect(error).toMatchObject({ code: 'INTERNAL', retryable: true });
  });
});

describe('get_site_survey の注釈の読み方', () => {
  it('返す範囲の写真（最大 50 枚）の注釈を 1 回でまとめて読む', async () => {
    const findByImageIds = vi.fn().mockResolvedValue({});
    const deps = depsWith({
      findById: vi.fn().mockResolvedValue(surveyDetail(70)),
      findByImageIds,
    });
    const { getSiteSurvey } = createSiteSurveyToolDefinitions(deps);
    const outcome = await getSiteSurvey.execute(
      { projectId: PROJECT_ID, siteSurveyId: SURVEY_ID },
      ctx
    );
    expect(outcome.ok).toBe(true);
    expect(findByImageIds).toHaveBeenCalledTimes(1);
    const [ids, surveyId] = findByImageIds.mock.calls[0] as [string[], string];
    expect(ids).toHaveLength(50);
    expect(ids[0]).toBe('image-000');
    expect(surveyId).toBe(SURVEY_ID);
  });

  it('壊れた注釈の JSON でも例外にせず、要約を空にして返す', async () => {
    const detail = surveyDetail(1);
    const deps = depsWith({
      findById: vi.fn().mockResolvedValue(detail),
      findByImageIds: vi.fn().mockResolvedValue({
        'image-000': {
          id: 'a',
          imageId: 'image-000',
          data: 'broken',
          version: '1.0',
          createdAt: new Date(),
          updatedAt: new Date(),
          hasDrawnAnnotations: true,
        },
      }),
    });
    const { getSiteSurvey } = createSiteSurveyToolDefinitions(deps);
    const outcome = await getSiteSurvey.execute(
      { projectId: PROJECT_ID, siteSurveyId: SURVEY_ID },
      ctx
    );
    if (!outcome.ok) {
      throw new Error(outcome.error.code);
    }
    expect(outcome.data.photos[0]?.annotations).toEqual({
      items: [],
      truncated: false,
      originalCount: 0,
    });
  });
});

describe('list_site_surveys の 0 件', () => {
  it('0 件でも出力の記録を返す', async () => {
    const deps = depsWith({});
    vi.mocked(deps.siteSurveyService.findByProjectId).mockResolvedValue({
      data: [],
      pagination: { page: 1, limit: 50, total: 0, totalPages: 0 },
    });
    const { listSiteSurveys } = createSiteSurveyToolDefinitions(deps);
    const outcome = await listSiteSurveys.execute({ projectId: PROJECT_ID }, ctx);
    expect(outcome).toMatchObject({
      ok: true,
      data: { siteSurveys: [], total: 0 },
      export: {
        kind: 'connector_site_survey_list',
        projectId: PROJECT_ID,
        targetIds: [],
        itemCount: 0,
      },
    });
    expect(deps.siteSurveyService.findByProjectId).toHaveBeenCalledWith(
      PROJECT_ID,
      {},
      { page: 1, limit: 50 },
      { sort: 'surveyDate', order: 'desc' }
    );
  });
});
