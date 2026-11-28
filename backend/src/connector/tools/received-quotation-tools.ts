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
 * - register_received_quotation（タスク 6.2・6.3）：受領見積書を登録し、アップロード先があればその原本を添える
 *   - 文脈は、見積依頼があれば見積依頼（ConnectorGuard が見積依頼の案件と指定の案件を照合する）、無ければ案件（10.1）
 *   - 読取の確認は、`readingConfirmation` があれば確認済み・経路 ArchiBench・確認の日時は送られた値・確認者は接続した
 *     利用者、無ければ未確認にする（10.4, 10.5）。日時の欠けと受け付けた時刻より後の日時はサービスが拒む（10.6）
 *   - どちらの登録も ArchiBench の入口（`origin.kind: 'archibench'`）で外部アプリを渡し、作成の監査ログに残す（3.2）
 *   - 6.1 のスキーマは変換を持たないので、画面の検査の変換を借りる（明細行は `lineItemSchema`、台帳の欄は
 *     `receivedQuotationLedgerFieldsSchema`）。入力は 6.1 のスキーマで画面と同じ規則で検査済みのため、変換は失敗しない
 *     - 数量表の行のキーは '' を null にするほかは受け取った文字のまま渡す（trim・正規化をしない。10.9）
 *     - 金額は数量×単価と合わなくても、端数調整は正・負・0 のどれでも、送られた値のまま渡す（10.10, 10.11）
 *   - サービスの誤りは、二重登録を既存の ID つきの DUPLICATE_ORIGINAL に（10.7）、見積依頼と案件の不在を NOT_FOUND に、
 *     検査の誤りを VALIDATION_FAILED に替える。それ以外は投げ直し、共通の手順が INTERNAL にする
 *   - 成功で識別子・原本の指紋・読取の確認と経路・同じ指紋の件数を返す（10.8）。書き込みなので出力の記録は無い
 *   - 原本の添付（タスク 6.3。10.2, 10.3）：入力の変換の後に、`uploadSlotId` があれば `UploadSlotService.claim` で
 *     持ち主・指定の案件・用途 `received_quotation_original`・上げ済みの条件でアップロード先を使用中にして原本を取り出し、
 *     作成の `file` に添える。条件に合わなければ（別の案件・別の用途・まだ上げていない・使用済みなど）作成を呼ばずに
 *     claim の UPLOAD_SLOT_UNAVAILABLE を返す
 *     - 作成が失敗したら `release` で上げ済みに戻し（同じアップロード先で入力を直してやり直せる）、成功したら `consume` で
 *       使用済みにする（`consume` は claim が成功したときだけ呼ぶ）
 *     - `release` が投げても、元の結果（替えた誤り）か元の例外を返す。`consume` が投げても、保存した登録の成功を返す。
 *       どちらも失敗を記録する（使用中のまま残った行は 1 回限りのまま、後始末の定期処理が消す）
 * - 操作の表（TOOL_DEFINITIONS）への登録はタスク 7 が行う
 *
 * Requirements (claude-connector): 3.2, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 11.1, 11.2, 11.3,
 *   11.4
 * Design: ReceivedQuotationTools（Connector / Tools）、UploadSlotService、ResultBudget（ページ送りと詰め方）、
 *   ExportAudit、ToolErrors
 */

import { ZodError } from 'zod';
import { EstimateRequestNotFoundError } from '../../errors/estimateRequestError.js';
import { ProjectNotFoundError } from '../../errors/projectError.js';
import { DuplicateOriginalError } from '../../errors/receivedQuotationError.js';
import {
  lineItemsArraySchema,
  receivedQuotationLedgerFieldsSchema,
} from '../../schemas/received-quotation.schema.js';
import type {
  CreateReceivedQuotationInput,
  FileInfo,
  LineItemInfo,
  LineItemInput,
  QuotationContext,
  ReceivedQuotationInfo,
  ReceivedQuotationService,
  SaveResult,
} from '../../services/received-quotation.service.js';
import logger from '../../utils/logger.js';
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
import { createToolError, fromServiceError } from '../tool-errors.js';
import type { UploadPurpose, UploadSlotService } from '../upload/upload-slot.service.js';
import {
  getReceivedQuotationInputSchema,
  listReceivedQuotationsInputSchema,
  registerReceivedQuotationInputSchema,
  type GetReceivedQuotationInput,
  type ListReceivedQuotationsInput,
  type RegisterReceivedQuotationInput,
} from './received-quotation-tools.schemas.js';

