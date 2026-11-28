/**
 * @fileoverview 受領見積書の一覧と詳細の操作（claude-connector タスク 4.6）
 *
 * - list_received_quotations：案件の権限と閲覧範囲を判定した後に、見積依頼の無いものも含める
 *   `ReceivedQuotationService.findByProjectId(projectId, { include: 'all' })` を呼び、受領見積書ごとの
 *   識別子・業者名・見積日・見積の区別・合計・原本の指紋・読取の確認と経路を 1 回 50 件返す（11.1）。
 *   サービスは全件を登録日時の順で返すので、操作の側で見積日の新しい順・同点は ID の昇順に並べ替えてから
 *   メモリ上で切り出す（design の ResultBudget の並びのキー）。続きは `encodeCursor(offset + 50)`
 *   （`paging: 'list'`）で、手掛かりの鍵は案件の ID。明細行は一覧に入れない（欄の大きさを限る）
 * - get_received_quotation：受領見積書の親（受領見積書の案件、無ければ見積依頼の案件）を ConnectorGuard で
 *   指定の案件と照合した後に（受領見積書の論理削除と、論理削除された見積依頼の配下は不在。11.3）、
 *   `findById` と `countSharedOriginals` を呼び、一覧の欄・同じ指紋の件数・明細行を返す（11.2）。
 *   同じ指紋の件数は判定した案件の中だけを数える（案件が閲覧範囲の単位のため、範囲の中のものに限られる。11.4）
 *   - 明細行は並び順・同点は ID の昇順に並べ、1 行ずつ測って 145,000 字に入る所まで詰める。
 *     続きは `encodeCursor(次の位置)`（`paging: 'packed'`）で、手掛かりの鍵は案件と受領見積書の ID
 *   - 2 回目（cursor あり）からは、受領見積書の ID と明細行だけを返す（一覧の欄と同じ指紋の件数は数えない）
 *   - 明細行の文字の欄は 2,000 字で切り、`truncatedFields` で示す
 * - 判定の後に受領見積書が論理削除され `findById` が null を返したときは NOT_FOUND にする
 *   （替えないと INTERNAL になる）
 * - 出力の記録は、実際に返した ID と件数で返す（3.1）
 *   - 一覧：返した受領見積書の ID と件数
 *   - 詳細：受領見積書の ID とその回に返した明細行の ID、件数は返した明細行の行数
 * - 操作の表（TOOL_DEFINITIONS）への登録はタスク 7 が行う
 *
 * Requirements: 11.1, 11.2, 11.3, 11.4
 * Design: ReceivedQuotationTools（Connector / Tools）、ResultBudget（ページ送りと詰め方）、ExportAudit
 */

import type {
  LineItemInfo,
  ReceivedQuotationInfo,
  ReceivedQuotationService,
} from '../../services/received-quotation.service.js';
import { CONNECTOR_TOOL_PERMISSIONS, type ConnectorGuard } from '../connector-guard.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  ToolAnnotations,
  ToolDefinition,
  ToolOutcome,
} from '../connector.types.js';
import {
  createResultBudget,
  RESULT_LIST_PAGE_SIZE,
  truncateLongTextFields,
} from '../result-budget.js';
import { defineTool } from '../run-tool.js';
import { createToolError } from '../tool-errors.js';
import {
  getReceivedQuotationInputSchema,
  listReceivedQuotationsInputSchema,
  type GetReceivedQuotationInput,
  type ListReceivedQuotationsInput,
} from './received-quotation-tools.schemas.js';

export const LIST_RECEIVED_QUOTATIONS_TOOL_NAME = 'list_received_quotations';
export const GET_RECEIVED_QUOTATION_TOOL_NAME = 'get_received_quotation';

const READ_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export interface ReceivedQuotationToolDeps {
  readonly guard: ConnectorGuard;
  readonly receivedQuotationService: Pick<
    ReceivedQuotationService,
    'findByProjectId' | 'findById' | 'countSharedOriginals'
  >;
}

