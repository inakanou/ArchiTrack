/**
 * @fileoverview 操作のエラーの文と、例外の安全な変換（claude-connector タスク 2.3）
 *
 * - エラーの種類ごとに Claude が読む日本語の文を持つ。サーバーの側の失敗（INTERNAL）だけを再試行してよいとし、
 *   ほかは「同じ入力でやり直しても結果は変わりません」を添えて無駄な再試行を減らす
 * - 業務のサービスの検査のエラー（`ValidationError`・`ReadingConfirmedAtInvalidError` など）と ZodError は、
 *   欄と理由の一覧（`fields`）を持つ `VALIDATION_FAILED` に替える
 * - 予期しない例外は INTERNAL の決まりの文に替える。結果には例外の文を入れない。原因は既存の errorHandler と同じく
 *   `{ err }` を既存の伏せる処理（`serializeLogError`・logger の hooks）に通して logger に残し、Sentry にも
 *   `captureException` で送る。要件 3.6 のトークン・署名付き URL・アップロード先の URL の値は、既存の伏せる処理が
 *   扱わない形（URL の全体・JWT・不透明なトークン）があるため、渡す前にこの層で伏せた写しを作る
 * - 結果は `isError: true` の MCP の結果で、`content` の text の塊に JSON を入れる（`structuredContent` は使わない）
 *
 * Requirements (claude-connector): 3.6（トークン・URL の値をエラーの応答とログに出さない）、4.3（通らなかった欄と理由）、
 *   4.5（サーバーの側の失敗を示すエラー）
 * Design: ToolErrors
 */

import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { ApiError } from '../errors/apiError.js';
import { ReadingConfirmedAtInvalidError } from '../errors/receivedQuotationError.js';
import { captureException } from '../utils/sentry.js';
import type { ConnectorError, ConnectorErrorCode } from './connector.types.js';

type ErrorField = { readonly path: string; readonly reason: string };

/** 再試行してはならないエラーに添える案内 */
export const NO_RETRY_GUIDANCE = '同じ入力でやり直しても結果は変わりません';

/** エラーの種類ごとの文（再試行の案内を添える前の文） */
export const TOOL_ERROR_MESSAGES: Readonly<Record<ConnectorErrorCode, string>> = {
  NOT_FOUND: '指定したデータは見つかりません',
  FORBIDDEN: 'この操作の権限がありません。管理者に権限を確かめてください',
  VALIDATION_FAILED: '入力が正しくありません。fields の欄と理由を見て、入力を直してください',
  DUPLICATE_ORIGINAL:
    '同じ原本の受領見積書が既にこの案件に登録されています。existingId の受領見積書を確かめてください',
  UPLOAD_SLOT_UNAVAILABLE:
    'アップロード先が使えません（見つからない・期限切れ・使用済み・まだ受け取っていない）。新しいアップロード先を発行し、原本を送ってから指定してください',
  RESULT_TOO_LARGE:
    '結果が大きすぎて返せません。絞り込みの条件を狭めるか、一度に求める件数を減らしてください',
  INTERNAL:
    'サーバーの側で失敗しました。何も保存していません。1 分ほど待ってから一度だけやり直してください',
};

/** 同じ入力で再試行して結果が変わりうる種類（サーバーの側の失敗だけ） */
const RETRYABLE_CODES: ReadonlySet<ConnectorErrorCode> = new Set<ConnectorErrorCode>(['INTERNAL']);

/** 機密を含むため伏せた理由・欄の代わりに置く値 */
const REDACTED_REASON = 'この欄の値が正しくありません';
/** 欄の名前が分からない（または伏せた）ときの欄 */
const INPUT_ROOT_PATH = 'input';
/** 1 つの理由の文の上限（字は符号位置で数える） */
const MAX_REASON_CHARS = 500;
/** 1 つのエラーの欄の数の上限 */
const MAX_FIELDS = 50;

/** 業務のサービスのエラーが持つ ID の項目を、connector の入力の欄に替える */
const DETAIL_ID_FIELD_PATHS: Readonly<Record<string, string>> = {
  lineItemId: 'lineItems',
};

/**
 * 結果に出してはならない文の形（3.6）
 * - URL（`://`）、Bearer の値、JWT（`eyJ` で始まる）や鍵のような長い英数字の並び
 * - 格納先のキーのような `/` でつないだパス
 * - SQL の文
 */
