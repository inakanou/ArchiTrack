/**
 * @fileoverview 操作のエラーの文と、例外の安全な変換の確かめ（claude-connector タスク 2.3）
 *
 * Requirements (claude-connector): 3.6（トークン・URL の値をエラーの応答とログに出さない）、
 *   4.3（通らなかった欄と理由を返す）、4.5（サーバーの側の失敗を示すエラーを返す）
 * Design: ToolErrors
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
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
import { captureException } from '../../../utils/sentry.js';

vi.mock('../../../utils/sentry.js', () => ({ captureException: vi.fn() }));

const captureExceptionMock = vi.mocked(captureException);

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
const UPLOAD_URL = 'https://api.example.com/connector-uploads/3f2b8c1e-7d4a-4c6b-9e1f-2a3b4c5d6e7f';
/** アップロードのトークン（不透明な base64url の値）と、前置きつきのトークン */
const UPLOAD_TOKEN = 'Zk3pQ9vX2mL7tR4wB8nC1yH6sD0aE5uJ_gK-oF3iV2c';
const PREFIXED_TOKEN = 'upl_9f8e7d6c5b4a3210';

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
  PREFIXED_TOKEN,
  UPLOAD_TOKEN,
  'connector-uploads/',
  'https://',
];

/** 要件 3.6 の値（トークン・署名付き URL・アップロード先の URL）。ログと Sentry にも出てはならない */
const REQ_3_6_FRAGMENTS = [
  SECRET_TOKEN,
  'eyJhbGciOiJIUzI1NiJ9',
  SIGNED_URL,
  'r2.example.com',
  'X-Amz-Signature=deadbeefcafebabe',
  'deadbeefcafebabe',
  'AKIAEXAMPLE',
  UPLOAD_URL,
  'connector-uploads/3f2b8c1e',
  UPLOAD_TOKEN,
  PREFIXED_TOKEN,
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
    uploadToken: UPLOAD_TOKEN,
  };
  return [
    new Error(`token ${SECRET_TOKEN} rejected`),
    new Error(`fetch failed: ${SIGNED_URL}`),
    new Error(`NoSuchKey: ${STORAGE_KEY}`),
    new Error(`syntax error at or near "FROM" in ${SQL_TEXT}`),
    new TypeError(
      `Cannot read properties of undefined (reading '${UPLOAD_URL}') with ${PREFIXED_TOKEN}`
    ),
    withCause,
    prismaError,
    objectWithSecrets,
    `${SECRET_TOKEN} ${SIGNED_URL} ${UPLOAD_TOKEN}`,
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
  let loggerOptions: Pick<pino.LoggerOptions, 'redact' | 'serializers' | 'hooks'>;
  let lines: string[];
  let realLogger: pino.Logger;

  /** 書かれたログの行（JSON） */
  const entries = (): Record<string, unknown>[] =>
    lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  const output = (): string => lines.join('');

  beforeAll(async () => {
    // 共通の設定（vitest.setup.ts）はロガーをモックに置き換えるため、本物の伏せる設定を読む
    const actual = await vi.importActual<typeof import('../../../utils/logger.js')>(
      '../../../utils/logger.js'
    );
    loggerOptions = {
      redact: actual.loggerRedaction,
      serializers: actual.loggerSerializers,
      hooks: actual.loggerHooks as pino.LoggerOptions['hooks'],
    };
  });

  beforeEach(() => {
    captureExceptionMock.mockClear();
    lines = [];
    realLogger = pino(loggerOptions, { write: (chunk: string) => lines.push(chunk) });
  });

  it('予期しない例外は INTERNAL の決まりの文にし、再試行してよいとする', () => {
    const error = fromUnknown(new Error('boom'), {
      requestId: 'req-1',
      tool: 'get_project',
      logger: makeLogger(),
    });
    expect(error).toEqual({
      code: 'INTERNAL',
      message: TOOL_ERROR_MESSAGES.INTERNAL,
      retryable: true,
    });
  });

  it('原因は既存の errorHandler と同じく err として、要求の ID・操作の名前・利用者の ID・エラーの種類とともにログに残す', () => {
    const logger = makeLogger();
    const exception = new TypeError('boom');
    fromUnknown(exception, {
      requestId: 'req-7',
      tool: 'list_projects',
      userId: 'user-1',
      logger,
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
    const [fields, message] = logger.error.mock.calls[0]! as [Record<string, unknown>, string];
    expect(fields).toMatchObject({
      requestId: 'req-7',
      tool: 'list_projects',
      userId: 'user-1',
      code: 'INTERNAL',
      errorType: 'TypeError',
    });
    expect(fields.err).toBeInstanceOf(TypeError);
    expect((fields.err as Error).message).toBe('boom');
    expect(typeof message).toBe('string');
  });

  it('本物のロガーに通すと、エラーの種類・文・スタックが残る', () => {
    fromUnknown(new Error('connect ECONNREFUSED while loading the project'), {
      requestId: 'req-9',
      tool: 'get_project',
      userId: 'user-9',
      logger: realLogger,
    });
    expect(lines).toHaveLength(1);
    const entry = entries()[0]!;
    expect(entry).toMatchObject({
      level: 50,
      requestId: 'req-9',
      tool: 'get_project',
      userId: 'user-9',
      code: 'INTERNAL',
      errorType: 'Error',
    });
    const err = entry.err as { type: string; message: string; stack: string };
    expect(err.type).toBe('Error');
    expect(err.message).toBe('connect ECONNREFUSED while loading the project');
    expect(err.stack).toContain('connect ECONNREFUSED while loading the project');
    expect(err.stack).toContain('tool-errors.test');
  });

  it('Prisma のエラーはエラーの種類とコードをログに残す', () => {
    const prismaError = new Prisma.PrismaClientKnownRequestError('failed: unique constraint', {
      code: 'P2010',
      clientVersion: '7.0.0',
    });
    fromUnknown(prismaError, {
      requestId: 'req-8',
      tool: 'search_unit_prices',
      logger: realLogger,
    });
    const entry = entries()[0]!;
    expect(entry).toMatchObject({
      errorType: 'PrismaClientKnownRequestError',
      errorCode: 'P2010',
    });
    const err = entry.err as { type: string; code: string; message: string };
    expect(err.type).toBe('PrismaClientKnownRequestError');
    expect(err.code).toBe('P2010');
    expect(err.message).toContain('unique constraint');
  });

  it('要求の ID が無いときは null をログに残す', () => {
    const logger = makeLogger();
    fromUnknown(new Error('boom'), { requestId: null, tool: 'get_project', logger });
    const [fields] = logger.error.mock.calls[0]! as [Record<string, unknown>];
    expect(fields.requestId).toBeNull();
  });

  it('予期しない例外は Sentry にも 1 回だけ送り、要求の ID・操作の名前・利用者の ID を添える', () => {
    const exception = new Error('connect ECONNREFUSED');
    fromUnknown(exception, {
      requestId: 'req-5',
      tool: 'get_site_survey',
      userId: 'user-5',
      logger: makeLogger(),
    });
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    const [sent, extra] = captureExceptionMock.mock.calls[0]!;
    expect(sent).toBeInstanceOf(Error);
    expect(sent.message).toBe('connect ECONNREFUSED');
    expect(extra).toMatchObject({
      requestId: 'req-5',
      tool: 'get_site_survey',
      userId: 'user-5',
      errorType: 'Error',
    });
  });

  it('Error でない値を投げられても、Error にして Sentry に送る', () => {
    fromUnknown('plain failure', { requestId: 'req-6', tool: 'get_project', logger: realLogger });
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    expect(captureExceptionMock.mock.calls[0]![0]).toBeInstanceOf(Error);
    expect(captureExceptionMock.mock.calls[0]![0].message).toContain('plain failure');
    expect(entries()[0]!.errorType).toBe('NonError:string');
  });

  it('業務のサービスの検査のエラーは VALIDATION_FAILED にし、ログに失敗として残さず Sentry にも送らない', () => {
    const logger = makeLogger();
    const error = fromUnknown(new ValidationError('業者名を入力してください'), {
      requestId: 'req-2',
      tool: 'register_received_quotation',
      logger,
    });
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(logger.error).not.toHaveBeenCalled();
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  it('トークン・URL・格納先・SQL の文を含む例外を渡しても、結果の文にそれが現れない', () => {
    for (const exception of leakyExceptions()) {
      const error = fromUnknown(exception, {
        requestId: 'req-3',
        tool: 'get_photo',
        logger: realLogger,
      });
      expect(error.code).toBe('INTERNAL');
      expectNoLeak(resultText(formatToolError(error)));
    }
  });

  it('トークン・署名付き URL・アップロード先の URL の値は、本物のロガーの出力と Sentry に送るエラーに残らない（3.6）', () => {
    const exceptions = leakyExceptions();
    expect(exceptions).toHaveLength(12);
    for (const exception of exceptions) {
      lines = [];
      realLogger = pino(loggerOptions, { write: (chunk: string) => lines.push(chunk) });
      captureExceptionMock.mockClear();
      fromUnknown(exception, { requestId: 'req-3', tool: 'get_photo', logger: realLogger });

      expect(lines).toHaveLength(1);
      const logged = output();
      const entry = entries()[0]!;
      expect(entry.err).toBeDefined();
      expect(captureExceptionMock).toHaveBeenCalledTimes(1);
      const [sent, extra] = captureExceptionMock.mock.calls[0]!;
      const sentText = JSON.stringify({
        name: sent.name,
        message: sent.message,
        stack: sent.stack,
        cause: sent.cause instanceof Error ? [sent.cause.message, sent.cause.stack] : sent.cause,
        own: { ...sent },
        extra,
      });
      for (const fragment of REQ_3_6_FRAGMENTS) {
        expect(logged, `log of ${String(exception)}`).not.toContain(fragment);
        expect(sentText, `sentry of ${String(exception)}`).not.toContain(fragment);
      }
    }
  });

  it('伏せた後も、機密でない部分（種類・文の残り・原因の文・スタック）は残す', () => {
    fromUnknown(leakyExceptions()[1], {
      requestId: 'req-3',
      tool: 'get_photo',
      logger: realLogger,
    });
    const err = entries()[0]!.err as { type: string; message: string; stack: string };
    expect(err.type).toBe('Error');
    expect(err.message).toContain('fetch failed:');
    expect(err.stack).toContain('tool-errors.test');

    lines = [];
    fromUnknown(leakyExceptions()[5], {
      requestId: 'req-3',
      tool: 'get_photo',
      logger: realLogger,
    });
    // pino の err のシリアライザーは原因の文を後ろにつなぐ
    const withCause = entries()[0]!.err as { message: string };
    expect(withCause.message).toBe('upload failed: PUT [REDACTED]');
  });

  it('名前に機密を持つ例外は、エラーの種類を伏せてログに残す', () => {
    const exception = new Error('boom');
    exception.name = `Leak ${SIGNED_URL}`;
    fromUnknown(exception, { requestId: 'req-4', tool: 'get_photo', logger: realLogger });
    expect(entries()[0]!.errorType).toBe('Unknown');
    for (const fragment of REQ_3_6_FRAGMENTS) {
      expect(output()).not.toContain(fragment);
    }
  });

  it('伏せる処理は元の例外を書き換えない', () => {
    const exception = new Error(`fetch failed: ${SIGNED_URL}`);
    fromUnknown(exception, { requestId: 'req-4', tool: 'get_photo', logger: realLogger });
    expect(exception.message).toBe(`fetch failed: ${SIGNED_URL}`);
  });

  it('ToolErrors.fromUnknown は fromUnknown と同じ', () => {
    const logger = makeLogger();
    expect(
      ToolErrors.fromUnknown(new Error('x'), { requestId: 'r', tool: 'get_project', logger })
    ).toEqual(createToolError('INTERNAL'));
  });
});