/** 一覧の 1 件（詳細の 1 回目の受領見積書の欄も同じ形） */
export interface ReceivedQuotationListItem {
  readonly id: string;
  readonly name: string;
  /** 見積依頼の ID。見積依頼の無い受領見積書は null */
  readonly estimateRequestId: string | null;
  readonly vendorName: string;
  /** 見積日（YYYY-MM-DD） */
  readonly submittedAt: string;
  /** 見積の区別（区別の無いものは空の文字） */
  readonly quoteDiscriminator: string;
  /** 合計（区分が別途の行を除いた明細行の金額の合計）。明細行の無いものは null */
  readonly totalAmount: number | null;
  /** 原本の指紋（sha256 の 16 進の小文字）。原本の無いものは null */
  readonly fileSha256: string | null;
  readonly readingStatus: ReceivedQuotationInfo['readingStatus'];
  readonly readingConfirmedAt: string | null;
  readonly readingConfirmationRoute: ReceivedQuotationInfo['readingConfirmationRoute'];
}

export interface ListReceivedQuotationsResult {
  readonly receivedQuotations: readonly ReceivedQuotationListItem[];
  /** 案件の受領見積書（論理削除と、論理削除された見積依頼の配下を除く）の総数 */
  readonly total: number;
  /** 続きがあるときだけ */
  readonly nextCursor?: string;
  /** 取得の時刻。ページの間でデータが変わったときの重なりと抜けの目安 */
  readonly asOf: string;
}

/** 明細行 1 行（受領見積書の ID は外の欄で示すので入れない） */
export type ReceivedQuotationLineItemEntry = Omit<LineItemInfo, 'receivedQuotationId'> & {
  /** 2,000 字で切った欄の名前（切ったときだけ） */
  readonly truncatedFields?: readonly string[];
};

export interface GetReceivedQuotationResult {
  readonly receivedQuotationId: string;
  /** 一覧の欄（1 回目だけ） */
  readonly receivedQuotation?: ReceivedQuotationListItem;
  /** 同じ案件で同じ原本の指紋を持つ、自分以外の受領見積書の数（1 回目だけ） */
  readonly sharedOriginalCount?: number;
  /** この回に返す明細行（並び順） */
  readonly lineItems: readonly ReceivedQuotationLineItemEntry[];
  /** 明細行の総数 */
  readonly lineItemCount: number;
  /** 続きがあるときだけ */
  readonly nextCursor?: string;
  readonly asOf: string;
}

export interface ReceivedQuotationToolDefinitions {
  readonly listReceivedQuotations: ToolDefinition<
    ListReceivedQuotationsInput,
    ListReceivedQuotationsResult
  >;
  readonly getReceivedQuotation: ToolDefinition<
    GetReceivedQuotationInput,
    GetReceivedQuotationResult
  >;
}

/** ID の昇順の比べ方（照合の順に依らない、符号単位の比較） */
function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 見積日の新しい順、同点は ID の昇順 */
function compareQuotations(a: ReceivedQuotationInfo, b: ReceivedQuotationInfo): number {
  return b.submittedAt.getTime() - a.submittedAt.getTime() || compareIds(a.id, b.id);
}

/** 明細行の並び順、同点は ID の昇順 */
function compareLineItems(a: LineItemInfo, b: LineItemInfo): number {
  return a.sortOrder - b.sortOrder || compareIds(a.id, b.id);
}

/** @db.Date の見積日を YYYY-MM-DD にする */
function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toListItem(quotation: ReceivedQuotationInfo): ReceivedQuotationListItem {
  return {
    id: quotation.id,
    name: quotation.name,
    estimateRequestId: quotation.estimateRequestId,
    vendorName: quotation.vendorName,
    submittedAt: toDateString(quotation.submittedAt),
    quoteDiscriminator: quotation.quoteDiscriminator,
    totalAmount: quotation.totalAmount,
    fileSha256: quotation.fileSha256,
    readingStatus: quotation.readingStatus,
    readingConfirmedAt: quotation.readingConfirmedAt?.toISOString() ?? null,
    readingConfirmationRoute: quotation.readingConfirmationRoute,
  };
}