const UNSAFE_TEXT_PATTERNS: readonly RegExp[] = [
  /:\/\//,
  /\bbearer\b/i,
  /[A-Za-z0-9+/=_]{24,}/,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/,
  /[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/,
  /\b(select|insert|update|delete)\b[\s\S]*\b(from|into|set|where)\b/i,
  /\b[a-z]{2,8}_[A-Za-z0-9]{12,}\b/,
];

/** 欄の名前（`lineItems.0.quantity` の形）だけを通す */
const SAFE_PATH_PATTERN = /^[A-Za-z0-9_.[\]]{1,200}$/;
/** ログに残すエラーの種類の名前 */
const SAFE_ERROR_TYPE_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/** ログに残すエラーのコード（Prisma の P0000 や Node の ECONNREFUSED など） */
const SAFE_ERROR_CODE_PATTERN = /^(P\d{4}|[A-Z][A-Z0-9_]{0,63})$/;
/** 理由に添える ID の値 */
const SAFE_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

function isUnsafeText(text: string): boolean {
  return UNSAFE_TEXT_PATTERNS.some((pattern) => pattern.test(text));
}

function truncateCodePoints(text: string, max: number): string {
  const codePoints = Array.from(text);
  return codePoints.length <= max ? text : codePoints.slice(0, max).join('');
}

function safeReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed === '' || isUnsafeText(trimmed)) {
    return REDACTED_REASON;
  }
  return truncateCodePoints(trimmed, MAX_REASON_CHARS);
}

function safePath(path: string): string {
  return SAFE_PATH_PATTERN.test(path) && !isUnsafeText(path) ? path : INPUT_ROOT_PATH;
}

function toSafeField(path: string, reason: string): ErrorField {
  return { path: safePath(path), reason: safeReason(reason) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 種類ごとの文に、再試行の案内を添える */
function messageFor(code: ConnectorErrorCode): string {
  const base = TOOL_ERROR_MESSAGES[code];
  return RETRYABLE_CODES.has(code) ? base : `${base}。${NO_RETRY_GUIDANCE}`;
}

export interface ToolErrorOptions {
  readonly fields?: ReadonlyArray<ErrorField>;
  /** DUPLICATE_ORIGINAL のときだけ */
  readonly existingId?: string;
}

/** 種類ごとの決まりの文と再試行の可否を持つエラーを作る */
export function createToolError(
  code: ConnectorErrorCode,
  options: ToolErrorOptions = {}
): ConnectorError {
  return {
    code,
    message: messageFor(code),
    retryable: RETRYABLE_CODES.has(code),
    ...(options.fields !== undefined ? { fields: options.fields } : {}),
    ...(options.existingId !== undefined ? { existingId: options.existingId } : {}),
  };
}

/** エラーを `isError: true` の MCP の結果にする。JSON は text の塊だけに入れる */
export function formatToolError(error: ConnectorError): CallToolResult {
  const body = {
    error: {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      ...(error.fields !== undefined ? { fields: error.fields } : {}),
      ...(error.existingId !== undefined ? { existingId: error.existingId } : {}),
    },
  };
  return { isError: true, content: [{ type: 'text', text: JSON.stringify(body) }] };
}

/** ValidationError の details（`[{ path, message }]` か `{ lineItemId }` など）から欄を作る */
function fieldsFromDetails(message: string, details: unknown): ErrorField[] {
  if (Array.isArray(details)) {
    const fields = details.flatMap((detail): ErrorField[] => {
      if (!isRecord(detail) || typeof detail.message !== 'string') {
        return [];
      }
      const path = typeof detail.path === 'string' && detail.path !== '' ? detail.path : '';
      return [toSafeField(path, detail.message)];
    });
    if (fields.length > 0) {
      return fields.slice(0, MAX_FIELDS);
    }
  }
  if (isRecord(details)) {
    for (const [key, path] of Object.entries(DETAIL_ID_FIELD_PATHS)) {
      const id = details[key];
      if (typeof id === 'string' && SAFE_ID_PATTERN.test(id)) {
        const reason = safeReason(message);
        return [
          { path, reason: reason === REDACTED_REASON ? reason : `${reason}（${key}: ${id}）` },
        ];
      }
    }
  }
  return [toSafeField(INPUT_ROOT_PATH, message)];
}

function fieldsFromZodError(error: ZodError): ErrorField[] {
  return error.issues
    .slice(0, MAX_FIELDS)
    .map((issue) =>
      toSafeField(issue.path.length > 0 ? issue.path.map(String).join('.') : '', issue.message)
    );
}

/**
 * 業務のサービスの検査のエラーを、欄と理由の一覧を持つ `VALIDATION_FAILED` に替える（4.3）。
 * 検査のエラーでなければ null を返す
 */
export function fromServiceError(error: unknown): ConnectorError | null {
  if (error instanceof ReadingConfirmedAtInvalidError) {
    return createToolError('VALIDATION_FAILED', {
      fields: [toSafeField('readingConfirmation.confirmedAt', error.message)],
    });
  }
  if (error instanceof ZodError) {
    return createToolError('VALIDATION_FAILED', { fields: fieldsFromZodError(error) });
  }
  // ValidationError・BadRequestError と、400 を返す業務の検査のエラー（InvalidFileTypeError など）
  if (error instanceof ApiError && error.statusCode === 400) {
    return createToolError('VALIDATION_FAILED', {
      fields: fieldsFromDetails(error.message, error.details),
    });
  }
  return null;
}

/** ログに残すエラーの種類（名前が機密を含みうる形なら伏せる） */
function errorTypeOf(error: unknown): string {
  if (error instanceof Error) {
    return SAFE_ERROR_TYPE_PATTERN.test(error.name) ? error.name : 'Unknown';
  }
  return error === null ? 'Null' : `NonError:${typeof error}`;
}

/** ログに残すエラーのコード（決まった形のときだけ） */
function errorCodeOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return null;
  }
  const code = (error as { readonly code: unknown }).code;
  return typeof code === 'string' && SAFE_ERROR_CODE_PATTERN.test(code) ? code : null;
}

