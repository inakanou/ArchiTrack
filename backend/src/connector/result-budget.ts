/**
 * @fileoverview 結果の大きさの計測と詰め方、続きの手掛かり（claude-connector タスク 2.2）
 *
 * - 結果の文字は `content` の text の文字数と画像の base64 の文字数の合計で数える
 * - 上限は 150,000 文字。安全の余白を 5,000 文字とり、操作は 145,000 文字に収まるよう項目を順に詰める
 * - 続きの手掛かり（`nextCursor`）は base64url の `{"v":1,"tool","key","offset"}`。
 *   `key` は対象の ID と絞り込みの条件の SHA-256 の先頭 16 字で、別の操作・別の対象の手掛かりを拒む
 * - 1 件の文字の欄は 2,000 字で切り、切った欄の名前を返す
 *
 * Requirements (claude-connector): 4.1, 4.2
 * Design: ResultBudget
 */

import { createHash } from 'node:crypto';
import type { ConnectorError, ResultBudget, ToolImage } from './connector.types.js';
import { Err, Ok, type Result } from '../types/result.js';

export const RESULT_MAX_CHARS = 150_000;
export const RESULT_TARGET_CHARS = 145_000;
export const RESULT_LIST_PAGE_SIZE = 50;
/** 1 件（写真・明細行・候補）の文字の欄の上限（字は符号位置で数える） */
export const ITEM_TEXT_FIELD_MAX_CHARS = 2_000;

const CURSOR_VERSION = 1;
const CURSOR_KEY_LENGTH = 16;
const CURSOR_FIELDS: readonly string[] = ['v', 'tool', 'key', 'offset'];
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

/** 手掛かりの鍵に入れる値（対象の ID と絞り込みの条件）。undefined の項目は無いものとして扱う */
export type CursorTargetValue = string | number | boolean | null | readonly string[] | undefined;
export type CursorTarget = Readonly<Record<string, CursorTargetValue>>;

export interface CursorScope {
  /** 操作の名前 */
  readonly tool: string;
  /** 対象の ID と絞り込みの条件。ここが違う要求の手掛かりは拒む */
  readonly target: CursorTarget;
  /**
   * `list`：欄の大きさが限られる一覧（1 ページ 50 件。offset は 50 の倍数だけ）
   * `packed`：1 件ずつ測って予算まで詰める結果（offset は任意の 0 以上の整数）
   */
  readonly paging: 'list' | 'packed';
}

/**
 * 対象の ID と絞り込みの条件から手掛かりの鍵を作る。
 * 項目の順に依らないよう名前の順に並べた JSON の SHA-256 の先頭 16 字にする
 */
export function computeCursorKey(target: CursorTarget): string {
  const entries = Object.keys(target)
    .sort()
    .flatMap((name) => {
      const value = target[name];
      return value === undefined ? [] : [[name, value] as const];
    });
  return createHash('sha256')
    .update(JSON.stringify(entries), 'utf8')
    .digest('hex')
    .slice(0, CURSOR_KEY_LENGTH);
}

/** text の文字数と画像の base64 の文字数の合計 */
export function measureResult(text: string, images: readonly ToolImage[]): number {
  return images.reduce((total, image) => total + image.base64.length, text.length);
}

