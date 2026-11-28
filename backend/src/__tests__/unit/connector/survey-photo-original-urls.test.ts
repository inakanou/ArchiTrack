/**
 * @fileoverview 写真の原寸の期限付き URL をまとめて発行する操作の単体の試験（claude-connector タスク 4.4）
 *
 * - 期限：R2 の保存先は、発行の時刻から 900 秒の期限で署名する（7.2）。期限の後の拒否は R2 が行う（7.3）。
 *   ローカルの保存先は期限を持たないため、期限は R2 の保存先で確かめる
 * - 写真の ID を指定したときは、ID ごとに指定の現場調査を親として判定し、どれかが拒まれれば全体を拒み、
 *   URL を発行しない（7.4）
 * - ID を省いたときは、現場調査を実際の案件で判定してから、全写真を並び順に 1 回 50 枚で発行する
 * - 判定の後に現場調査や写真が消えたとき、発行の検証で不在・範囲外になったときは NOT_FOUND にする
 * - 発行に失敗したときは INTERNAL（再試行可）にし、記録しない
 * - 出力の記録は connector_original_image_urls で、URL を含めない（3.3）
 *
 * Requirements (claude-connector): 3.3, 7.1, 7.2, 7.3, 7.4
 *
 * @requirement claude-connector/REQ-7.3
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ConnectorGuard } from '../../../connector/connector-guard.js';
import type { ConnectorCallContext, RunToolDeps } from '../../../connector/connector.types.js';
import { createResultBudget } from '../../../connector/result-budget.js';
import {
  createSiteSurveyToolDefinitions,
  createSiteSurveyTools,
  ORIGINAL_URL_EXPIRES_IN_SECONDS,
  type SiteSurveyToolDeps,
} from '../../../connector/tools/site-survey-tools.js';
import type { PrismaClient } from '../../../generated/prisma/client.js';
import type { SiteSurveyDetail } from '../../../services/site-survey.service.js';
import {
  SignedUrlService,
  type SignedUrlWithValidationResult,
} from '../../../services/signed-url.service.js';
import { resetStorageProvider } from '../../../storage/index.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const SURVEY_ID = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-11-28T00:00:00.000Z');

const ctx: ConnectorCallContext = {
  principal: { userId: 'user-1', clientId: 'client-1', connectionId: 'conn-1', scopes: ['read'] },
  request: {
    requestId: 'req-1',
    method: 'POST',
    path: '/mcp',
    ipAddress: '203.0.113.1',
    userAgent: 'Claude-User/1.0',
  },
  now: NOW,
};

function imageIdOf(i: number): string {
  return `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`;
}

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

type RunResult = Awaited<ReturnType<ReturnType<typeof createSiteSurveyTools>[number]['run']>>;

function errorOf(result: RunResult) {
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
    id: imageIdOf(i),
    surveyId: SURVEY_ID,
    originalPath: `surveys/${SURVEY_ID}/original-${i}.jpg`,
    thumbnailPath: `surveys/${SURVEY_ID}/thumb-${i}.jpg`,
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

type SignedUrlFn = SiteSurveyToolDeps['signedUrlService']['getSignedUrlWithValidation'];

/** 画像の ID を URL に入れて返す偽の発行（保存先は統合の試験と R2 の試験で確かめる） */
function fakeSignedUrl(
  resultOf: (imageId: string) => SignedUrlWithValidationResult = (imageId) => ({
    success: true,
    url: `https://bucket.example.com/${imageId}?X-Amz-Signature=secret`,
  })
): ReturnType<typeof vi.fn<SignedUrlFn>> {
  return vi.fn<SignedUrlFn>(async (imageId) => resultOf(imageId));
}

