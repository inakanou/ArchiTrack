/**
 * @fileoverview 操作のエラーの文と、例外の安全な変換の確かめ（claude-connector タスク 2.3）
 *
 * Requirements: 3.6（トークン・URL の値をエラーの応答とログに出さない）、
 *   4.3（通らなかった欄と理由を返す）、4.5（サーバーの側の失敗を示すエラーを返す）
 * Design: ToolErrors
 */

import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { ValidationError } from '../../../errors/apiError.js';
import {
  READING_CONFIRMED_AT_INVALID_MESSAGE,
  ReadingConfirmedAtInvalidError,
} from '../../../errors/receivedQuotationError.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { ConnectorError, ConnectorErrorCode } from '../../../connector/connector.types.js';
import {
  NO_RETRY_GUIDANCE,
  TOOL_ERROR_MESSAGES,
  ToolErrors,
  createToolError,
  formatToolError,
  fromServiceError,
  fromUnknown,
} from '../../../connector/tool-errors.js';

const ALL_CODES: readonly ConnectorErrorCode[] = [
  'NOT_FOUND',
  'FORBIDDEN',
  'VALIDATION_FAILED',
  'DUPLICATE_ORIGINAL',
  'UPLOAD_SLOT_UNAVAILABLE',
  'RESULT_TOO_LARGE',
  'INTERNAL',
];

/** 結果に出てはならない値 */
const SECRET_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.c2lnbmF0dXJlLXNlY3JldA';
const SIGNED_URL =
  'https://r2.example.com/architrack-prod/photos/abc.jpg?X-Amz-Signature=deadbeefcafebabe&X-Amz-Credential=AKIAEXAMPLE';
const STORAGE_KEY = 'received-quotations/11111111-2222-3333-4444-555555555555/original.pdf';
const SQL_TEXT =
  'SELECT "id", "token_hash" FROM "external_app_tokens" WHERE "token_hash" = $1 LIMIT 1';
const UPLOAD_URL = 'https://api.example.com/connector/uploads/slot-1?token=upl_9f8e7d6c5b4a3210';

const LEAKY_FRAGMENTS = [
  SECRET_TOKEN,
  'X-Amz-Signature',
  'deadbeefcafebabe',
  'r2.example.com',
  STORAGE_KEY,
  'received-quotations/',
  'external_app_tokens',
  'token_hash',
  'SELECT',
  'upl_9f8e7d6c5b4a3210',
  'https://',
];

function makeLogger() {
  return { error: vi.fn() };
}

function resultText(result: CallToolResult): string {
  return result.content
    .map((block) => (block.type === 'text' ? block.text : JSON.stringify(block)))
    .join('\n');
}

function expectNoLeak(text: string): void {
  for (const fragment of LEAKY_FRAGMENTS) {
    expect(text).not.toContain(fragment);
  }
}

function leakyExceptions(): unknown[] {
  const withCause = new Error('upload failed', { cause: new Error(`PUT ${SIGNED_URL}`) });
  const prismaError = new Prisma.PrismaClientKnownRequestError(
    `Invalid \`prisma.externalAppToken.findFirst()\` invocation: ${SQL_TEXT}`,
    { code: 'P2010', clientVersion: '7.0.0', meta: { query: SQL_TEXT } }
  );
  const objectWithSecrets = {
    message: `Bearer ${SECRET_TOKEN}`,
    url: UPLOAD_URL,
    key: STORAGE_KEY,
  };
  return [
    new Error(`token ${SECRET_TOKEN} rejected`),
    new Error(`fetch failed: ${SIGNED_URL}`),
    new Error(`NoSuchKey: ${STORAGE_KEY}`),
    new Error(`syntax error at or near "FROM" in ${SQL_TEXT}`),
    new TypeError(`Cannot read properties of undefined (reading '${UPLOAD_URL}')`),
    withCause,
    prismaError,
    objectWithSecrets,
    `${SECRET_TOKEN} ${SIGNED_URL}`,
    null,
    undefined,
    42,
  ];
}

