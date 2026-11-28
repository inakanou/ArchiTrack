/**
 * @fileoverview 似た過去単価の検索の操作の入力のスキーマの単体の試験（claude-connector タスク 4.5）
 *
 * - 欄は見積作成の画面の API（`similarPriceQuerySchema`）と同じ 7 つで、上限を超えたときの文も画面の API と同じ（8.4）
 * - 前後の空白を除いてから上限を確かめる（画面の API と同じ順）
 * - 名称は必須。空白だけの名称も画面の API と同じ文で拒む（8.1）
 * - 知らない欄は欄の名前を示して拒み、オブジェクトでない入力は日本語の文で拒む
 *
 * Requirements (claude-connector): 8.1, 8.4
 */

import { describe, it, expect } from 'vitest';
import { searchSimilarPricesInputSchema } from '../../../connector/tools/similar-price-tools.schemas.js';
import {
  SIMILAR_PRICE_QUERY_LIMITS,
  UNIT_PRICE_LEDGER_VALIDATION_MESSAGES,
  similarPriceQuerySchema,
} from '../../../schemas/unit-price-ledger.schema.js';

function messagesOf(result: { success: boolean; error?: { issues: Array<{ message: string }> } }) {
  expect(result.success).toBe(false);
  return (result.error?.issues ?? []).map((issue) => issue.message);
}

describe('search_similar_prices の入力のスキーマ', () => {
  it('欄は画面の API と同じ 7 つである（8.4）', () => {
    expect(Object.keys(searchSimilarPricesInputSchema.shape).sort()).toEqual(
      Object.keys(similarPriceQuerySchema.shape).sort()
    );
  });

  it('名称と任意の条件を受け、前後の空白を除く', () => {
    expect(
      searchSimilarPricesInputSchema.parse({
        name: '  天井下地  ',
        specification: ' LGS ',
        unit: ' m2 ',
        constructionKind: 'RENOVATION',
      })
    ).toEqual({
      name: '天井下地',
      specification: 'LGS',
      unit: 'm2',
      constructionKind: 'RENOVATION',
    });
  });

  it('名称が無い・空白だけのときは画面の API と同じ文で拒む（8.1）', () => {
    for (const input of [{}, { name: '   ' }]) {
      const connectorMessages = messagesOf(searchSimilarPricesInputSchema.safeParse(input));
      expect(connectorMessages).toEqual([
        UNIT_PRICE_LEDGER_VALIDATION_MESSAGES.SIMILAR_NAME_REQUIRED,
      ]);
      expect(messagesOf(similarPriceQuerySchema.safeParse(input))).toEqual(connectorMessages);
    }
  });

  it.each([
    ['name', SIMILAR_PRICE_QUERY_LIMITS.name],
    ['specification', SIMILAR_PRICE_QUERY_LIMITS.specification],
    ['unit', SIMILAR_PRICE_QUERY_LIMITS.unit],
    ['classificationKey', SIMILAR_PRICE_QUERY_LIMITS.classificationKey],
    ['workType', SIMILAR_PRICE_QUERY_LIMITS.workType],
    ['siteLocation', SIMILAR_PRICE_QUERY_LIMITS.siteLocation],
  ] as const)('%s は上限（%i 文字）を超えると画面の API と同じ文で拒む（8.4）', (field, max) => {
    const atLimit = { name: '天井', [field]: 'あ'.repeat(max) };
    expect(searchSimilarPricesInputSchema.safeParse(atLimit).success).toBe(true);

    const over = { name: '天井', [field]: 'あ'.repeat(max + 1) };
    const connectorMessages = messagesOf(searchSimilarPricesInputSchema.safeParse(over));
    expect(connectorMessages).toHaveLength(1);
    expect(messagesOf(similarPriceQuerySchema.safeParse(over))).toEqual(connectorMessages);
  });

  it('上限は前後の空白を除いてから確かめる', () => {
    const padded = `  ${'あ'.repeat(SIMILAR_PRICE_QUERY_LIMITS.specification)}  `;
    expect(
      searchSimilarPricesInputSchema.safeParse({ name: '天井', specification: padded }).success
    ).toBe(true);
  });

  it('改修／新営の区分の知らない値を画面の API と同じ文で拒む', () => {
    const input = { name: '天井', constructionKind: 'REPAIR' };
    const connectorMessages = messagesOf(searchSimilarPricesInputSchema.safeParse(input));
    expect(messagesOf(similarPriceQuerySchema.safeParse(input))).toEqual(connectorMessages);
  });

  it('知らない欄は欄の名前を示して拒み、オブジェクトでない入力は日本語の文で拒む', () => {
    expect(
      messagesOf(searchSimilarPricesInputSchema.safeParse({ name: '天井', limit: 5 }))
    ).toEqual(['知らない欄があります（limit）。この操作が受ける欄だけを渡してください']);
    expect(messagesOf(searchSimilarPricesInputSchema.safeParse(['天井']))).toEqual([
      '入力はオブジェクトで渡してください',
    ]);
  });
});
