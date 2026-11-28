/**
 * @fileoverview 現場調査の操作の入力のスキーマ（claude-connector タスク 4.2, 4.3）
 *
 * - connector 専用の JSON 向けのスキーマ。文は日本語で、知らない欄は欄の名前を示す
 * - `z.preprocess` は使わない（操作の一覧の JSON Schema への変換を崩さないため）
 * - 4.4 の操作（原寸の URL）のスキーマは、そのタスクがここに足す
 *
 * Requirements: 6.1, 6.2, 6.3
 * Design: SiteSurveyTools, ToolErrors（入力の検査）
 */

import { z } from 'zod';

/** 続きの手掛かりの文字の上限（正しい手掛かりは 200 字に満たない） */
const CURSOR_MAX_LENGTH = 1_000;

/**
 * 入力の全体（オブジェクト）の誤りの文。知らない欄は欄の名前を示す（zod の英語の既定の文を出さない）
 */
const inputObjectError: z.core.$ZodErrorMap = (issue) =>
  issue.code === 'unrecognized_keys'
    ? `知らない欄があります（${issue.keys.join(', ')}）。この操作が受ける欄だけを渡してください`
    : '入力はオブジェクトで渡してください';

const projectIdField = z.uuid('案件の ID の形が正しくありません').describe('案件の ID');

const siteSurveyIdField = z
  .uuid('現場調査の ID の形が正しくありません')
  .describe('現場調査の ID（list_site_surveys の結果の id）');

function cursorField(description: string) {
  return z
    .string('続きの手掛かりは文字で指定してください')
    .min(1, '続きの手掛かりが空です')
    .max(CURSOR_MAX_LENGTH, '続きの手掛かりが長すぎます')
    .optional()
    .describe(description);
}

export const listSiteSurveysInputSchema = z.strictObject(
  {
    projectId: projectIdField,
    cursor: cursorField('前の結果の nextCursor。同じ projectId で渡す'),
  },
  { error: inputObjectError }
);

export type ListSiteSurveysInput = z.infer<typeof listSiteSurveysInputSchema>;

export const getSiteSurveyInputSchema = z.strictObject(
  {
    projectId: projectIdField,
    siteSurveyId: siteSurveyIdField,
    cursor: cursorField('前の結果の nextCursor。同じ projectId と siteSurveyId で渡す'),
  },
  { error: inputObjectError }
);

export type GetSiteSurveyInput = z.infer<typeof getSiteSurveyInputSchema>;

/** get_survey_photos が 1 回に受ける写真の ID の上限（design §Connector / Tools） */
export const SURVEY_PHOTOS_MAX_IDS = 10;

export const getSurveyPhotosInputSchema = z.strictObject(
  {
    siteSurveyId: siteSurveyIdField,
    imageIds: z
      .array(z.uuid('写真の ID の形が正しくありません'), '写真の ID は配列で指定してください')
      .min(1, '写真の ID を 1 つ以上指定してください')
      .max(
        SURVEY_PHOTOS_MAX_IDS,
        `写真の ID は 1 回に ${SURVEY_PHOTOS_MAX_IDS} 個までです。残りは次の呼び出しで指定してください`
      )
      .refine((ids) => new Set(ids).size === ids.length, '同じ写真の ID が重なっています')
      .describe(
        `写真の ID（get_site_survey の結果の imageId）。1〜${SURVEY_PHOTOS_MAX_IDS} 個で、この順に返す`
      ),
  },
  { error: inputObjectError }
);

export type GetSurveyPhotosInput = z.infer<typeof getSurveyPhotosInputSchema>;
