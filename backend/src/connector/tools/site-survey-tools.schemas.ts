/**
 * @fileoverview 現場調査の操作の入力のスキーマ（claude-connector タスク 4.2）
 *
 * - connector 専用の JSON 向けのスキーマ。文は日本語で、知らない欄は欄の名前を示す
 * - `z.preprocess` は使わない（操作の一覧の JSON Schema への変換を崩さないため）
 * - 4.3・4.4 の操作（写真・原寸の URL）のスキーマは、それぞれのタスクがここに足す
 *
 * Requirements: 6.1, 6.2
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