describe('TOOL_ERROR_MESSAGES と createToolError', () => {
  it('すべての種類に日本語の文があり、INTERNAL だけを再試行してよいとする', () => {
    for (const code of ALL_CODES) {
      const error = createToolError(code);
      expect(error.code).toBe(code);
      expect(error.message.length).toBeGreaterThan(0);
      expect(error.message).toMatch(/[ぁ-んァ-ヶ一-龠]/);
      expect(error.retryable).toBe(code === 'INTERNAL');
    }
  });

  it('design の決まりの文を使う', () => {
    expect(TOOL_ERROR_MESSAGES.NOT_FOUND).toBe('指定したデータは見つかりません');
    expect(TOOL_ERROR_MESSAGES.FORBIDDEN).toBe(
      'この操作の権限がありません。管理者に権限を確かめてください'
    );
    expect(TOOL_ERROR_MESSAGES.INTERNAL).toBe(
      'サーバーの側で失敗しました。何も保存していません。1 分ほど待ってから一度だけやり直してください'
    );
  });

  it('再試行してはならないエラーには「同じ入力でやり直しても結果は変わりません」を付け、INTERNAL には付けない', () => {
    expect(NO_RETRY_GUIDANCE).toBe('同じ入力でやり直しても結果は変わりません');
    for (const code of ALL_CODES) {
      const error = createToolError(code);
      if (code === 'INTERNAL') {
        expect(error.message).not.toContain(NO_RETRY_GUIDANCE);
        expect(error.message).toBe(TOOL_ERROR_MESSAGES.INTERNAL);
      } else {
        expect(error.message).toContain(TOOL_ERROR_MESSAGES[code]);
        expect(error.message).toContain(NO_RETRY_GUIDANCE);
      }
    }
  });

  it('欄と既存の ID を持たせられる', () => {
    const validation = createToolError('VALIDATION_FAILED', {
      fields: [{ path: 'lineItems.0.quantity', reason: '数量は 0 より大きくしてください' }],
    });
    expect(validation.fields).toEqual([
      { path: 'lineItems.0.quantity', reason: '数量は 0 より大きくしてください' },
    ]);
    const duplicate = createToolError('DUPLICATE_ORIGINAL', { existingId: 'rq-1' });
    expect(duplicate.existingId).toBe('rq-1');
    expect(createToolError('NOT_FOUND')).not.toHaveProperty('fields');
    expect(createToolError('NOT_FOUND')).not.toHaveProperty('existingId');
  });
});

describe('formatToolError', () => {
  it('isError の結果にし、text の塊に JSON だけを入れる', () => {
    const error = createToolError('VALIDATION_FAILED', {
      fields: [{ path: 'projectId', reason: '案件の ID を指定してください' }],
    });
    const result = formatToolError(error);
    expect(result.isError).toBe(true);
    expect(result).not.toHaveProperty('structuredContent');
    expect(result.content).toHaveLength(1);
    const block = result.content[0]!;
    expect(block.type).toBe('text');
    const parsed: unknown = JSON.parse(block.type === 'text' ? block.text : '');
    expect(parsed).toEqual({
      error: {
        code: 'VALIDATION_FAILED',
        message: error.message,
        retryable: false,
        fields: [{ path: 'projectId', reason: '案件の ID を指定してください' }],
      },
    });
  });

  it('DUPLICATE_ORIGINAL は既存の ID を返す', () => {
    const result = formatToolError(createToolError('DUPLICATE_ORIGINAL', { existingId: 'rq-9' }));
    const parsed = JSON.parse(resultText(result)) as { error: ConnectorError };
    expect(parsed.error.existingId).toBe('rq-9');
    expect(parsed.error.retryable).toBe(false);
  });

  it('ToolErrors.format は formatToolError と同じ', () => {
    const error = createToolError('NOT_FOUND');
    expect(ToolErrors.format(error)).toEqual(formatToolError(error));
  });
});

