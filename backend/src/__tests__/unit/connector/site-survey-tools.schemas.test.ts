/**
 * @fileoverview 現場調査の操作の入力のスキーマの単体の試験（claude-connector タスク 4.2, 4.3, 4.4）
 *
 * - 案件・現場調査・写真の ID は UUID の形だけを受ける
 * - get_survey_photos は写真の ID を 1〜10 個、重なり無しで受ける（6.3）
 * - get_survey_photo_original_urls は写真の ID を 1〜50 個で受け、省けば続きの手掛かりで全写真をたどる。
 *   写真の ID と続きの手掛かりは同時に渡せない（7.1）
 * - 知らない欄は欄の名前を示して拒み、オブジェクトでない入力は日本語の文で拒む
 *
 * Requirements (claude-connector): 6.1, 6.2, 6.3, 7.1
 */

import { describe, it, expect } from 'vitest';
import {
  SURVEY_PHOTOS_MAX_IDS,
  SURVEY_PHOTO_ORIGINAL_URLS_MAX_IDS,
  getSiteSurveyInputSchema,
  getSurveyPhotoOriginalUrlsInputSchema,
  getSurveyPhotosInputSchema,
  listSiteSurveysInputSchema,
} from '../../../connector/tools/site-survey-tools.schemas.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const SURVEY_ID = '22222222-2222-4222-8222-222222222222';

function imageId(i: number): string {
  return `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`;
}

function issuesOf(result: { success: boolean; error?: { issues: unknown[] } }) {
  expect(result.success).toBe(false);
  return (result.error?.issues ?? []) as Array<{ path: PropertyKey[]; message: string }>;
}

describe('list_site_surveys と get_site_survey の入力（6.1, 6.2）', () => {
  it('案件の ID と続きの手掛かりを受ける', () => {
    expect(listSiteSurveysInputSchema.parse({ projectId: PROJECT_ID, cursor: 'c' })).toEqual({
      projectId: PROJECT_ID,
      cursor: 'c',
    });
    expect(
      getSiteSurveyInputSchema.parse({ projectId: PROJECT_ID, siteSurveyId: SURVEY_ID })
    ).toEqual({ projectId: PROJECT_ID, siteSurveyId: SURVEY_ID });
  });

  it('UUID でない ID を欄ごとの日本語の文で拒む', () => {
    const issues = issuesOf(
      getSiteSurveyInputSchema.safeParse({ projectId: 'p', siteSurveyId: 's' })
    );
    expect(issues.map((issue) => [issue.path, issue.message])).toEqual([
      [['projectId'], '案件の ID の形が正しくありません'],
      [['siteSurveyId'], '現場調査の ID の形が正しくありません'],
    ]);
  });

  it('続きの手掛かりの空と長すぎる文字を拒む', () => {
    expect(
      issuesOf(listSiteSurveysInputSchema.safeParse({ projectId: PROJECT_ID, cursor: '' }))[0]
        ?.message
    ).toBe('続きの手掛かりが空です');
    expect(
      issuesOf(
        listSiteSurveysInputSchema.safeParse({ projectId: PROJECT_ID, cursor: 'x'.repeat(1_001) })
      )[0]?.message
    ).toBe('続きの手掛かりが長すぎます');
  });

  it('知らない欄は欄の名前を示して拒み、オブジェクトでない入力は日本語の文で拒む', () => {
    expect(
      issuesOf(listSiteSurveysInputSchema.safeParse({ projectId: PROJECT_ID, page: 1 }))[0]?.message
    ).toBe('知らない欄があります（page）。この操作が受ける欄だけを渡してください');
    expect(issuesOf(getSiteSurveyInputSchema.safeParse(PROJECT_ID))[0]?.message).toBe(
      '入力はオブジェクトで渡してください'
    );
  });
});

