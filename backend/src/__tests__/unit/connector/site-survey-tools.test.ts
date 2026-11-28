/**
 * @fileoverview 現場調査の操作の単体の試験（claude-connector タスク 4.2）
 *
 * - 判定の後に現場調査が論理削除され、サービスが null を返したとき、NOT_FOUND にして記録しない
 * - それ以外の例外は INTERNAL（再試行可）のまま（共通の手順に任せる）
 * - 注釈は返す写真の分だけを 1 回でまとめて読む（写真ごとに問い合わせない）
 * - 読み取りの操作は 0 件でも出力の記録を返す（3.1）
 * - get_survey_photos（4.3）
 *   - 写真の ID ごとに判定し、どれかが拒まれれば全体をその誤りにして、画像を作らない
 *   - 判定の後に現場調査や写真が消えたときは NOT_FOUND にして記録しない
 *   - 注釈は指定の写真の分を 1 回でまとめて読み、コメントは 2,000 字で切って欄の名前を示す
 *   - 予算は文字の欄と続きの ID の分を除いて渡し、画像を外した写真も記録に数える
 *
 * Requirements (claude-connector): 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7
 *
 * @requirement claude-connector/REQ-6.7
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
import type {
  PhotoRenderer,
  RenderedPhoto,
  SurveyImageRecord,
} from '../../../connector/photo-renderer.js';
import { RESULT_TARGET_CHARS } from '../../../connector/result-budget.js';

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

/** 画像を作らずに、決まった結果を返す偽の PhotoRenderer（保存先と sharp は統合の試験で確かめる） */
function fakeRenderer(
  photoOf: (record: SurveyImageRecord) => RenderedPhoto = () => ({
    image: { mimeType: 'image/jpeg', base64: 'AAAA' },
    annotated: false,
    width: 1,
    height: 1,
  })
): PhotoRenderer & { renderBatch: ReturnType<typeof vi.fn> } {
  const renderBatch = vi.fn(async (images: readonly SurveyImageRecord[]) => ({
    rendered: images.map((record) => ({ imageId: record.id, photo: photoOf(record) })),
    remainingImageIds: [],
  }));
  return { render: vi.fn(), renderBatch };
}