function depsWith(overrides: {
  guard?: ConnectorGuard;
  findById?: SiteSurveyToolDeps['siteSurveyService']['findById'];
  getSignedUrlWithValidation?: SignedUrlFn;
}): SiteSurveyToolDeps {
  return {
    guard: overrides.guard ?? allowingGuard(),
    siteSurveyService: {
      findByProjectId: vi.fn(),
      findById: overrides.findById ?? vi.fn().mockResolvedValue(surveyDetail(3)),
    },
    annotationService: { findByImageIds: vi.fn().mockResolvedValue({}) },
    photoRenderer: { renderBatch: vi.fn() },
    signedUrlService: {
      getSignedUrlWithValidation: overrides.getSignedUrlWithValidation ?? fakeSignedUrl(),
    },
  };
}

function originalUrlsTool(deps: SiteSurveyToolDeps) {
  const tool = createSiteSurveyTools(deps).find((t) => t.name === 'get_survey_photo_original_urls');
  if (tool === undefined) {
    throw new Error('get_survey_photo_original_urls が登録されていない');
  }
  return tool;
}

const DENIED = {
  allowed: false as const,
  error: { code: 'NOT_FOUND' as const, message: 'x', retryable: false },
};

describe('get_survey_photo_original_urls の期限（R2 の保存先。7.2, 7.3）', () => {
  const R2_ENV_KEYS = [
    'STORAGE_TYPE',
    'R2_ENDPOINT',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_NAME',
    'R2_PUBLIC_URL',
  ] as const;
  const saved = new Map<string, string | undefined>();

  beforeAll(() => {
    for (const key of R2_ENV_KEYS) {
      saved.set(key, process.env[key]);
    }
    process.env.STORAGE_TYPE = 'r2';
    process.env.R2_ENDPOINT = 'https://test-account.r2.cloudflarestorage.com';
    process.env.R2_ACCESS_KEY_ID = 'test-access-key-id';
    process.env.R2_SECRET_ACCESS_KEY = 'test-secret-access-key';
    process.env.R2_BUCKET_NAME = 'test-bucket';
    delete process.env.R2_PUBLIC_URL;
    resetStorageProvider();
  });

  afterAll(() => {
    for (const [key, value] of saved) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    resetStorageProvider();
    vi.useRealTimers();
  });

  it('画面と同じ SignedUrlService で、発行の時刻から 900 秒の期限の署名付き URL を返す', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const detail = surveyDetail(2);
    const findUnique = vi.fn(async (args: { where: { id: string } }) => {
      const image = detail.images.find((i) => i.id === args.where.id);
      return image === undefined
        ? null
        : {
            id: image.id,
            surveyId: SURVEY_ID,
            originalPath: image.originalPath,
            thumbnailPath: image.thumbnailPath,
          };
    });
    const prisma = { surveyImage: { findUnique } } as unknown as PrismaClient;
    const signedUrlService = new SignedUrlService({ prisma });
    // 閲覧範囲の検証は統合の試験で確かめる。ここでは保存先の署名の期限だけを見る
    vi.spyOn(signedUrlService, 'validateSignedUrlAccess').mockResolvedValue(true);

    const { getSurveyPhotoOriginalUrls } = createSiteSurveyToolDefinitions({
      ...depsWith({ findById: vi.fn().mockResolvedValue(detail) }),
      signedUrlService,
    });
    const outcome = await getSurveyPhotoOriginalUrls.execute({ siteSurveyId: SURVEY_ID }, ctx);
    if (!outcome.ok) {
      throw new Error(`操作が失敗した: ${outcome.error.code}`);
    }

    expect(ORIGINAL_URL_EXPIRES_IN_SECONDS).toBe(900);
    expect(outcome.data.expiresInSeconds).toBe(900);
    expect(outcome.data.photos).toHaveLength(2);
    for (const [i, photo] of outcome.data.photos.entries()) {
      const url = new URL(photo.url);
      expect(url.hostname).toBe('test-bucket.test-account.r2.cloudflarestorage.com');
      expect(url.pathname).toBe(`/${detail.images[i]!.originalPath}`);
      // 署名の時刻と期限。R2 は X-Amz-Date から 900 秒を過ぎた要求を拒む
      expect(url.searchParams.get('X-Amz-Date')).toBe('20261128T000000Z');
      expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
      expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    }
    // 縮小画像ではなく原画像の格納先を読む
    expect(findUnique.mock.calls.map(([args]) => args.where.id)).toEqual(
      detail.images.map((i) => i.id)
    );
  });
});