/** ログと Sentry に渡す前に伏せた値の表記 */
const REDACTED_VALUE = '[REDACTED]';

/**
 * ログと Sentry に渡す例外の文から伏せる値（3.6）。既存の伏せる処理は OAuth の値と Bearer の値だけを扱うため、
 * 署名付き URL・アップロード先の URL・トークンの値をこの層で伏せる。スタックの位置（`file://`・`node:`）は残す
 */
const LOG_REDACTIONS: ReadonlyArray<{ readonly pattern: RegExp; readonly replace: string }> = [
  // URL の全体（署名付き URL・アップロード先の URL・接続の文字列）
  { pattern: /\b(?!file:)[A-Za-z][A-Za-z0-9+.-]{1,15}:\/\/[^\s"'<>`]+/g, replace: REDACTED_VALUE },
  // 送り元の無いアップロード先の経路
  { pattern: /\/connector-uploads\/[^\s"'<>`]*/g, replace: `/connector-uploads/${REDACTED_VALUE}` },
  // Bearer の値
  { pattern: /\b(bearer[ \t]+)[^\s"'<>`]+/gi, replace: `$1${REDACTED_VALUE}` },
  // JWT
  { pattern: /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g, replace: REDACTED_VALUE },
  // 前置きつきのトークン（`upl_` のような短い前置きと、数字を含む長い英数字）
  { pattern: /\b[a-z]{2,8}_(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{12,}\b/g, replace: REDACTED_VALUE },
];

/** 不透明なトークン（base64url の 32 字以上） */
const OPAQUE_TOKEN_CANDIDATE = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/g;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 大文字・小文字・数字をともに含む、UUID でない長い英数字をトークンとみなす */
function looksLikeOpaqueToken(candidate: string): boolean {
  return (
    !UUID_PATTERN.test(candidate) &&
    /[A-Z]/.test(candidate) &&
    /[a-z]/.test(candidate) &&
    /\d/.test(candidate)
  );
}

/** ログと Sentry に渡す文から、要件 3.6 の値を伏せる */
function redactLogText(text: string): string {
  const redacted = LOG_REDACTIONS.reduce(
    (current, { pattern, replace }) => current.replace(pattern, replace),
    text
  );
  return redacted.replace(OPAQUE_TOKEN_CANDIDATE, (candidate) =>
    looksLikeOpaqueToken(candidate) ? REDACTED_VALUE : candidate
  );
}

/** 写しを作るときにたどる深さの上限 */
const MAX_REDACT_DEPTH = 5;
/** Error でない値を文にするときの上限（字） */
const MAX_NON_ERROR_TEXT = 2000;

function redactLogValue(value: unknown, depth: number, seen: Set<object>): unknown {
  if (typeof value === 'string') {
    return redactLogText(value);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (depth >= MAX_REDACT_DEPTH) {
    return REDACTED_VALUE;
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);
  try {
    if (value instanceof Error) {
      return redactErrorCopy(value, depth, seen);
    }
    if (Array.isArray(value)) {
      return value.map((item) => redactLogValue(item, depth + 1, seen));
    }
    if (value instanceof Date || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
      return value;
    }
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      output[key] = redactLogValue(item, depth + 1, seen);
    }
    return output;
  } finally {
    seen.delete(value);
  }
}

/**
 * 例外の伏せた写しを作る。種類（prototype）と項目（message・stack・cause・code など）を保ち、文字列の値だけを伏せる。
 * 元の例外は書き換えない
 */
function redactErrorCopy(error: Error, depth: number, seen: Set<object>): Error {
  const copy = Object.create(Object.getPrototypeOf(error) as object | null) as Error;
  for (const key of Object.getOwnPropertyNames(error)) {
    const descriptor = Object.getOwnPropertyDescriptor(error, key);
    let value: unknown;
    try {
      value = (error as unknown as Record<string, unknown>)[key];
    } catch {
      value = REDACTED_VALUE;
    }
    Object.defineProperty(copy, key, {
      value: redactLogValue(value, depth + 1, seen),
      writable: true,
      configurable: true,
      enumerable: descriptor?.enumerable ?? false,
    });
  }
  // name が prototype の外（自身の項目）で無いときも、prototype の値を伏せて写す
  if (!Object.prototype.hasOwnProperty.call(error, 'name') && typeof error.name === 'string') {
    const name = redactLogText(error.name);
    if (name !== error.name) {
      Object.defineProperty(copy, 'name', { value: name, writable: true, configurable: true });
    }
  }
  return copy;
}

function describeNonError(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'object' && value !== null) {
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return '[Unserializable]';
    }
  }
  return String(value);
}

/** ログと Sentry に渡す、要件 3.6 の値を伏せた Error（Error でない値も Error にする） */
function toRedactedError(error: unknown): Error {
  if (error instanceof Error) {
    return redactErrorCopy(error, 0, new Set<object>([error]));
  }
  const text = Array.from(describeNonError(error)).slice(0, MAX_NON_ERROR_TEXT).join('');
  return new Error(`Non-Error thrown: ${redactLogText(text)}`);
}

export interface FromUnknownContext {
  readonly requestId: string | null;
  /** 操作の名前 */
  readonly tool: string;
  /** 利用者の ID（runTool が渡す。design §Monitoring） */
  readonly userId?: string;
  readonly logger: Pick<Logger, 'error'>;
}

/**
 * 操作が投げた例外を、Claude に返してよいエラーに替える。
 * 業務のサービスの検査のエラーは `VALIDATION_FAILED` にし（ログと Sentry に残さない）、それ以外は INTERNAL の決まりの文にする（4.5）。
 * 原因は既存の errorHandler と同じく `{ err }` を既存の伏せる処理に通して logger に残し、Sentry にも送る。
 * 要件 3.6 の値は、渡す前に伏せた写しを作って残さない
 */
export function fromUnknown(error: unknown, context: FromUnknownContext): ConnectorError {
  const validation = fromServiceError(error);
  if (validation !== null) {
    return validation;
  }
  const errorCode = errorCodeOf(error);
  const fields = {
    requestId: context.requestId,
    tool: context.tool,
    ...(context.userId !== undefined ? { userId: context.userId } : {}),
    errorType: errorTypeOf(error),
    ...(errorCode !== null ? { errorCode } : {}),
  };
  const err = toRedactedError(error);
  context.logger.error({ err, ...fields, code: 'INTERNAL' }, 'connector tool failed');
  captureException(err, fields);
  return createToolError('INTERNAL');
}

/** design の `ToolErrors.format`・`ToolErrors.fromUnknown` の名前で使う入口 */
export const ToolErrors = {
  create: createToolError,
  format: formatToolError,
  fromServiceError,
  fromUnknown,
} as const;
