/**
 * @fileoverview 似た過去単価の検索の操作の入力のスキーマ（claude-connector タスク 4.5）
 *
 * - connector 専用の JSON 向けのスキーマ。欄は見積作成の画面の API（`similarPriceQuerySchema`）と同じ 7 つで、
 *   上限の値と誤りの文は画面の API と同じ定数（`SIMILAR_PRICE_QUERY_LIMITS` と各検証の文言）を使う（8.4）
 * - `z.preprocess` は使わない（操作の一覧の JSON Schema への変換を崩さないため）。
 *   前後の空白は `.trim()` で除いてから上限を確かめる（画面の API と同じ順）。空になった任意の欄は、
 *   操作の側で指定なしとして扱う（画面の API と同じ）
 * - 知らない欄は欄の名前を示す
 *
 * Requirements (claude-connector): 8.1, 8.4
 * Design: SimilarPriceTools, ToolErrors（入力の検査）
 */

import { z } from 'zod';
import {
  LINE_ITEM_VALIDATION_MESSAGES,
  RECEIVED_QUOTATION_CONSTRUCTION_KINDS,
  RECEIVED_QUOTATION_VALIDATION_MESSAGES,
} from '../../schemas/received-quotation.schema.js';
import {
  SIMILAR_PRICE_QUERY_LIMITS,
  UNIT_PRICE_LEDGER_VALIDATION_MESSAGES,
} from '../../schemas/unit-price-ledger.schema.js';

/**
 * 入力の全体（オブジェクト）の誤りの文。知らない欄は欄の名前を示す（zod の英語の既定の文を出さない）
 */
const inputObjectError: z.core.$ZodErrorMap = (issue) =>
  issue.code === 'unrecognized_keys'
    ? `知らない欄があります（${issue.keys.join(', ')}）。この操作が受ける欄だけを渡してください`
    : '入力はオブジェクトで渡してください';

/** 任意の条件の文字の欄。前後の空白を除いてから上限を確かめ、空なら指定なし */
function optionalConditionText(label: string, max: number, tooLong: string, description: string) {
  return z
    .string(`${label}は文字で指定してください`)
    .trim()
    .max(max, tooLong)
    .optional()
    .describe(description);
}

export const searchSimilarPricesInputSchema = z.strictObject(
  {
    name: z
      .string(UNIT_PRICE_LEDGER_VALIDATION_MESSAGES.SIMILAR_NAME_REQUIRED)
      .trim()
      .min(1, UNIT_PRICE_LEDGER_VALIDATION_MESSAGES.SIMILAR_NAME_REQUIRED)
      .max(
        SIMILAR_PRICE_QUERY_LIMITS.name,
        UNIT_PRICE_LEDGER_VALIDATION_MESSAGES.SIMILAR_NAME_TOO_LONG
      )
      .describe(
        `見積の明細の名称（必須。${SIMILAR_PRICE_QUERY_LIMITS.name} 文字以内）。名称を含む、または名称と規格が近い明細行を候補にする`
      ),
    specification: optionalConditionText(
      '規格',
      SIMILAR_PRICE_QUERY_LIMITS.specification,
      UNIT_PRICE_LEDGER_VALIDATION_MESSAGES.SIMILAR_SPECIFICATION_TOO_LONG,
      `規格（${SIMILAR_PRICE_QUERY_LIMITS.specification} 文字以内）。名称とつないで近さを測る`
    ),
    unit: optionalConditionText(
      '単位',
      SIMILAR_PRICE_QUERY_LIMITS.unit,
      UNIT_PRICE_LEDGER_VALIDATION_MESSAGES.SIMILAR_UNIT_TOO_LONG,
      `単位（${SIMILAR_PRICE_QUERY_LIMITS.unit} 文字以内）。指定すると単位（換算のある行は換算の単位）が一致する行だけ`
    ),
    classificationKey: optionalConditionText(
      '分類キー',
      SIMILAR_PRICE_QUERY_LIMITS.classificationKey,
      LINE_ITEM_VALIDATION_MESSAGES.CLASSIFICATION_KEY_TOO_LONG,
      `分類キー（${SIMILAR_PRICE_QUERY_LIMITS.classificationKey} 文字以内）。一致する行を先に並べる`
    ),
    workType: optionalConditionText(
      '工種',
      SIMILAR_PRICE_QUERY_LIMITS.workType,
      UNIT_PRICE_LEDGER_VALIDATION_MESSAGES.SIMILAR_WORK_TYPE_TOO_LONG,
      `工種（${SIMILAR_PRICE_QUERY_LIMITS.workType} 文字以内）。一致すると前に並べる`
    ),
    constructionKind: z
      .enum(
        RECEIVED_QUOTATION_CONSTRUCTION_KINDS,
        RECEIVED_QUOTATION_VALIDATION_MESSAGES.CONSTRUCTION_KIND_INVALID
      )
      .optional()
      .describe('改修か新営か（RENOVATION：改修、NEW_CONSTRUCTION：新営）。一致すると前に並べる'),
    siteLocation: optionalConditionText(
      '場所',
      SIMILAR_PRICE_QUERY_LIMITS.siteLocation,
      RECEIVED_QUOTATION_VALIDATION_MESSAGES.SITE_LOCATION_TOO_LONG,
      `場所（${SIMILAR_PRICE_QUERY_LIMITS.siteLocation} 文字以内）。見積の場所が含むと前に並べる`
    ),
  },
  { error: inputObjectError }
);

export type SearchSimilarPricesInput = z.infer<typeof searchSimilarPricesInputSchema>;