function invalidCursor(reason: string): ConnectorError {
  return {
    code: 'VALIDATION_FAILED',
    message:
      '続きの手掛かり（cursor）が正しくありません。前の結果の nextCursor をそのまま、同じ操作と同じ条件で渡すか、cursor を省いて最初から取り直してください。',
    retryable: false,
    fields: [{ path: 'cursor', reason }],
  };
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function parseCursorPayload(cursor: string): Record<string, unknown> | null {
  if (!BASE64URL_PATTERN.test(cursor)) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const payload: Record<string, unknown> = { ...parsed };
  const names = Object.keys(payload);
  if (names.length !== CURSOR_FIELDS.length || !CURSOR_FIELDS.every((n) => names.includes(n))) {
    return null;
  }
  return payload;
}

/**
 * 1 つの操作と 1 つの対象に結び付いた ResultBudget を作る。
 * 手掛かりはこの操作の名前と対象の鍵で作り、受けるときも同じものだけを通す
 */
export function createResultBudget(scope: CursorScope): ResultBudget {
  const key = computeCursorKey(scope.target);
  const isValidOffset = (offset: number): boolean =>
    isNonNegativeSafeInteger(offset) &&
    (scope.paging !== 'list' || offset % RESULT_LIST_PAGE_SIZE === 0);

  return {
    maxChars: RESULT_MAX_CHARS,
    targetChars: RESULT_TARGET_CHARS,
    listPageSize: RESULT_LIST_PAGE_SIZE,

    measure: measureResult,

    /**
     * `items` は固定の並び順の全件。`startOffset` の位置から順に測り、
     * `fixedChars`（項目の外の文字）と合わせて 145,000 文字に入る所まで取る。
     * 1 件も入らないときも先頭の 1 件は取り、続きが進まなくなることを防ぐ（超過は runTool の measure が拒む）
     */
    pack<T>(
      items: readonly T[],
      startOffset: number,
      measureItem: (item: T) => number,
      fixedChars: number
    ): { readonly taken: readonly T[]; readonly nextOffset: number | null } {
      const taken: T[] = [];
      let used = fixedChars;
      let index = startOffset;
      while (index < items.length) {
        const item = items[index] as T;
        const size = measureItem(item);
        if (taken.length > 0 && used + size > RESULT_TARGET_CHARS) {
          break;
        }
        taken.push(item);
        used += size;
        index += 1;
      }
      return { taken, nextOffset: index < items.length ? index : null };
    },

    encodeCursor(offset: number): string {
      if (!isValidOffset(offset)) {
        throw new RangeError(`Invalid cursor offset for ${scope.paging} paging`);
      }
      const payload = { v: CURSOR_VERSION, tool: scope.tool, key, offset };
      return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    },

    decodeCursor(cursor: string | undefined): Result<number, ConnectorError> {
      if (cursor === undefined) {
        return Ok(0);
      }
      const payload = parseCursorPayload(cursor);
      if (
        payload === null ||
        payload.v !== CURSOR_VERSION ||
        typeof payload.tool !== 'string' ||
        typeof payload.key !== 'string' ||
        !isNonNegativeSafeInteger(payload.offset)
      ) {
        return Err(invalidCursor('手掛かりの形が正しくありません'));
      }
      if (payload.tool !== scope.tool) {
        return Err(invalidCursor('別の操作の手掛かりです'));
      }
      if (payload.key !== key) {
        return Err(invalidCursor('別の対象または別の絞り込みの条件の手掛かりです'));
      }
      if (!isValidOffset(payload.offset)) {
        return Err(invalidCursor(`一覧の続きの位置は ${RESULT_LIST_PAGE_SIZE} の倍数です`));
      }
      return Ok(payload.offset);
    },
  };
}

/**
 * 1 件の項目の文字の欄（直下の文字列）のうち 2,000 字を超えるものを 2,000 字で切る。
 * 字は符号位置で数え、サロゲートペアの途中で切らない。元の項目は変えない
 */
export function truncateLongTextFields<T extends object>(
  item: T
): { readonly item: T; readonly truncatedFields: readonly string[] } {
  const truncatedFields: string[] = [];
  const copy: T = { ...item };
  for (const name of Object.keys(copy) as Array<keyof T & string>) {
    const value = copy[name];
    if (typeof value !== 'string') {
      continue;
    }
    const codePoints = Array.from(value);
    if (codePoints.length > ITEM_TEXT_FIELD_MAX_CHARS) {
      copy[name] = codePoints.slice(0, ITEM_TEXT_FIELD_MAX_CHARS).join('') as T[keyof T & string];
      truncatedFields.push(name);
    }
  }
  return { item: copy, truncatedFields };
}