describe('fromServiceError（業務のサービスの検査のエラー）', () => {
  it('欄と理由の一覧を持つ ValidationError を、その欄の VALIDATION_FAILED に替える', () => {
    const error = fromServiceError(
      new ValidationError('数量は 0 より大きくしてください', [
        {
          path: 'lineItems.0.quantity',
          message: '数量は 0 より大きくしてください',
          code: 'too_small',
        },
        { path: 'name', message: '名前を入力してください' },
      ])
    );
    expect(error).not.toBeNull();
    expect(error!.code).toBe('VALIDATION_FAILED');
    expect(error!.retryable).toBe(false);
    expect(error!.fields).toEqual([
      { path: 'lineItems.0.quantity', reason: '数量は 0 より大きくしてください' },
      { path: 'name', reason: '名前を入力してください' },
    ]);
    expect(error!.message).toContain(NO_RETRY_GUIDANCE);
  });

  it('欄の無い ValidationError は、文を理由とする入力の全体の欄にする', () => {
    const error = fromServiceError(new ValidationError('業者名を入力してください'));
    expect(error!.code).toBe('VALIDATION_FAILED');
    expect(error!.fields).toEqual([{ path: 'input', reason: '業者名を入力してください' }]);
  });

  it('明細行の ID を持つ ValidationError は、その ID を理由に添える', () => {
    const error = fromServiceError(
      new ValidationError('この明細行は受領見積書にありません', { lineItemId: 'li-123' })
    );
    expect(error!.fields).toEqual([
      { path: 'lineItems', reason: 'この明細行は受領見積書にありません（lineItemId: li-123）' },
    ]);
  });

  it('ReadingConfirmedAtInvalidError を確認の日時の欄の VALIDATION_FAILED に替える', () => {
    const error = fromServiceError(new ReadingConfirmedAtInvalidError());
    expect(error!.code).toBe('VALIDATION_FAILED');
    expect(error!.fields).toEqual([
      { path: 'readingConfirmation.confirmedAt', reason: READING_CONFIRMED_AT_INVALID_MESSAGE },
    ]);
  });

  it('ZodError の各問題を欄と理由に替える', () => {
    const schema = z.object({ projectId: z.string().min(1, '案件の ID を指定してください') });
    const parsed = schema.safeParse({ projectId: '' });
    expect(parsed.success).toBe(false);
    const error = fromServiceError(parsed.error);
    expect(error!.code).toBe('VALIDATION_FAILED');
    expect(error!.fields).toEqual([{ path: 'projectId', reason: '案件の ID を指定してください' }]);
  });

  it('検査のエラーでない例外は null を返す', () => {
    expect(fromServiceError(new Error('boom'))).toBeNull();
    expect(fromServiceError('boom')).toBeNull();
    expect(fromServiceError(null)).toBeNull();
  });

  it('理由と欄の名前にトークン・URL・格納先・SQL が入っていれば、決まりの文に替える', () => {
    const error = fromServiceError(
      new ValidationError(`不正な値: ${SIGNED_URL}`, [
        { path: 'name', message: `token ${SECRET_TOKEN}` },
        { path: STORAGE_KEY, message: '名前を入力してください' },
        { path: 'note', message: SQL_TEXT },
        { path: 'url', message: `アップロード先 ${UPLOAD_URL} は使えません` },
      ])
    );
    expect(error!.code).toBe('VALIDATION_FAILED');
    expectNoLeak(resultText(formatToolError(error!)));
    expect(error!.fields).toHaveLength(4);
    expect(error!.fields![0]).toEqual({ path: 'name', reason: 'この欄の値が正しくありません' });
    expect(error!.fields![1]!.path).toBe('input');
  });

  it('欄の無い ValidationError の文が機密を含めば、決まりの文に替える', () => {
    const error = fromServiceError(new ValidationError(`NoSuchKey: ${STORAGE_KEY}`));
    expectNoLeak(resultText(formatToolError(error!)));
    expect(error!.fields).toEqual([{ path: 'input', reason: 'この欄の値が正しくありません' }]);
  });
});