export const LIST_RECEIVED_QUOTATIONS_TOOL_NAME = 'list_received_quotations';
export const GET_RECEIVED_QUOTATION_TOOL_NAME = 'get_received_quotation';
export const REGISTER_RECEIVED_QUOTATION_TOOL_NAME = 'register_received_quotation';

const READ_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** 登録は呼ぶたびに受領見積書を 1 件足す（同じ入力の繰り返しで結果が変わる） */
const WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

/** 受領見積書の原本のアップロード先の用途（create_upload_slot の発行の用途と同じ値） */
export const RECEIVED_QUOTATION_UPLOAD_PURPOSE: UploadPurpose = 'received_quotation_original';

export interface ReceivedQuotationToolDeps {
  readonly guard: ConnectorGuard;
  readonly receivedQuotationService: Pick<
    ReceivedQuotationService,
    'findByProjectId' | 'findById' | 'countSharedOriginals' | 'create'
  >;
  /** 登録に原本を添えるときのアップロード先の使用（取り出し・戻し・使用済み） */
  readonly uploadSlotService: Pick<UploadSlotService, 'claim' | 'release' | 'consume'>;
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

/** 登録の結果（10.8） */
export interface RegisterReceivedQuotationResult {
  readonly receivedQuotationId: string;
  /** 原本の指紋（sha256 の 16 進の小文字）。原本の無い登録は null */
  readonly fileSha256: string | null;
  readonly readingStatus: ReceivedQuotationInfo['readingStatus'];
  /** 確認の経路（確認済みは ARCHIBENCH、未確認は null） */
  readonly readingConfirmationRoute: ReceivedQuotationInfo['readingConfirmationRoute'];
  /** 同じ案件で同じ原本の指紋を持つ、自分以外の受領見積書の数 */
  readonly sharedOriginalCount: number;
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
  readonly registerReceivedQuotation: ToolDefinition<
    RegisterReceivedQuotationInput,
    RegisterReceivedQuotationResult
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

/** 6.1 の検査で画面と同じ規則を通った値を、画面の変換に通す。通らなければ欄の場所を入力に合わせた ZodError を投げる */
function parseWithScreenRules<T>(
  result: { success: true; data: T } | { success: false; error: ZodError },
  pathPrefix: readonly PropertyKey[]
): T {
  if (result.success) {
    return result.data;
  }
  throw new ZodError(
    result.error.issues.map((issue) => ({ ...issue, path: [...pathPrefix, ...issue.path] }))
  );
}

/**
 * 登録の入力を、サービスの作成の入力にする（6.1 の一覧の変換）
 *
 * - 明細行：画面の `lineItemSchema` の変換（condition・classificationKey・quantityRowKey の '' を null、空白だけの
 *   参考の理由を null、揃わない換算を null、揃った換算を組にする）。それ以外の文字は変えない
 * - 台帳の欄：画面の台帳の欄の変換（quoteNumber・overallConditions・siteLocation・useType・workConditions の '' を null）
 * - 省いた NET 金額は null、見積日は Date にする
 * - 読取の確認は、確認済みの日時があれば CONFIRMED と送られた日時、無ければ UNCONFIRMED。入口は ArchiBench で外部アプリを持つ
 */
function toCreateInput(
  input: RegisterReceivedQuotationInput,
  externalClientId: string
): CreateReceivedQuotationInput {
  const lineItems: LineItemInput[] | undefined =
    input.lineItems === undefined
      ? undefined
      : parseWithScreenRules(lineItemsArraySchema.safeParse(input.lineItems), ['lineItems']);
  const ledger = parseWithScreenRules(
    receivedQuotationLedgerFieldsSchema.safeParse({
      vendorName: input.vendorName,
      tradingPartnerId: input.tradingPartnerId,
      quoteNumber: input.quoteNumber,
      overallConditions: input.overallConditions,
      siteLocation: input.siteLocation,
      constructionKind: input.constructionKind,
      useType: input.useType,
      constructionPrice: input.constructionPrice,
      workConditions: input.workConditions,
      distanceKm: input.distanceKm,
      adoption: input.adoption,
      confirmedAmount: input.confirmedAmount,
      quoteDiscriminator: input.quoteDiscriminator,
    }),
    []
  );
  const confirmedAt = input.readingConfirmation?.confirmedAt;

  return {
    ...ledger,
    name: input.name,
    submittedAt: new Date(input.submittedAt),
    netAmount: input.netAmount ?? null,
    ...(lineItems !== undefined ? { lineItems } : {}),
    // 読取の確認の状態は入力に持たず、確認の日時の有無で決める（二重の指定を作らない）
    readingStatus: confirmedAt !== undefined ? 'CONFIRMED' : 'UNCONFIRMED',
    origin: {
      kind: 'archibench',
      // 欠けた・解けない日時はサービスが拒む（10.6）
      readingConfirmedAt: confirmedAt !== undefined ? new Date(confirmedAt) : null,
      externalClientId,
    },
  };
}

/** 登録のサービスの誤りのうち、Claude に理由を返せるものを替える。それ以外は null（投げ直して INTERNAL にする） */
function fromRegisterError(error: unknown): ToolOutcome<never> | null {
  if (error instanceof DuplicateOriginalError) {
    return {
      ok: false,
      error: createToolError('DUPLICATE_ORIGINAL', { existingId: error.existing.id }),
    };
  }
  // 判定の後に見積依頼・案件が論理削除された（論理削除された見積依頼は ConnectorGuard が拒まない）
  if (error instanceof EstimateRequestNotFoundError || error instanceof ProjectNotFoundError) {
    return { ok: false, error: createToolError('NOT_FOUND') };
  }
  const validation = fromServiceError(error);
  return validation !== null ? { ok: false, error: validation } : null;
}

/** 登録のサービスの誤りを替えて返す。替えられない誤りは投げ直す（共通の手順が INTERNAL にする） */
function convertRegisterErrorOrThrow(error: unknown): ToolOutcome<never> {
  const converted = fromRegisterError(error);
  if (converted !== null) {
    return converted;
  }
  throw error;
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

  /**
   * 登録の失敗の後に、使用中のアップロード先を上げ済みに戻す。戻しが投げても登録の失敗の結果を変えない
   * （記録して続ける。使用中のまま残った行は後始末の定期処理が消す）
   */
  async function releaseKeepingOriginalOutcome(slotId: string): Promise<void> {
    try {
      await deps.uploadSlotService.release(slotId);
    } catch (err) {
      logger.error(
        { err, slotId },
        'Failed to release connector upload slot after registration failure'
      );
    }
  }

  /**
   * 登録の成功の後に、アップロード先を使用済みにする。投げても保存した登録の成功を返す
   * （使用中のまま残った行は 1 回限りのまま、後始末の定期処理が消す）
   */
  async function consumeKeepingSavedResult(slotId: string): Promise<void> {
    try {
      await deps.uploadSlotService.consume(slotId);
    } catch (err) {
      logger.error({ err, slotId }, 'Failed to consume connector upload slot after registration');
    }
  }

  const registerReceivedQuotation: ToolDefinition<
    RegisterReceivedQuotationInput,
    RegisterReceivedQuotationResult
  > = {
    name: REGISTER_RECEIVED_QUOTATION_TOOL_NAME,
    title: '受領見積書の登録',
    description:
      '業者の見積を受領見積書として案件（estimateRequestId を渡せばその見積依頼の配下）に登録する。欄と検査は画面の登録と同じ。原本を添えるときは、create_upload_slot で発行したアップロード先にファイルを上げ、その slotId を uploadSlotId に渡す（同じ案件で発行し、上げ済みでまだ登録に使っていないものだけ。使えなければ UPLOAD_SLOT_UNAVAILABLE で何も保存しない。登録が失敗したときは同じ uploadSlotId で入力を直してやり直せる）。明細行の金額・数量表の行のキー（quantityRowKey）は送った値のまま保存する。利用者が読み取りの結果を確かめたときだけ readingConfirmation.confirmedAt に確かめた日時を渡し、確認済み（経路 ArchiBench）にする。省くと未確認。同じ案件に同じ原本・同じ見積の区別があれば DUPLICATE_ORIGINAL と existingId を返す。結果は receivedQuotationId・fileSha256・readingStatus・readingConfirmationRoute・sharedOriginalCount（範囲：書き込み）',
    scope: 'write',
    inputSchema: registerReceivedQuotationInputSchema,
    annotations: WRITE_ANNOTATIONS,

    async execute(
      input: RegisterReceivedQuotationInput,
      ctx: ConnectorCallContext
    ): Promise<ToolOutcome<RegisterReceivedQuotationResult>> {
      const permission = CONNECTOR_TOOL_PERMISSIONS.register_received_quotation;
      // 見積依頼があれば、見積依頼の案件が指定の案件と一致することも判定する（2.5）
      const decision = await deps.guard.authorize(
        ctx,
        permission,
        input.estimateRequestId !== undefined
          ? {
              kind: 'estimateRequest',
              projectId: input.projectId,
              estimateRequestId: input.estimateRequestId,
            }
          : { kind: 'project', projectId: input.projectId }
      );
      if (!decision.allowed) {
        return { ok: false, error: decision.error };
      }

      const context: QuotationContext =
        input.estimateRequestId !== undefined
          ? { kind: 'estimateRequest', estimateRequestId: input.estimateRequestId }
          : { kind: 'project', projectId: input.projectId };

      // 変換の誤りはアップロード先を使用中にする前に返す（戻しを要らなくする）
      let createInput: CreateReceivedQuotationInput;
      try {
        createInput = toCreateInput(input, ctx.principal.clientId);
      } catch (error) {
        return convertRegisterErrorOrThrow(error);
      }

      // 原本：持ち主・指定の案件・用途・上げ済みの条件で 1 回に限って取り出す（10.2, 10.3）
      const slotId = input.uploadSlotId;
      let file: FileInfo | undefined;
      if (slotId !== undefined) {
        const claimed = await deps.uploadSlotService.claim(ctx, {
          slotId,
          projectId: input.projectId,
          purpose: RECEIVED_QUOTATION_UPLOAD_PURPOSE,
        });
        if (!claimed.ok) {
          return { ok: false, error: claimed.error };
        }
        file = claimed.value;
      }

      let saved: SaveResult;
      try {
        // 確認者と監査ログの実行者は接続した利用者（10.4, 3.2）
        saved = await deps.receivedQuotationService.create(
          context,
          file !== undefined ? { ...createInput, file } : createInput,
          ctx.principal.userId
        );
      } catch (error) {
        if (slotId !== undefined) {
          await releaseKeepingOriginalOutcome(slotId);
        }
        return convertRegisterErrorOrThrow(error);
      }

      if (slotId !== undefined) {
        await consumeKeepingSavedResult(slotId);
      }

      const { quotation, sharedOriginalCount } = saved;
      return {
        ok: true,
        data: {
          receivedQuotationId: quotation.id,
          fileSha256: quotation.fileSha256,
          readingStatus: quotation.readingStatus,
          readingConfirmationRoute: quotation.readingConfirmationRoute,
          sharedOriginalCount,
        },
        // 書き込みの操作は出力の記録を持たない（作成の監査ログはサービスが残す）
        export: null,
      };
    },
  };

  return { listReceivedQuotations, getReceivedQuotation, registerReceivedQuotation };
}

/**
 * 操作の表（タスク 7）に収める形にした受領見積書の操作。
 * 並びは list_received_quotations, get_received_quotation（読み取り）, register_received_quotation（書き込み）
 */
export function createReceivedQuotationTools(
  deps: ReceivedQuotationToolDeps
): readonly RegisteredTool[] {
  const definitions = createReceivedQuotationToolDefinitions(deps);
  return [
    defineTool(definitions.listReceivedQuotations),
    defineTool(definitions.getReceivedQuotation),
    defineTool(definitions.registerReceivedQuotation),
  ];
}
