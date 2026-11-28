/**
 * @fileoverview 結果の大きさの計測と詰め方、続きの手掛かりの確かめ（claude-connector タスク 2.2）
 *
 * Requirements (claude-connector): 4.1（1 つの操作の結果を 15 万文字以内に収める）、4.2（分けて返し、続きの手掛かりを含める）
 * Design: ResultBudget
 */

import { describe, expect, it } from 'vitest';
import {
  ITEM_TEXT_FIELD_MAX_CHARS,
  RESULT_LIST_PAGE_SIZE,
  RESULT_MAX_CHARS,
  RESULT_TARGET_CHARS,
  computeCursorKey,
  createResultBudget,
  truncateLongTextFields,
} from '../../../connector/result-budget.js';
import type { ToolImage } from '../../../connector/connector.types.js';

/** 上限いっぱいの写真（コメント 2,000 字と、注釈の上限いっぱいの 5,000 字） */
interface PhotoItem {
  readonly id: string;
  readonly displayOrder: number;
  readonly comment: string;
  readonly annotationSummary: string;
}

function makeMaxPhotos(count: number): PhotoItem[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    displayOrder: index,
    // 逃がし文字で膨らむ文字（" と \）を混ぜる
    comment: `"\\`.repeat(1000),
    annotationSummary: 'あ'.repeat(5000),
  }));
}

/** JSON の配列の 1 項目の文字数（区切りの , を含める） */
function measureJsonItem(item: unknown): number {
  return JSON.stringify(item).length + 1;
}