describe('fromUnknown（予期しない例外）', () => {
  it('予期しない例外は INTERNAL の決まりの文にし、再試行してよいとする', () => {
    const logger = makeLogger();
    const error = fromUnknown(new Error('boom'), {
      requestId: 'req-1',
      tool: 'get_project',
      logger,
    });
    expect(error).toEqual({
      code: 'INTERNAL',
      message: TOOL_ERROR_MESSAGES.INTERNAL,
      retryable: true,
    });
  });

  it('原因は要求の ID・操作の名前・エラーの種類とともにログだけに残す', () => {
    const logger = makeLogger();
    fromUnknown(new TypeError('boom'), { requestId: 'req-7', tool: 'list_projects', logger });
    expect(logger.error).toHaveBeenCalledTimes(1);
    const [fields, message] = logger.error.mock.calls[0]! as [Record<string, unknown>, string];
    expect(fields).toEqual({
      requestId: 'req-7',
      tool: 'list_projects',
      code: 'INTERNAL',
      errorType: 'TypeError',
    });
    expect(typeof message).toBe('string');
  });

  it('Prisma のエラーはエラーの種類とコードだけをログに残す', () => {
    const logger = makeLogger();
    const prismaError = new Prisma.PrismaClientKnownRequestError(`failed: ${SQL_TEXT}`, {
      code: 'P2010',
      clientVersion: '7.0.0',
      meta: { query: SQL_TEXT },
    });
    fromUnknown(prismaError, { requestId: 'req-8', tool: 'search_unit_prices', logger });
    const [fields] = logger.error.mock.calls[0]! as [Record<string, unknown>];
    expect(fields).toEqual({
      requestId: 'req-8',
      tool: 'search_unit_prices',
      code: 'INTERNAL',
      errorType: 'PrismaClientKnownRequestError',
      errorCode: 'P2010',
    });
  });

  it('要求の ID が無いときは null をログに残す', () => {
    const logger = makeLogger();
    fromUnknown(new Error('boom'), { requestId: null, tool: 'get_project', logger });
    const [fields] = logger.error.mock.calls[0]! as [Record<string, unknown>];
    expect(fields.requestId).toBeNull();
  });

  it('業務のサービスの検査のエラーは VALIDATION_FAILED にし、ログに失敗として残さない', () => {
    const logger = makeLogger();
    const error = fromUnknown(new ValidationError('業者名を入力してください'), {
      requestId: 'req-2',
      tool: 'register_received_quotation',
      logger,
    });
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('トークン・URL・格納先・SQL の文を含む例外を渡しても、結果の文とログにそれが現れない', () => {
    for (const exception of leakyExceptions()) {
      const logger = makeLogger();
      const error = fromUnknown(exception, { requestId: 'req-3', tool: 'get_photo', logger });
      expect(error.code).toBe('INTERNAL');
      expectNoLeak(resultText(formatToolError(error)));
      expectNoLeak(JSON.stringify(logger.error.mock.calls));
    }
  });

  it('名前に機密を持つ例外は、エラーの種類を伏せてログに残す', () => {
    const logger = makeLogger();
    const exception = new Error('boom');
    exception.name = `Leak ${SIGNED_URL}`;
    fromUnknown(exception, { requestId: 'req-4', tool: 'get_photo', logger });
    const [fields] = logger.error.mock.calls[0]! as [Record<string, unknown>];
    expect(fields.errorType).toBe('Unknown');
    expectNoLeak(JSON.stringify(logger.error.mock.calls));
  });

  it('ToolErrors.fromUnknown は fromUnknown と同じ', () => {
    const logger = makeLogger();
    expect(
      ToolErrors.fromUnknown(new Error('x'), { requestId: 'r', tool: 'get_project', logger })
    ).toEqual(createToolError('INTERNAL'));
  });
});
