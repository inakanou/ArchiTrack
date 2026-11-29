/**
 * @fileoverview 案件の一覧と詳細の操作の入力のスキーマの単体の試験（claude-connector タスク 4.1）
 *
 * - 検索の欄の下限（2 文字）と状態の 12 値は、画面の案件の一覧と同じ定数と文で検査する
 * - 状態は配列で受ける（画面のクエリの文字 `A,B` ではない）
 * - 知らない欄は欄の名前を示して拒み、オブジェクトでない入力は日本語の文で拒む（zod の英語の既定の文を出さない）
 * - 案件の ID は UUID の形だけを受ける
 *
 * Requirements (claude-connector): 5.1, 5.2
 */

import { describe, it, expect } from 'vitest';
import {
  getProjectInputSchema,
  listProjectsInputSchema,
} from '../../../connector/tools/project-tools.schemas.js';
import { PROJECT_VALIDATION_MESSAGES } from '../../../schemas/project.schema.js';
import { PROJECT_STATUSES } from '../../../types/project.types.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';

function issuesOf(result: { success: boolean; error?: { issues: unknown[] } }) {
  expect(result.success).toBe(false);
  return (result.error?.issues ?? []) as Array<{ path: PropertyKey[]; message: string }>;
}

describe('list_projects の入力のスキーマ（5.1）', () => {
  it('欄を省けば全件の条件として受ける', () => {
    expect(listProjectsInputSchema.parse({})).toEqual({});
  });

  it('検索・状態の配列・続きの手掛かりを受ける', () => {
    const input = { search: '改修', status: ['SURVEYING', 'PREPARING'], cursor: 'abc' };
    expect(listProjectsInputSchema.parse(input)).toEqual(input);
  });

  it('検索は 2 文字未満を画面の案件の一覧と同じ文で拒む', () => {
    const [issue] = issuesOf(listProjectsInputSchema.safeParse({ search: 'a' }));
    expect(issue?.path).toEqual(['search']);
    expect(issue?.message).toBe(PROJECT_VALIDATION_MESSAGES.SEARCH_TOO_SHORT);
  });

  it('状態は画面と同じ 12 値だけを受け、知らない値は画面と同じ文で拒む', () => {
    expect(PROJECT_STATUSES).toHaveLength(12);
    expect(listProjectsInputSchema.safeParse({ status: [...PROJECT_STATUSES] }).success).toBe(true);
    const [issue] = issuesOf(listProjectsInputSchema.safeParse({ status: ['UNKNOWN'] }));
    expect(issue?.path).toEqual(['status', 0]);
    expect(issue?.message).toBe(PROJECT_VALIDATION_MESSAGES.STATUS_INVALID);
  });

  it('状態を画面のクエリの文字（カンマ区切り）で渡せば、配列で渡すよう示して拒む', () => {
    const [issue] = issuesOf(listProjectsInputSchema.safeParse({ status: 'SURVEYING,PREPARING' }));
    expect(issue?.message).toContain('配列');
  });

  it('状態の空の配列と、12 個を超える配列を拒む', () => {
    expect(issuesOf(listProjectsInputSchema.safeParse({ status: [] }))[0]?.message).toBe(
      '状態を 1 つ以上指定してください'
    );
    const tooMany = [...PROJECT_STATUSES, PROJECT_STATUSES[0]];
    expect(issuesOf(listProjectsInputSchema.safeParse({ status: tooMany }))[0]?.message).toBe(
      `状態は ${PROJECT_STATUSES.length} 個までです`
    );
  });

  it('続きの手掛かりは空と長すぎる文字を拒む', () => {
    expect(issuesOf(listProjectsInputSchema.safeParse({ cursor: '' }))[0]?.message).toBe(
      '続きの手掛かりが空です'
    );
    expect(
      issuesOf(listProjectsInputSchema.safeParse({ cursor: 'x'.repeat(1_001) }))[0]?.message
    ).toBe('続きの手掛かりが長すぎます');
  });

  it('知らない欄は欄の名前を示して拒む', () => {
    const [issue] = issuesOf(listProjectsInputSchema.safeParse({ search: '改修', page: 2 }));
    expect(issue?.message).toBe(
      '知らない欄があります（page）。この操作が受ける欄だけを渡してください'
    );
  });

  it('オブジェクトでない入力は日本語の文で拒む', () => {
    const [issue] = issuesOf(listProjectsInputSchema.safeParse('SURVEYING'));
    expect(issue?.message).toBe('入力はオブジェクトで渡してください');
  });
});

describe('get_project の入力のスキーマ（5.2）', () => {
  it('UUID の案件の ID を受ける', () => {
    expect(getProjectInputSchema.parse({ projectId: PROJECT_ID })).toEqual({
      projectId: PROJECT_ID,
    });
  });

  it('UUID でない案件の ID を日本語の文で拒む', () => {
    const [issue] = issuesOf(getProjectInputSchema.safeParse({ projectId: 'project-1' }));
    expect(issue?.path).toEqual(['projectId']);
    expect(issue?.message).toBe('案件の ID の形が正しくありません');
  });

  it('知らない欄は欄の名前を示して拒み、オブジェクトでない入力も拒む', () => {
    expect(
      issuesOf(getProjectInputSchema.safeParse({ projectId: PROJECT_ID, extra: 1 }))[0]?.message
    ).toBe('知らない欄があります（extra）。この操作が受ける欄だけを渡してください');
    expect(issuesOf(getProjectInputSchema.safeParse(null))[0]?.message).toBe(
      '入力はオブジェクトで渡してください'
    );
  });
});