describe('get_survey_photos の入力（6.3）', () => {
  it(`写真の ID を 1〜${SURVEY_PHOTOS_MAX_IDS} 個、指定の順のまま受ける`, () => {
    const ids = Array.from({ length: SURVEY_PHOTOS_MAX_IDS }, (_, i) => imageId(i)).reverse();
    expect(getSurveyPhotosInputSchema.parse({ siteSurveyId: SURVEY_ID, imageIds: ids })).toEqual({
      siteSurveyId: SURVEY_ID,
      imageIds: ids,
    });
  });

  it('空・上限を超える・重なる写真の ID を拒む', () => {
    expect(
      issuesOf(getSurveyPhotosInputSchema.safeParse({ siteSurveyId: SURVEY_ID, imageIds: [] }))[0]
        ?.message
    ).toBe('写真の ID を 1 つ以上指定してください');
    const tooMany = Array.from({ length: SURVEY_PHOTOS_MAX_IDS + 1 }, (_, i) => imageId(i));
    expect(
      issuesOf(
        getSurveyPhotosInputSchema.safeParse({ siteSurveyId: SURVEY_ID, imageIds: tooMany })
      )[0]?.message
    ).toContain(`${SURVEY_PHOTOS_MAX_IDS} 個まで`);
    expect(
      issuesOf(
        getSurveyPhotosInputSchema.safeParse({
          siteSurveyId: SURVEY_ID,
          imageIds: [imageId(1), imageId(1)],
        })
      )[0]?.message
    ).toBe('同じ写真の ID が重なっています');
  });

  it('写真の ID を省けば拒み、知らない欄も拒む', () => {
    expect(getSurveyPhotosInputSchema.safeParse({ siteSurveyId: SURVEY_ID }).success).toBe(false);
    expect(
      issuesOf(
        getSurveyPhotosInputSchema.safeParse({
          siteSurveyId: SURVEY_ID,
          imageIds: [imageId(1)],
          size: 'large',
        })
      )[0]?.message
    ).toBe('知らない欄があります（size）。この操作が受ける欄だけを渡してください');
  });
});

describe('get_survey_photo_original_urls の入力（7.1）', () => {
  it('写真の ID を省き、続きの手掛かりで全写真をたどれる', () => {
    expect(
      getSurveyPhotoOriginalUrlsInputSchema.parse({ siteSurveyId: SURVEY_ID, cursor: 'next' })
    ).toEqual({ siteSurveyId: SURVEY_ID, cursor: 'next' });
  });

  it(`写真の ID は 1〜${SURVEY_PHOTO_ORIGINAL_URLS_MAX_IDS} 個で、重なりを拒む`, () => {
    const max = Array.from({ length: SURVEY_PHOTO_ORIGINAL_URLS_MAX_IDS }, (_, i) => imageId(i));
    expect(
      getSurveyPhotoOriginalUrlsInputSchema.safeParse({ siteSurveyId: SURVEY_ID, imageIds: max })
        .success
    ).toBe(true);
    expect(
      issuesOf(
        getSurveyPhotoOriginalUrlsInputSchema.safeParse({
          siteSurveyId: SURVEY_ID,
          imageIds: [...max, imageId(99)],
        })
      )[0]?.message
    ).toContain(`${SURVEY_PHOTO_ORIGINAL_URLS_MAX_IDS} 個まで`);
    expect(
      issuesOf(
        getSurveyPhotoOriginalUrlsInputSchema.safeParse({ siteSurveyId: SURVEY_ID, imageIds: [] })
      )[0]?.message
    ).toContain('imageIds を省いてください');
    expect(
      issuesOf(
        getSurveyPhotoOriginalUrlsInputSchema.safeParse({
          siteSurveyId: SURVEY_ID,
          imageIds: [imageId(2), imageId(2)],
        })
      )[0]?.message
    ).toBe('同じ写真の ID が重なっています');
  });

  it('写真の ID と続きの手掛かりを同時に渡せば、続きの手掛かりの欄の誤りにする', () => {
    const [issue] = issuesOf(
      getSurveyPhotoOriginalUrlsInputSchema.safeParse({
        siteSurveyId: SURVEY_ID,
        imageIds: [imageId(1)],
        cursor: 'next',
      })
    );
    expect(issue?.path).toEqual(['cursor']);
    expect(issue?.message).toBe('続きの手掛かりは imageIds を省いたときだけ渡せます');
  });

  it('知らない欄は欄の名前を示して拒み、オブジェクトでない入力は日本語の文で拒む', () => {
    expect(
      issuesOf(
        getSurveyPhotoOriginalUrlsInputSchema.safeParse({ siteSurveyId: SURVEY_ID, limit: 5 })
      )[0]?.message
    ).toBe('知らない欄があります（limit）。この操作が受ける欄だけを渡してください');
    expect(issuesOf(getSurveyPhotoOriginalUrlsInputSchema.safeParse(42))[0]?.message).toBe(
      '入力はオブジェクトで渡してください'
    );
  });
});