function depsWith(overrides: {
  guard?: ConnectorGuard;
  findById?: SiteSurveyToolDeps['siteSurveyService']['findById'];
  findByImageIds?: SiteSurveyToolDeps['annotationService']['findByImageIds'];
  photoRenderer?: PhotoRenderer;
}): SiteSurveyToolDeps {
  return {
    guard: overrides.guard ?? allowingGuard(),
    siteSurveyService: {
      findByProjectId: vi.fn(),
      findById: overrides.findById ?? vi.fn(),
    },
    annotationService: {
      findByImageIds: overrides.findByImageIds ?? vi.fn().mockResolvedValue({}),
    },
    photoRenderer: overrides.photoRenderer ?? fakeRenderer(),
    signedUrlService: { getSignedUrlWithValidation: vi.fn() },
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

describe('get_survey_photos の判定', () => {
  const ids = ['image-000', 'image-001', 'image-002'];
  /** 入力の検査を通す（run を通す）ときの写真の ID */
  const uuidIds = [0, 1, 2].map((i) => `33333333-3333-4333-8333-33333333333${i}`);

  it('写真の ID ごとに、指定の現場調査を親として判定する', async () => {
    const guard = allowingGuard();
    const deps = depsWith({ guard, findById: vi.fn().mockResolvedValue(surveyDetail(3)) });
    const { getSurveyPhotos } = createSiteSurveyToolDefinitions(deps);
    const outcome = await getSurveyPhotos.execute({ siteSurveyId: SURVEY_ID, imageIds: ids }, ctx);
    expect(outcome.ok).toBe(true);
    expect(vi.mocked(guard.authorize).mock.calls.map((call) => [call[1], call[2]])).toEqual(
      ids.map((imageId) => [
        'site_survey:read',
        { kind: 'surveyImage', siteSurveyId: SURVEY_ID, imageId },
      ])
    );
  });

  it('どれかの写真が拒まれれば全体をその誤りにし、写真を読まず画像も作らない', async () => {
    const guard = allowingGuard();
    vi.mocked(guard.authorize)
      .mockResolvedValueOnce({ allowed: true, projectId: PROJECT_ID })
      .mockResolvedValueOnce({
        allowed: false,
        error: { code: 'NOT_FOUND', message: 'x', retryable: false },
      });
    const findById = vi.fn();
    const photoRenderer = fakeRenderer();
    const deps = depsWith({ guard, findById, photoRenderer });
    const [, , getSurveyPhotos] = createSiteSurveyTools(deps);
    const run = runDeps();
    const error = errorOf(
      await getSurveyPhotos!.run({ siteSurveyId: SURVEY_ID, imageIds: uuidIds }, ctx, run)
    );
    expect(error).toMatchObject({ code: 'NOT_FOUND' });
    expect(findById).not.toHaveBeenCalled();
    expect(photoRenderer.renderBatch).not.toHaveBeenCalled();
    expect(run.exportAudit.record).not.toHaveBeenCalled();
  });

  it('判定の後に現場調査が消えたら NOT_FOUND にし、記録しない', async () => {
    const [, , getSurveyPhotos] = createSiteSurveyTools(
      depsWith({ findById: vi.fn().mockResolvedValue(null) })
    );
    const run = runDeps();
    const error = errorOf(
      await getSurveyPhotos!.run({ siteSurveyId: SURVEY_ID, imageIds: uuidIds }, ctx, run)
    );
    expect(error).toMatchObject({ code: 'NOT_FOUND', retryable: false });
    expect(run.exportAudit.record).not.toHaveBeenCalled();
  });

  it('判定の後に写真が消えたら NOT_FOUND にし、画像を作らない', async () => {
    const photoRenderer = fakeRenderer();
    const { getSurveyPhotos } = createSiteSurveyToolDefinitions(
      depsWith({ findById: vi.fn().mockResolvedValue(surveyDetail(2)), photoRenderer })
    );
    const outcome = await getSurveyPhotos.execute({ siteSurveyId: SURVEY_ID, imageIds: ids }, ctx);
    expect(outcome).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(photoRenderer.renderBatch).not.toHaveBeenCalled();
  });
});

describe('get_survey_photos の結果の作り方', () => {
  it('指定の順に写真を渡し、注釈を 1 回で読み、コメントを 2,000 字で切って欄の名前を示す', async () => {
    const detail = surveyDetail(3);
    const longComment = 'あ'.repeat(2_100);
    detail.images[1] = { ...detail.images[1]!, comment: longComment };
    detail.images[2] = { ...detail.images[2]!, annotatedThumbnailPath: 'a/2.png' };
    const findByImageIds = vi.fn().mockResolvedValue({
      'image-002': {
        id: 'a',
        imageId: 'image-002',
        data: { version: '6.0.0', objects: [{ type: 'textAnnotation', text: '注記' }] },
        version: '1.0',
        createdAt: new Date(),
        updatedAt: new Date(),
        hasDrawnAnnotations: true,
      },
    });
    const photoRenderer = fakeRenderer((record) =>
      record.id === 'image-001'
        ? { image: null, annotated: false, omitted: 'too_large' }
        : {
            image: { mimeType: 'image/jpeg', base64: `B64-${record.id}` },
            annotated: record.annotatedThumbnailPath !== null,
            width: 10,
            height: 20,
          }
    );
    const { getSurveyPhotos } = createSiteSurveyToolDefinitions(
      depsWith({ findById: vi.fn().mockResolvedValue(detail), findByImageIds, photoRenderer })
    );
    const requested = ['image-002', 'image-000', 'image-001'];
    const outcome = await getSurveyPhotos.execute(
      { siteSurveyId: SURVEY_ID, imageIds: requested },
      ctx
    );
    if (!outcome.ok) {
      throw new Error(outcome.error.code);
    }

    expect(findByImageIds).toHaveBeenCalledTimes(1);
    expect(findByImageIds).toHaveBeenCalledWith(requested, SURVEY_ID);

    const [records, budgetChars] = photoRenderer.renderBatch.mock.calls[0] as [
      SurveyImageRecord[],
      number,
    ];
    expect(records.map((r) => r.id)).toEqual(requested);
    expect(records[0]).toEqual({
      id: 'image-002',
      originalPath: 'o/2.jpg',
      annotatedThumbnailPath: 'a/2.png',
      comment: null,
      annotations: { items: [{ kind: 'text', text: '注記' }], truncated: false, originalCount: 1 },
    });
    expect(Array.from(records[2]!.comment ?? '')).toHaveLength(2_000);
    // 予算は 145,000 字から、写真の外の文字と区切りの分を引いたもの
    expect(budgetChars).toBeGreaterThan(RESULT_TARGET_CHARS - 2_000);
    expect(budgetChars).toBeLessThan(RESULT_TARGET_CHARS);

    expect(outcome.data.photos).toEqual([
      {
        imageId: 'image-002',
        annotated: true,
        comment: null,
        annotations: {
          items: [{ kind: 'text', text: '注記' }],
          truncated: false,
          originalCount: 1,
        },
        width: 10,
        height: 20,
      },
      {
        imageId: 'image-000',
        annotated: false,
        comment: null,
        annotations: { items: [], truncated: false, originalCount: 0 },
        width: 10,
        height: 20,
      },
      {
        imageId: 'image-001',
        annotated: false,
        comment: 'あ'.repeat(2_000),
        annotations: { items: [], truncated: false, originalCount: 0 },
        imageOmitted: 'too_large',
        truncatedFields: ['comment'],
      },
    ]);
    expect(outcome.images).toEqual([
      { mimeType: 'image/jpeg', base64: 'B64-image-002' },
      { mimeType: 'image/jpeg', base64: 'B64-image-000' },
    ]);
    expect(outcome.data.remainingImageIds).toEqual([]);
    // 画像を外した写真も数える
    expect(outcome.export).toEqual({
      kind: 'connector_survey_images',
      projectId: PROJECT_ID,
      targetIds: [SURVEY_ID, ...requested],
      itemCount: 3,
    });
  });

  it('予算に入らなかった写真は残りの ID で返し、記録に数えない', async () => {
    const photoRenderer = fakeRenderer();
    photoRenderer.renderBatch.mockResolvedValue({
      rendered: [
        {
          imageId: 'image-000',
          photo: {
            image: { mimeType: 'image/jpeg', base64: 'AAAA' },
            annotated: false,
            width: 1,
            height: 1,
          },
        },
      ],
      remainingImageIds: ['image-001', 'image-002'],
    });
    const { getSurveyPhotos } = createSiteSurveyToolDefinitions(
      depsWith({ findById: vi.fn().mockResolvedValue(surveyDetail(3)), photoRenderer })
    );
    const outcome = await getSurveyPhotos.execute(
      { siteSurveyId: SURVEY_ID, imageIds: ['image-000', 'image-001', 'image-002'] },
      ctx
    );
    expect(outcome).toMatchObject({
      ok: true,
      data: { remainingImageIds: ['image-001', 'image-002'] },
      export: { targetIds: [SURVEY_ID, 'image-000'], itemCount: 1 },
    });
  });
});
