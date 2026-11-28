/**
 * @fileoverview 案件の一覧と詳細の操作の入力のスキーマ（claude-connector タスク 4.1）
 *
 * - connector 専用の JSON 向けのスキーマ。画面のクエリの文字（`status=A,B`）ではなく配列で受ける
 * - 検索の欄の下限は画面の案件の一覧（`projectFilterSchema`）と同じ 2 文字、状態は同じ 12 値
 * - `z.preprocess` は使わない（操作の一覧の JSON Schema への変換を崩さないため）
 *
 * Requirements (claude-connector): 5.1, 5.2
 * Design: ProjectTools, ToolErrors（入力の検査）
 */

import { z } from 'zod';
import { PROJECT_VALIDATION_MESSAGES } from '../../schemas/project.schema.js';
import { PROJECT_STATUSES } from '../../types/project.types.js';

/** 続きの手掛かりの文字の上限（正しい手掛かりは 200 字に満たない） */
const CURSOR_MAX_LENGTH = 1_000;

/**
 * 入力の全体（オブジェクト）の誤りの文。知らない欄は欄の名前を示す（zod の英語の既定の文を出さない）
 */
const inputObjectError: z.core.$ZodErrorMap = (issue) =>
  issue.code === 'unrecognized_keys'
    ? `知らない欄があります（${issue.keys.join(', ')}）。この操作が受ける欄だけを渡してください`
    : '入力はオブジェクトで渡してください';

export const listProjectsInputSchema = z.strictObject(
  {
    search: z
      .string('検索は文字で指定してください')
      .min(2, PROJECT_VALIDATION_MESSAGES.SEARCH_TOO_SHORT)
      .optional()
      .describe(
        '案件名・取引先名（フリガナ）・営業担当者・工事担当者の部分一致の検索（2 文字以上）'
      ),
    status: z
      .array(
        z.enum(PROJECT_STATUSES, PROJECT_VALIDATION_MESSAGES.STATUS_INVALID),
        '状態は配列（例：["SURVEYING"]）で指定してください'
      )
      .min(1, '状態を 1 つ以上指定してください')
      .max(PROJECT_STATUSES.length, `状態は ${PROJECT_STATUSES.length} 個までです`)
      .optional()
      .describe('状態の絞り込み（いずれかに一致）。省略するとすべての状態'),
    cursor: z
      .string('続きの手掛かりは文字で指定してください')
      .min(1, '続きの手掛かりが空です')
      .max(CURSOR_MAX_LENGTH, '続きの手掛かりが長すぎます')
      .optional()
      .describe('前の結果の nextCursor。同じ search と status で渡す'),
  },
  { error: inputObjectError }
);

export type ListProjectsInput = z.infer<typeof listProjectsInputSchema>;

export const getProjectInputSchema = z.strictObject(
  {
    projectId: z.uuid('案件の ID の形が正しくありません').describe('案件の ID'),
  },
  { error: inputObjectError }
);

export type GetProjectInput = z.infer<typeof getProjectInputSchema>;