function encodeRaw(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

const SURVEY_SCOPE = {
  tool: 'get_site_survey',
  target: { projectId: 'p-1', siteSurveyId: 's-1' },
  paging: 'packed' as const,
};

const LIST_SCOPE = {
  tool: 'list_projects',
  target: { search: '改修', status: ['IN_PROGRESS'] },
  paging: 'list' as const,
};

describe('ResultBudget の定数', () => {
  it('上限 150,000 文字・詰める予算 145,000 文字・一覧の 1 ページ 50 件・1 欄 2,000 字', () => {
    const budget = createResultBudget(SURVEY_SCOPE);
    expect(budget.maxChars).toBe(150_000);
    expect(budget.targetChars).toBe(145_000);
    expect(budget.listPageSize).toBe(50);
    expect(RESULT_MAX_CHARS).toBe(150_000);
    expect(RESULT_TARGET_CHARS).toBe(145_000);
    expect(RESULT_LIST_PAGE_SIZE).toBe(50);
    expect(ITEM_TEXT_FIELD_MAX_CHARS).toBe(2_000);
  });
});

describe('measure', () => {
  it('text の文字数と画像の base64 の文字数を合わせて数える', () => {
    const budget = createResultBudget(SURVEY_SCOPE);
    const images: ToolImage[] = [
      { mimeType: 'image/jpeg', base64: 'A'.repeat(1000) },
      { mimeType: 'image/png', base64: 'B'.repeat(234) },
    ];
    expect(budget.measure('{"a":1}', images)).toBe(7 + 1000 + 234);
    expect(budget.measure('', [])).toBe(0);
  });
});

describe('pack', () => {
  it('上限いっぱいの写真 50 枚を予算まで詰め、続きで全件を重なりも抜けもなく取れる', () => {
    const budget = createResultBudget(SURVEY_SCOPE);
    const photos = makeMaxPhotos(50);
    const envelope = { survey: { id: 's-1', name: '現地調査' }, photos: [] as PhotoItem[] };

    const collected: PhotoItem[] = [];
    let offset = 0;
    let calls = 0;
    for (;;) {
      calls += 1;
      expect(calls).toBeLessThan(50);
      const cursorProbe = budget.encodeCursor(photos.length);
      const fixedChars = JSON.stringify({ ...envelope, nextCursor: cursorProbe }).length;
      const { taken, nextOffset } = budget.pack(photos, offset, measureJsonItem, fixedChars);

      expect(taken.length).toBeGreaterThan(0);
      const nextCursor = nextOffset === null ? undefined : budget.encodeCursor(nextOffset);
      const text = JSON.stringify({ ...envelope, photos: taken, nextCursor });
      expect(budget.measure(text, [])).toBeLessThanOrEqual(budget.targetChars);

      collected.push(...taken);
      if (nextOffset === null) {
        break;
      }
      expect(nextOffset).toBe(offset + taken.length);
      // 続きは cursor を通して受け取る
      const decoded = budget.decodeCursor(nextCursor);
      expect(decoded).toEqual({ ok: true, value: nextOffset });
      if (!decoded.ok) {
        break;
      }
      offset = decoded.value;
    }

    expect(calls).toBeGreaterThan(1);
    expect(collected.map((photo) => photo.id)).toEqual(photos.map((photo) => photo.id));
    expect(new Set(collected.map((photo) => photo.id)).size).toBe(photos.length);
  });

  it('上限まで埋めた明細行 300 行も、予算に収めて重なりなく全件を取れる', () => {
    const budget = createResultBudget({
      tool: 'get_received_quotation',
      target: { projectId: 'p-1', receivedQuotationId: 'q-1' },
      paging: 'packed',
    });
    const lines = Array.from({ length: 300 }, (_, index) => ({
      id: `line-${index}`,
      lineOrder: index,
      name: '名'.repeat(2000),
      specification: '規'.repeat(2000),
      unit: '単'.repeat(2000),
      remarks: '備'.repeat(2000),
    }));
    const fixedChars = JSON.stringify({ lines: [], nextCursor: budget.encodeCursor(300) }).length;

    const collectedIds: string[] = [];
    let offset = 0;
    for (let calls = 0; calls < 300; calls += 1) {
      const { taken, nextOffset } = budget.pack(lines, offset, measureJsonItem, fixedChars);
      const nextCursor = nextOffset === null ? undefined : budget.encodeCursor(nextOffset);
      expect(JSON.stringify({ lines: taken, nextCursor }).length).toBeLessThanOrEqual(
        budget.targetChars
      );
      collectedIds.push(...taken.map((line) => line.id));
      if (nextOffset === null) {
        break;
      }
      offset = nextOffset;
    }

    expect(collectedIds).toEqual(lines.map((line) => line.id));
  });

  it('すべて入るときは残りの全件を返し、nextOffset は null', () => {
    const budget = createResultBudget(SURVEY_SCOPE);
    const items = ['a', 'b', 'c', 'd'];
    const result = budget.pack(items, 1, () => 10, 100);
    expect(result.taken).toEqual(['b', 'c', 'd']);
    expect(result.nextOffset).toBeNull();
  });

  it('予算ちょうどまでは詰め、超える項目の手前で止める', () => {
    const budget = createResultBudget(SURVEY_SCOPE);
    const items = [1, 2, 3, 4];
    // 145,000 - 固定 45,000 = 100,000 文字に、50,000 文字の項目はちょうど 2 件まで入る
    const exact = budget.pack(items, 0, () => 50_000, 45_000);
    expect(exact.taken).toEqual([1, 2]);
    expect(exact.nextOffset).toBe(2);

    // 1 文字でも超えれば 2 件目の手前で止める
    const over = budget.pack(items, 0, () => 50_000, 45_001);
    expect(over.taken).toEqual([1]);
    expect(over.nextOffset).toBe(1);
  });

  it('1 件も入らないときも先頭の 1 件を返し、続きが進まなくなることを防ぐ', () => {
    const budget = createResultBudget(SURVEY_SCOPE);
    const result = budget.pack(['big', 'next'], 0, () => 200_000, 0);
    expect(result.taken).toEqual(['big']);
    expect(result.nextOffset).toBe(1);
  });

  it('開始の位置が末尾以降なら空で、nextOffset は null', () => {
    const budget = createResultBudget(SURVEY_SCOPE);
    expect(budget.pack(['a'], 1, () => 1, 0)).toEqual({ taken: [], nextOffset: null });
    expect(budget.pack(['a'], 5, () => 1, 0)).toEqual({ taken: [], nextOffset: null });
  });
});

describe('encodeCursor と decodeCursor', () => {
  it('cursor は base64url の {"v":1,"tool","key","offset"} で、key は対象の SHA-256 の先頭 16 字', () => {
    const budget = createResultBudget(SURVEY_SCOPE);
    const cursor = budget.encodeCursor(7);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    expect(parsed).toEqual({
      v: 1,
      tool: 'get_site_survey',
      key: computeCursorKey(SURVEY_SCOPE.target),
      offset: 7,
    });
    expect(computeCursorKey(SURVEY_SCOPE.target)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('key は対象の項目の順に依らず、値が違えば変わる', () => {
    expect(computeCursorKey({ a: '1', b: '2' })).toBe(computeCursorKey({ b: '2', a: '1' }));
    expect(computeCursorKey({ a: '1' })).not.toBe(computeCursorKey({ a: '2' }));
    expect(computeCursorKey({ a: '1', b: undefined })).toBe(computeCursorKey({ a: '1' }));
    expect(computeCursorKey({ status: ['A', 'B'] })).not.toBe(computeCursorKey({ status: ['A'] }));
  });

  it('cursor を省けば 0 を返す', () => {
    const budget = createResultBudget(LIST_SCOPE);
    expect(budget.decodeCursor(undefined)).toEqual({ ok: true, value: 0 });
  });

  it('自分の作った cursor は同じ offset に戻る', () => {
    const list = createResultBudget(LIST_SCOPE);
    expect(list.decodeCursor(list.encodeCursor(100))).toEqual({ ok: true, value: 100 });
    const packed = createResultBudget(SURVEY_SCOPE);
    expect(packed.decodeCursor(packed.encodeCursor(13))).toEqual({ ok: true, value: 13 });
  });

  function expectRejected(
    result: ReturnType<ReturnType<typeof createResultBudget>['decodeCursor']>
  ) {
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(result.error.retryable).toBe(false);
    expect(result.error.fields).toEqual([{ path: 'cursor', reason: expect.any(String) }]);
    expect(result.error.message.length).toBeGreaterThan(0);
  }

  it('形の誤った cursor を拒む', () => {
    const budget = createResultBudget(SURVEY_SCOPE);
    const key = computeCursorKey(SURVEY_SCOPE.target);
    const malformed = [
      '',
      '!!!',
      'not base64 at all',
      Buffer.from('not json', 'utf8').toString('base64url'),
      encodeRaw(null),
      encodeRaw([1]),
      encodeRaw(5),
      encodeRaw({ v: 2, tool: 'get_site_survey', key, offset: 0 }),
      encodeRaw({ tool: 'get_site_survey', key, offset: 0 }),
      encodeRaw({ v: 1, tool: 'get_site_survey', key, offset: -1 }),
      encodeRaw({ v: 1, tool: 'get_site_survey', key, offset: 1.5 }),
      encodeRaw({ v: 1, tool: 'get_site_survey', key, offset: '3' }),
      encodeRaw({ v: 1, tool: 'get_site_survey', key, offset: Number.MAX_SAFE_INTEGER + 1 }),
      encodeRaw({ v: 1, tool: 'get_site_survey', key: 5, offset: 0 }),
      encodeRaw({ v: 1, tool: 'get_site_survey', key, offset: 0, extra: true }),
      `${budget.encodeCursor(3)}=`,
    ];
    for (const cursor of malformed) {
      expectRejected(budget.decodeCursor(cursor));
    }
  });

  it('別の操作の cursor を拒む', () => {
    const survey = createResultBudget(SURVEY_SCOPE);
    const photos = createResultBudget({ ...SURVEY_SCOPE, tool: 'get_survey_photo_original_urls' });
    expectRejected(survey.decodeCursor(photos.encodeCursor(3)));
  });

  it('別の対象（別の ID や別の絞り込み）の cursor を拒む', () => {
    const survey = createResultBudget(SURVEY_SCOPE);
    const other = createResultBudget({
      ...SURVEY_SCOPE,
      target: { projectId: 'p-1', siteSurveyId: 's-2' },
    });
    expectRejected(survey.decodeCursor(other.encodeCursor(3)));

    const list = createResultBudget(LIST_SCOPE);
    const otherFilter = createResultBudget({
      ...LIST_SCOPE,
      target: { search: '新築', status: ['IN_PROGRESS'] },
    });
    expectRejected(list.decodeCursor(otherFilter.encodeCursor(50)));
  });

  it('一覧の操作で 50 の倍数でない offset を拒む', () => {
    const list = createResultBudget(LIST_SCOPE);
    const key = computeCursorKey(LIST_SCOPE.target);
    for (const offset of [1, 49, 51, 125]) {
      expectRejected(list.decodeCursor(encodeRaw({ v: 1, tool: 'list_projects', key, offset })));
    }
    expect(list.decodeCursor(encodeRaw({ v: 1, tool: 'list_projects', key, offset: 150 }))).toEqual(
      { ok: true, value: 150 }
    );
  });

  it('不正な offset の cursor は作らない', () => {
    const list = createResultBudget(LIST_SCOPE);
    expect(() => list.encodeCursor(25)).toThrow(RangeError);
    expect(() => list.encodeCursor(-50)).toThrow(RangeError);
    const packed = createResultBudget(SURVEY_SCOPE);
    expect(() => packed.encodeCursor(1.5)).toThrow(RangeError);
  });
});

describe('truncateLongTextFields', () => {
  it('2,000 字を超える文字の欄を 2,000 字で切り、切った欄の名前を返す', () => {
    const item = {
      id: 'line-1',
      name: 'あ'.repeat(2001),
      unit: 'm',
      remarks: 'x'.repeat(5000),
      quantity: 3,
      memo: null,
    };
    const result = truncateLongTextFields(item);
    expect(result.item.name).toBe('あ'.repeat(2000));
    expect(result.item.remarks).toBe('x'.repeat(2000));
    expect(result.item.unit).toBe('m');
    expect(result.item.id).toBe('line-1');
    expect(result.item.quantity).toBe(3);
    expect(result.item.memo).toBeNull();
    expect(result.truncatedFields).toEqual(['name', 'remarks']);
    // 元の項目は変えない
    expect(item.name.length).toBe(2001);
  });

  it('ちょうど 2,000 字の欄は切らず、切った欄が無ければ空の一覧を返す', () => {
    const item = { comment: 'a'.repeat(2000) };
    const result = truncateLongTextFields(item);
    expect(result.item.comment).toBe(item.comment);
    expect(result.truncatedFields).toEqual([]);
  });

  it('字は符号位置で数え、サロゲートペアの途中で切らない', () => {
    const item = { comment: '𠮷'.repeat(2001) };
    const result = truncateLongTextFields(item);
    expect(Array.from(result.item.comment)).toHaveLength(2000);
    expect(result.item.comment).toBe('𠮷'.repeat(2000));
    expect(result.truncatedFields).toEqual(['comment']);
  });
});
