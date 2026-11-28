/**
 * @fileoverview 似た過去単価の検索の操作（claude-connector タスク 4.5）
 *
 * - search_similar_prices：見積の編集の権限（`estimate:update`）を確かめた後に、見積作成の画面の API と同じ
 *   `SimilarPriceService.search(query, userId)` を呼ぶ。候補・並び順・按分の内訳（`allocation.unrounded` を含む）・
 *   閲覧範囲の外の案件の伏せ方は、同じサービスが決める（8.1, 8.2, 8.3）
 * - 入力は connector の JSON 向けのスキーマで受け、前後の空白を除いて空になった任意の条件は指定なしにする
 *   （画面の API の `similarPriceQuerySchema` と同じ問い合わせにする）。誤りは検索の前に欄つきで拒む（8.4）
 * - 候補は最大 20 件（`SIMILAR_PRICE_LIMIT`）で、続きを持たない。1 件ずつ測って予算まで詰め、
 *   入らなかった候補は返さずに `omittedCount` で数を示す。2,000 字を超える文字の欄は切り、`truncatedFields` で示す
 * - 出力の記録は案件なしの種別で、実際に返した候補の明細行の ID と件数で返す（3.1）
 * - 操作の表（TOOL_DEFINITIONS）への登録はタスク 7 が行う
 *
 * Requirements (claude-connector): 8.1, 8.2, 8.3, 8.4
 * Design: SimilarPriceTools（Connector / Tools）、ResultBudget（詰め方）
 */

import type { SimilarPriceQuery } from '../../schemas/unit-price-ledger.schema.js';
import {
  SIMILAR_PRICE_LIMIT,
  type SimilarPriceCandidate,
  type SimilarPriceService,
} from '../../services/unit-price-ledger/similar-price.service.js';
import { CONNECTOR_TOOL_PERMISSIONS, type ConnectorGuard } from '../connector-guard.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  ToolAnnotations,
  ToolDefinition,
  ToolOutcome,
} from '../connector.types.js';
import { createResultBudget, truncateLongTextFields } from '../result-budget.js';
import { defineTool } from '../run-tool.js';
import {
  searchSimilarPricesInputSchema,
  type SearchSimilarPricesInput,
} from './similar-price-tools.schemas.js';

export const SEARCH_SIMILAR_PRICES_TOOL_NAME = 'search_similar_prices';

const READ_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export interface SimilarPriceToolDeps {
  readonly guard: ConnectorGuard;
  readonly similarPriceService: Pick<SimilarPriceService, 'search'>;
}

/** 返す候補（サービスの候補のまま。2,000 字で切った欄があるときだけ `truncatedFields`） */
export type SimilarPriceResultCandidate = SimilarPriceCandidate & {
  readonly truncatedFields?: readonly string[];
};

export interface SearchSimilarPricesResult {
  /** 見積作成の画面と同じ並び順の候補（予算に入った先頭の部分） */
  readonly candidates: readonly SimilarPriceResultCandidate[];
  /** 予算に入らず返さなかった候補の数 */
  readonly omittedCount: number;
}

export interface SimilarPriceToolDefinitions {
  readonly searchSimilarPrices: ToolDefinition<SearchSimilarPricesInput, SearchSimilarPricesResult>;
}

/** 文字の欄を 2,000 字で切り、切った欄の名前があるときだけ `truncatedFields` を足す */
function withTruncation(item: SimilarPriceCandidate): SimilarPriceResultCandidate {
  const { item: cut, truncatedFields } = truncateLongTextFields(item);
  return truncatedFields.length > 0 ? { ...cut, truncatedFields } : cut;
}

/** 空の文字は指定なし（画面の API の `similarPriceQuerySchema` と同じ）。値のある欄だけを返す */
function present<K extends string>(name: K, value: string | undefined): Partial<Record<K, string>> {
  return value === undefined || value === '' ? {} : ({ [name]: value } as Record<K, string>);
}