describe('get_survey_photo_original_urls の判定（7.4）', () => {
  const ids = [imageIdOf(2), imageIdOf(0)];

  it('写真の ID ごとに、指定の現場調査を親として判定し、指定の順に 900 秒で発行する', async () => {
    const guard = allowingGuard();
    const getSignedUrlWithValidation = fakeSignedUrl();
    const { getSurveyPhotoOriginalUrls } = createSiteSurveyToolDefinitions(
      depsWith({ guard, getSignedUrlWithValidation })
    );
    const outcome = await getSurveyPhotoOriginalUrls.execute(
      { siteSurveyId: SURVEY_ID, imageIds: ids },
      ctx
    );

    expect(vi.mocked(guard.authorize).mock.calls.map((call) => [call[1], call[2]])).toEqual(
      ids.map((imageId) => [
        'site_survey:read',
        { kind: 'surveyImage', siteSurveyId: SURVEY_ID, imageId },
      ])
    );
    expect(getSignedUrlWithValidation.mock.calls).toEqual(
      ids.map((imageId) => [imageId, 'user-1', 'original', 900])
    );
    expect(outcome).toEqual({
      ok: true,
      data: {
        siteSurveyId: SURVEY_ID,
        photos: [
          {
            imageId: imageIdOf(2),
            displayOrder: 2,
            url: `https://bucket.example.com/${imageIdOf(2)}?X-Amz-Signature=secret`,
          },
          {
            imageId: imageIdOf(0),
            displayOrder: 0,
            url: `https://bucket.example.com/${imageIdOf(0)}?X-Amz-Signature=secret`,
          },
        ],
        expiresInSeconds: 900,
        asOf: '2026-11-28T00:00:00.000Z',
      },
      export: {
        kind: 'connector_original_image_urls',
        projectId: PROJECT_ID,
        targetIds: [SURVEY_ID, ...ids],
        itemCount: 2,
      },
    });
  });

  it('どれかの写真が拒まれれば全体をその誤りにし、URL を発行せず記録しない', async () => {
    const guard = allowingGuard();
    vi.mocked(guard.authorize)
      .mockResolvedValueOnce({ allowed: true, projectId: PROJECT_ID })
      .mockResolvedValueOnce(DENIED);
    const findById = vi.fn();
    const getSignedUrlWithValidation = fakeSignedUrl();
    const run = runDeps();
    const error = errorOf(
      await originalUrlsTool(depsWith({ guard, findById, getSignedUrlWithValidation })).run(
        { siteSurveyId: SURVEY_ID, imageIds: ids },
        ctx,
        run
      )
    );
    expect(error).toMatchObject({ code: 'NOT_FOUND', retryable: false });
    expect(findById).not.toHaveBeenCalled();
    expect(getSignedUrlWithValidation).not.toHaveBeenCalled();
    expect(run.exportAudit.record).not.toHaveBeenCalled();
  });

  it('ID を省いたときは、現場調査をその実際の案件で判定してから発行する', async () => {
    const guard = allowingGuard();
    const { getSurveyPhotoOriginalUrls } = createSiteSurveyToolDefinitions(depsWith({ guard }));
    const outcome = await getSurveyPhotoOriginalUrls.execute({ siteSurveyId: SURVEY_ID }, ctx);
    expect(outcome.ok).toBe(true);
    expect(vi.mocked(guard.authorize).mock.calls.map((call) => [call[1], call[2]])).toEqual([
      ['site_survey:read', { kind: 'siteSurvey', projectId: PROJECT_ID, siteSurveyId: SURVEY_ID }],
    ]);
  });

  it('ID を省いて現場調査が拒まれれば、その誤りにして URL を発行しない', async () => {
    const guard = allowingGuard();
    vi.mocked(guard.authorize).mockResolvedValue(DENIED);
    const getSignedUrlWithValidation = fakeSignedUrl();
    const { getSurveyPhotoOriginalUrls } = createSiteSurveyToolDefinitions(
      depsWith({ guard, getSignedUrlWithValidation })
    );
    const outcome = await getSurveyPhotoOriginalUrls.execute({ siteSurveyId: SURVEY_ID }, ctx);
    expect(outcome).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(getSignedUrlWithValidation).not.toHaveBeenCalled();
  });

  it('ID を省いて現場調査が無いときも、権限を先に確かめる（権限が無ければ FORBIDDEN）', async () => {
    const guard = allowingGuard();
    vi.mocked(guard.requirePermission).mockResolvedValue({
      allowed: false,
      error: { code: 'FORBIDDEN', message: 'x', retryable: false },
    });
    const { getSurveyPhotoOriginalUrls } = createSiteSurveyToolDefinitions(
      depsWith({ guard, findById: vi.fn().mockResolvedValue(null) })
    );
    const outcome = await getSurveyPhotoOriginalUrls.execute({ siteSurveyId: SURVEY_ID }, ctx);
    expect(outcome).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(guard.requirePermission).toHaveBeenCalledWith(ctx, 'site_survey:read');
  });

  it('ID を省いて現場調査が無ければ、権限がある利用者には NOT_FOUND にする', async () => {
    const { getSurveyPhotoOriginalUrls } = createSiteSurveyToolDefinitions(
      depsWith({ findById: vi.fn().mockResolvedValue(null) })
    );
    const outcome = await getSurveyPhotoOriginalUrls.execute({ siteSurveyId: SURVEY_ID }, ctx);
    expect(outcome).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});

describe('get_survey_photo_original_urls の判定の後の不在と失敗', () => {
  const ids = [imageIdOf(0), imageIdOf(1)];

  it('判定の後に現場調査が消えたら NOT_FOUND にし、記録しない', async () => {
    const run = runDeps();
    const error = errorOf(
      await originalUrlsTool(depsWith({ findById: vi.fn().mockResolvedValue(null) })).run(
        { siteSurveyId: SURVEY_ID, imageIds: ids },
        ctx,
        run
      )
    );
    expect(error).toMatchObject({ code: 'NOT_FOUND', retryable: false });
    expect(run.exportAudit.record).not.toHaveBeenCalled();
    expect(run.logger.error).not.toHaveBeenCalled();
  });

  it('判定の後に写真が消えたら NOT_FOUND にし、URL を発行しない', async () => {
    const getSignedUrlWithValidation = fakeSignedUrl();
    const { getSurveyPhotoOriginalUrls } = createSiteSurveyToolDefinitions(
      depsWith({ findById: vi.fn().mockResolvedValue(surveyDetail(1)), getSignedUrlWithValidation })
    );
    const outcome = await getSurveyPhotoOriginalUrls.execute(
      { siteSurveyId: SURVEY_ID, imageIds: ids },
      ctx
    );
    expect(outcome).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(getSignedUrlWithValidation).not.toHaveBeenCalled();
  });

  it.each(['IMAGE_NOT_FOUND', 'ACCESS_DENIED'] as const)(
    '発行の検証が %s を返せば、全体を NOT_FOUND にして記録しない',
    async (failure) => {
      const getSignedUrlWithValidation = fakeSignedUrl((imageId) =>
        imageId === ids[1]
          ? { success: false, error: failure }
          : { success: true, url: 'https://bucket.example.com/x?X-Amz-Signature=secret' }
      );
      const run = runDeps();
      const result = await originalUrlsTool(depsWith({ getSignedUrlWithValidation })).run(
        { siteSurveyId: SURVEY_ID, imageIds: ids },
        ctx,
        run
      );
      expect(errorOf(result)).toMatchObject({ code: 'NOT_FOUND', retryable: false });
      expect(JSON.stringify(result)).not.toContain('X-Amz-Signature');
      expect(run.exportAudit.record).not.toHaveBeenCalled();
    }
  );

  it('発行に失敗すれば INTERNAL（再試行可）にし、記録せず、ログに URL を出さない', async () => {
    const getSignedUrlWithValidation = fakeSignedUrl((imageId) =>
      imageId === ids[1]
        ? { success: false, error: 'GENERATION_FAILED' }
        : { success: true, url: 'https://bucket.example.com/x?X-Amz-Signature=secret' }
    );
    const run = runDeps();
    const result = await originalUrlsTool(depsWith({ getSignedUrlWithValidation })).run(
      { siteSurveyId: SURVEY_ID, imageIds: ids },
      ctx,
      run
    );
    expect(errorOf(result)).toMatchObject({ code: 'INTERNAL', retryable: true });
    expect(JSON.stringify(result)).not.toContain('X-Amz-Signature');
    expect(run.exportAudit.record).not.toHaveBeenCalled();
    expect(run.logger.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(run.logger.error).mock.calls)).not.toContain('X-Amz-Signature');
  });
});

describe('get_survey_photo_original_urls の並びと続き', () => {
  it('ID を省くと全写真を並び順に 1 回 50 枚で返し、続きは nextCursor で取る', async () => {
    const detail = surveyDetail(51);
    const getSignedUrlWithValidation = fakeSignedUrl();
    const { getSurveyPhotoOriginalUrls } = createSiteSurveyToolDefinitions(
      depsWith({ findById: vi.fn().mockResolvedValue(detail), getSignedUrlWithValidation })
    );

    const first = await getSurveyPhotoOriginalUrls.execute({ siteSurveyId: SURVEY_ID }, ctx);
    if (!first.ok) {
      throw new Error(first.error.code);
    }
    expect(first.data.photos.map((p) => p.imageId)).toEqual(
      detail.images.slice(0, 50).map((i) => i.id)
    );
    expect(first.data.total).toBe(51);
    expect(first.data.nextCursor).toEqual(expect.any(String));
    expect(first.export).toEqual({
      kind: 'connector_original_image_urls',
      projectId: PROJECT_ID,
      targetIds: [SURVEY_ID, ...detail.images.slice(0, 50).map((i) => i.id)],
      itemCount: 50,
    });
    expect(getSignedUrlWithValidation).toHaveBeenCalledTimes(50);

    const second = await getSurveyPhotoOriginalUrls.execute(
      { siteSurveyId: SURVEY_ID, cursor: first.data.nextCursor },
      ctx
    );
    if (!second.ok) {
      throw new Error(second.error.code);
    }
    expect(second.data.photos.map((p) => p.imageId)).toEqual([imageIdOf(50)]);
    expect(second.data).not.toHaveProperty('nextCursor');
    expect(second.export?.itemCount).toBe(1);
  });

  it('写真の無い現場調査でも、0 件の結果と出力の記録を返す', async () => {
    const { getSurveyPhotoOriginalUrls } = createSiteSurveyToolDefinitions(
      depsWith({ findById: vi.fn().mockResolvedValue(surveyDetail(0)) })
    );
    const outcome = await getSurveyPhotoOriginalUrls.execute({ siteSurveyId: SURVEY_ID }, ctx);
    expect(outcome).toMatchObject({
      ok: true,
      data: { photos: [], total: 0 },
      export: {
        kind: 'connector_original_image_urls',
        targetIds: [SURVEY_ID],
        itemCount: 0,
      },
    });
  });

  it('別の現場調査の続きの手掛かりは VALIDATION_FAILED にする', async () => {
    const detail = surveyDetail(51);
    const { getSurveyPhotoOriginalUrls } = createSiteSurveyToolDefinitions(
      depsWith({ findById: vi.fn().mockResolvedValue(detail) })
    );
    const first = await getSurveyPhotoOriginalUrls.execute({ siteSurveyId: SURVEY_ID }, ctx);
    if (!first.ok) {
      throw new Error(first.error.code);
    }
    const other = await getSurveyPhotoOriginalUrls.execute(
      { siteSurveyId: '44444444-4444-4444-8444-444444444444', cursor: first.data.nextCursor },
      ctx
    );
    expect(other).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });
});