/** 明細行の文字の欄を 2,000 字で切り、切った欄の名前があるときだけ `truncatedFields` を足す */
function toLineItemEntry(line: LineItemInfo): ReceivedQuotationLineItemEntry {
  const { receivedQuotationId: _omitted, ...entry } = line;
  const { item: cut, truncatedFields } = truncateLongTextFields(entry);
  return truncatedFields.length > 0 ? { ...cut, truncatedFields } : cut;
}

/** 受領見積書の一覧と詳細の操作の定義を作る（execute を直に呼ぶ試験と、表への登録の両方に使う） */
export function createReceivedQuotationToolDefinitions(
  deps: ReceivedQuotationToolDeps
): ReceivedQuotationToolDefinitions {
  const listReceivedQuotations: ToolDefinition<
    ListReceivedQuotationsInput,
    ListReceivedQuotationsResult
  > = {
    name: LIST_RECEIVED_QUOTATIONS_TOOL_NAME,
    title: '受領見積書の一覧',
    description:
      '案件の受領見積書（見積依頼の無いものを含む）を、見積日の新しい順に 1 回 50 件返す（ID・名前・見積依頼の ID・業者名・見積日・見積の区別・合計・原本の指紋 fileSha256・読取の確認の状態と日時と経路）。続きは nextCursor を cursor に渡して取る。明細行と同じ指紋の件数は get_received_quotation で読む（範囲：読み取り）',
    scope: 'read',
    inputSchema: listReceivedQuotationsInputSchema,
    annotations: READ_ANNOTATIONS,

    async execute(
      input: ListReceivedQuotationsInput,
      ctx: ConnectorCallContext
    ): Promise<ToolOutcome<ListReceivedQuotationsResult>> {
      const decision = await deps.guard.authorize(
        ctx,
        CONNECTOR_TOOL_PERMISSIONS.list_received_quotations,
        { kind: 'project', projectId: input.projectId }
      );
      if (!decision.allowed) {
        return { ok: false, error: decision.error };
      }

      const budget = createResultBudget({
        tool: LIST_RECEIVED_QUOTATIONS_TOOL_NAME,
        target: { projectId: input.projectId },
        paging: 'list',
      });
      const decoded = budget.decodeCursor(input.cursor);
      if (!decoded.ok) {
        return { ok: false, error: decoded.error };
      }
      const offset = decoded.value;

      // 全件を固定の並びに並べ替えてから切り出す（サービスの並びは登録日時の順のため）
      const all = await deps.receivedQuotationService.findByProjectId(input.projectId, {
        include: 'all',
      });
      const sorted = [...all].sort(compareQuotations);
      const receivedQuotations = sorted
        .slice(offset, offset + RESULT_LIST_PAGE_SIZE)
        .map(toListItem);
      const hasMore = offset + RESULT_LIST_PAGE_SIZE < sorted.length;
      const ids = receivedQuotations.map((quotation) => quotation.id);

      return {
        ok: true,
        data: {
          receivedQuotations,
          total: sorted.length,
          ...(hasMore ? { nextCursor: budget.encodeCursor(offset + RESULT_LIST_PAGE_SIZE) } : {}),
          asOf: ctx.now.toISOString(),
        },
        export: {
          kind: 'connector_received_quotation_list',
          projectId: input.projectId,
          targetIds: ids,
          itemCount: ids.length,
        },
      };
    },
  };

  const getReceivedQuotation: ToolDefinition<
    GetReceivedQuotationInput,
    GetReceivedQuotationResult
  > = {
    name: GET_RECEIVED_QUOTATION_TOOL_NAME,
    title: '受領見積書の詳細',
    description:
      '受領見積書の今の状態を返す。1 回目は一覧の欄・同じ案件で同じ原本の指紋を持つ他の受領見積書の数（sharedOriginalCount。二重の登録の目安）・明細行を返す。明細行は並び順に結果の上限に収まるだけ返し、続きは nextCursor を cursor に渡して取る（2 回目からは明細行だけ）（範囲：読み取り）',
    scope: 'read',
    inputSchema: getReceivedQuotationInputSchema,
    annotations: READ_ANNOTATIONS,

    async execute(
      input: GetReceivedQuotationInput,
      ctx: ConnectorCallContext
    ): Promise<ToolOutcome<GetReceivedQuotationResult>> {
      const decision = await deps.guard.authorize(
        ctx,
        CONNECTOR_TOOL_PERMISSIONS.get_received_quotation,
        {
          kind: 'receivedQuotation',
          projectId: input.projectId,
          receivedQuotationId: input.receivedQuotationId,
        }
      );
      if (!decision.allowed) {
        return { ok: false, error: decision.error };
      }

      const budget = createResultBudget({
        tool: GET_RECEIVED_QUOTATION_TOOL_NAME,
        target: { projectId: input.projectId, receivedQuotationId: input.receivedQuotationId },
        paging: 'packed',
      });
      const decoded = budget.decodeCursor(input.cursor);
      if (!decoded.ok) {
        return { ok: false, error: decoded.error };
      }
      const offset = decoded.value;

      const quotation = await deps.receivedQuotationService.findById(input.receivedQuotationId);
      // 判定の後に論理削除された受領見積書も、不在として扱う（11.3）
      if (quotation === null) {
        return { ok: false, error: createToolError('NOT_FOUND') };
      }
      // 判定に通った子は、実際の案件（指定の案件と一致）を持つ
      const projectId = decision.projectId ?? input.projectId;

      // 1 回目だけ、一覧の欄と同じ指紋の件数を返す
      const header =
        offset === 0
          ? {
              receivedQuotation: toListItem(quotation),
              sharedOriginalCount: await deps.receivedQuotationService.countSharedOriginals({
                id: quotation.id,
                projectId,
                fileSha256: quotation.fileSha256,
              }),
            }
          : {};

      const lines = [...quotation.lineItems].sort(compareLineItems);
      const entries = lines.map(toLineItemEntry);

      // 明細行の外の文字（受領見積書の欄・続きの手掛かり・時刻）。手掛かりは最も長くなる位置で見積もる
      const fixedChars = JSON.stringify({
        receivedQuotationId: quotation.id,
        ...header,
        lineItems: [],
        lineItemCount: lines.length,
        nextCursor: budget.encodeCursor(lines.length),
        asOf: ctx.now.toISOString(),
      }).length;
      // 配列の区切りの ',' の分を 1 字足す
      const packed = budget.pack(
        entries,
        offset,
        (entry) => JSON.stringify(entry).length + 1,
        fixedChars
      );

      const lineIds = packed.taken.map((entry) => entry.id);

      return {
        ok: true,
        data: {
          receivedQuotationId: quotation.id,
          ...header,
          lineItems: packed.taken,
          lineItemCount: lines.length,
          ...(packed.nextOffset !== null
            ? { nextCursor: budget.encodeCursor(packed.nextOffset) }
            : {}),
          asOf: ctx.now.toISOString(),
        },
        export: {
          kind: 'connector_received_quotation_detail',
          projectId,
          targetIds: [quotation.id, ...lineIds],
          itemCount: lineIds.length,
        },
      };
    },
  };

  return { listReceivedQuotations, getReceivedQuotation };
}

/** 操作の表（タスク 7）に収める形にした受領見積書の読み取りの操作。並びは list_received_quotations, get_received_quotation */
export function createReceivedQuotationTools(
  deps: ReceivedQuotationToolDeps
): readonly RegisteredTool[] {
  const definitions = createReceivedQuotationToolDefinitions(deps);
  return [
    defineTool(definitions.listReceivedQuotations),
    defineTool(definitions.getReceivedQuotation),
  ];
}