/** 検査の済んだ入力（前後の空白は除いてある）を、画面の API と同じ問い合わせにする */
function toSimilarPriceQuery(input: SearchSimilarPricesInput): SimilarPriceQuery {
  return {
    name: input.name,
    ...present('specification', input.specification),
    ...present('unit', input.unit),
    ...present('classificationKey', input.classificationKey),
    ...present('workType', input.workType),
    ...(input.constructionKind === undefined ? {} : { constructionKind: input.constructionKind }),
    ...present('siteLocation', input.siteLocation),
  };
}

/** 似た過去単価の検索の操作の定義を作る（execute を直に呼ぶ試験と、表への登録の両方に使う） */
export function createSimilarPriceToolDefinitions(
  deps: SimilarPriceToolDeps
): SimilarPriceToolDefinitions {
  const searchSimilarPrices: ToolDefinition<SearchSimilarPricesInput, SearchSimilarPricesResult> = {
    name: SEARCH_SIMILAR_PRICES_TOOL_NAME,
    title: '似た過去単価の検索',
    description:
      `見積の明細の名称と任意の条件（規格・単位・分類キー・工種・改修か新営か・場所）から、過去の業者の見積の似た明細行を、見積作成の画面と同じ候補と並び順（分類キーの一致 → 条件の一致の数 → 近さ → 見積日の新しい順）で最大 ${SIMILAR_PRICE_LIMIT} 件返す。` +
      '候補ごとに業者名・見積日・名称・規格・単位・数量・区分・分類キーの一致・採否・読取の確認・参考の印と、按分の内訳（allocation：単価・諸経費の按分・値引きの按分・反映する単価。unrounded に丸める前の値）を返す。単価を決められない行は内訳の金額が null。' +
      '閲覧できない案件の候補は、案件名を「他案件」とし、案件・受領見積書の ID・原本の場所・参考の理由を伏せる。' +
      '結果の上限に入らなかった候補は返さず、omittedCount に数を示す（続きは無いので、条件を絞って問い合わせ直す）。2,000 字を超える文字の欄は切り、truncatedFields で示す（範囲：読み取り）',
    scope: 'read',
    inputSchema: searchSimilarPricesInputSchema,
    annotations: READ_ANNOTATIONS,

    async execute(
      input: SearchSimilarPricesInput,
      ctx: ConnectorCallContext
    ): Promise<ToolOutcome<SearchSimilarPricesResult>> {
      const permission = await deps.guard.requirePermission(
        ctx,
        CONNECTOR_TOOL_PERMISSIONS.search_similar_prices
      );
      if (!permission.allowed) {
        return { ok: false, error: permission.error };
      }

      const found = await deps.similarPriceService.search(
        toSimilarPriceQuery(input),
        ctx.principal.userId
      );
      const entries = found.map(withTruncation);

      // 候補の外の文字（入らなかった数は最も長くなる値で見積もる）
      const fixedChars = JSON.stringify({
        candidates: [],
        omittedCount: SIMILAR_PRICE_LIMIT,
      }).length;
      const budget = createResultBudget({
        tool: SEARCH_SIMILAR_PRICES_TOOL_NAME,
        target: {},
        paging: 'packed',
      });
      // 配列の区切りの ',' の分を 1 字足す
      const packed = budget.pack(
        entries,
        0,
        (entry) => JSON.stringify(entry).length + 1,
        fixedChars
      );
      const lineItemIds = packed.taken.map((entry) => entry.lineItemId);

      return {
        ok: true,
        data: {
          candidates: packed.taken,
          omittedCount: entries.length - packed.taken.length,
        },
        export: {
          kind: 'connector_similar_prices',
          projectId: null,
          targetIds: lineItemIds,
          itemCount: lineItemIds.length,
        },
      };
    },
  };

  return { searchSimilarPrices };
}

/** 操作の表（タスク 7）に収める形にした似た単価の操作 */
export function createSimilarPriceTools(deps: SimilarPriceToolDeps): readonly RegisteredTool[] {
  const definitions = createSimilarPriceToolDefinitions(deps);
  return [defineTool(definitions.searchSimilarPrices)];
}
