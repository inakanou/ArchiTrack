/**
 * @fileoverview connector の共通の型（claude-connector タスク 1.6）
 *
 * Requirements (claude-connector): 3.4（閲覧範囲の外の記録に要求の識別と外部アプリを残す）、3.6（記録と結果に値を出さない）
 * Design: Connector / Core の共通の型
 *
 * - 操作（tools）は Express の `Request` を受けず、ここの {@link ConnectorCallContext} だけを受ける
 * - 依存の向きは types → schemas → guard・budget・annotation → tools → server。本ファイルは connector の他のファイルを import しない
 * - `defineTool`・`runTool`・`TOOL_DEFINITIONS` の実装はタスク 2.6。ここは型と、要求の情報の変換（純関数）だけを置く
 */

import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Logger } from 'pino';
import type { ZodType } from 'zod';
import type { ExternalAppPrincipal, ExternalAppScope } from '../oauth/oauth.types.js';
import type { ExportAuditService, ExportKind } from '../services/export-audit.service.js';
import type { ProjectScopeDenialContext } from '../services/project-scope-denial.service.js';
import type { RequestContext } from '../types/auth.types.js';
import type { Result } from '../types/result.js';

/** mountConnector が Express の要求から 1 回だけ作る。tools は Request を受けない */
export interface ConnectorRequestInfo {
  readonly requestId: string | null;
  readonly method: string;
  /** クエリは持たない */
  readonly path: '/mcp';
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
}

/** 操作に渡す呼び出しの文脈 */
export interface ConnectorCallContext {
  readonly principal: ExternalAppPrincipal;
  readonly request: ConnectorRequestInfo;
  readonly now: Date;
}

/** 閲覧範囲の外の記録で、欠けた送信元 IP・利用者の端末の情報に置く値（既存の判定部品と同じ） */
const UNKNOWN_REQUEST_VALUE = 'unknown';

/** 空の文字は欠けたものとして扱う（既存の `req.get('user-agent') || 'unknown'` と同じ扱い） */
function presentOrNull(value: string | null): string | null {
  return value === null || value === '' ? null : value;
}

/**
 * 出力の記録（`ExportAuditService.record`）へ渡す要求の文脈に替える。
 * 欠けた値は項目を置かない（出力の記録は、置かれた項目だけを metadata に入れる）
 */
export function toAuditRequestContext(info: ConnectorRequestInfo): RequestContext {
  const context: RequestContext = {};
  const ipAddress = presentOrNull(info.ipAddress);
  const userAgent = presentOrNull(info.userAgent);
  if (ipAddress !== null) {
    context.ipAddress = ipAddress;
  }
  if (userAgent !== null) {
    context.userAgent = userAgent;
  }
  return context;
}

/**
 * 閲覧範囲の外の記録（`recordProjectScopeDenied`）へ渡す要求の識別に替える。
 * 欠けた送信元 IP・利用者の端末の情報は `'unknown'` にする。外部アプリの識別子は ConnectorGuard が主体から足す
 */
export function toScopeDenialContext(info: ConnectorRequestInfo): ProjectScopeDenialContext {
  return {
    requestId: info.requestId,
    method: info.method,
    path: info.path,
    ipAddress: presentOrNull(info.ipAddress) ?? UNKNOWN_REQUEST_VALUE,
    userAgent: presentOrNull(info.userAgent) ?? UNKNOWN_REQUEST_VALUE,
  };
}

export type ConnectorErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'VALIDATION_FAILED'
  | 'DUPLICATE_ORIGINAL'
  | 'UPLOAD_SLOT_UNAVAILABLE'
  | 'RESULT_TOO_LARGE'
  | 'INTERNAL';

export interface ConnectorError {
  readonly code: ConnectorErrorCode;
  /** Claude が読む日本語の文。内部の詳細・トークン・URL を含めない（3.6） */
  readonly message: string;
  /** 同じ入力で再試行して結果が変わりうるか（INTERNAL だけ true） */
  readonly retryable: boolean;
  readonly fields?: ReadonlyArray<{ readonly path: string; readonly reason: string }>;
  /** DUPLICATE_ORIGINAL のときだけ */
  readonly existingId?: string;
}

/** 操作が返す出力の記録の内容。runTool が実際に返す件数と ID で ExportAuditService.record に渡す */
export interface ExportRecord {
  readonly kind: ExportKind;
  readonly projectId: string | null;
  /** ExportAuditService.record へは複写（[...targetIds]）して渡す */
  readonly targetIds: readonly string[];
  readonly itemCount: number;
}

export interface ToolImage {
  readonly mimeType: 'image/jpeg' | 'image/png';
  readonly base64: string;
}

export type ToolOutcome<T> =
  | {
      readonly ok: true;
      readonly data: T;
      /** 読み取りの操作は 0 件でも必ず置く。null は書き込みの操作だけ */
      readonly export: ExportRecord | null;
      readonly images?: readonly ToolImage[];
    }
  | { readonly ok: false; readonly error: ConnectorError };

export interface ToolAnnotations {
  readonly readOnlyHint: boolean;
  readonly destructiveHint: false;
  readonly idempotentHint: boolean;
  readonly openWorldHint: false;
}

export interface ToolDefinition<I, O> {
  /** 64 文字以内の snake_case */
  readonly name: string;
  readonly title: string;
  /** 末尾に「（範囲：読み取り）」または「（範囲：書き込み）」 */
  readonly description: string;
  readonly scope: ExternalAppScope;
  readonly inputSchema: ZodType<I>;
  readonly annotations: ToolAnnotations;
  execute(input: I, ctx: ConnectorCallContext): Promise<ToolOutcome<O>>;
}

/** 結果の大きさの上限とページ送り（実装はタスク 2.2 の result-budget.ts） */
export interface ResultBudget {
  readonly maxChars: 150_000;
  readonly targetChars: 145_000;
  readonly listPageSize: 50;
  measure(text: string, images: readonly ToolImage[]): number;
  /** 項目を順に測り、予算に入る先頭の部分を返す。続きの offset も返す */
  pack<T>(
    items: readonly T[],
    startOffset: number,
    measureItem: (item: T) => number,
    fixedChars: number
  ): { readonly taken: readonly T[]; readonly nextOffset: number | null };
  encodeCursor(offset: number): string;
  /** 既定は 0 */
  decodeCursor(cursor: string | undefined): Result<number, ConnectorError>;
}

/** runTool の依存（実装はタスク 2.6 の run-tool.ts） */
export interface RunToolDeps {
  readonly exportAudit: Pick<ExportAuditService, 'record'>;
  readonly budget: ResultBudget;
  readonly logger: Pick<Logger, 'error'>;
}

/** 型引数を保ったまま定義し、表には消去した形で収める（any を使わない） */
export interface RegisteredTool {
  readonly name: string;
  readonly scope: ExternalAppScope;
  readonly inputSchema: ZodType<unknown>;
  readonly meta: Pick<ToolDefinition<unknown, unknown>, 'title' | 'description' | 'annotations'>;
  /** inputSchema.parse の後に runTool<I,O> を呼ぶ */
  run(rawInput: unknown, ctx: ConnectorCallContext, deps: RunToolDeps): Promise<CallToolResult>;
}
