/**
 * @fileoverview アプリケーションログとエラー監視の伏せ字の検証（user-authentication タスク82）
 *
 * Requirements (user-authentication):
 * - REQ-52.1: 文の中の URL のクエリの機密の値を伏せる
 * - REQ-52.2: 接続先のパスワードを伏せる
 * - REQ-52.3: JWT の形の値を伏せる
 * - REQ-52.4: 1回限りのアップロード先の識別子を伏せる
 * - REQ-52.5: 認証情報を表すキーの値を伏せる
 * - REQ-52.6: ログとエラー監視の両方に適用する
 * - REQ-52.7: 原因の調査に使う情報を残す
 * - REQ-52.8: 失敗と長すぎる文は全体を伏せる
 *
 * @requirement user-authentication/REQ-52.1
 * @requirement user-authentication/REQ-52.2
 * @requirement user-authentication/REQ-52.3
 * @requirement user-authentication/REQ-52.4
 * @requirement user-authentication/REQ-52.5
 * @requirement user-authentication/REQ-52.6
 * @requirement user-authentication/REQ-52.7
 * @requirement user-authentication/REQ-52.8
 *
 * 共通の設定（vitest.setup.ts）はロガーをモックに置き換えるため、本物の設定を読み、
 * メモリへ書く pino で実際の出力を確かめる。
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import pino from 'pino';
import {
  MAX_SCANNED_TEXT_LENGTH,
  redactSensitiveText,
  redactUrlQuery,
} from '../../../utils/url-query-redaction.js';
import { scrubSentryBreadcrumb, scrubSentryEvent } from '../../../utils/sentry.js';

const SECRET = 'S3cretValue9xyz';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.c2lnbmF0dXJlMTIzNDU2';
const UUID = '0b6c2a1e-1111-4222-8333-444455556666';

describe('redactSensitiveText の認証情報', () => {
  it.each([
    [
      '署名つき URL',
      `GET https://acc.example.com/b/k.pdf?X-Amz-Credential=${SECRET}&X-Amz-Signature=${SECRET} failed`,
      'GET https://acc.example.com/b/k.pdf?X-Amz-Credential=[REDACTED]&X-Amz-Signature=[REDACTED] failed',
    ],
    [
      'URL のクエリのトークン・パスワード・鍵・署名',
      `/x?token=${SECRET}&password=${SECRET}&key=${SECRET}&signature=${SECRET}&page=2`,
      '/x?token=[REDACTED]&password=[REDACTED]&key=[REDACTED]&signature=[REDACTED]&page=2',
    ],
    ['token=', `bad request token=${SECRET}`, 'bad request token=[REDACTED]'],
    ['password=', `password=${SECRET}`, 'password=[REDACTED]'],
    ['api_key=', `api_key=${SECRET}`, 'api_key=[REDACTED]'],
    ['キー: 値', `db_password: ${SECRET}`, 'db_password: [REDACTED]'],
    ['JSON', `{"sessionToken":"${SECRET}","a":1}`, '{"sessionToken":"[REDACTED]","a":1}'],
    ['裸の JWT', `invalid ${JWT} given`, 'invalid [REDACTED] given'],
    [
      'アップロード先',
      `PUT https://example.com/connector-uploads/${UUID} failed`,
      'PUT https://example.com/connector-uploads/[REDACTED] failed',
    ],
    [
      'DB の接続文字列',
      `connect postgresql://user:${SECRET}@db:5432/x refused`,
      'connect postgresql://user:[REDACTED]@db:5432/x refused',
    ],
    [
      'キャッシュ基盤の接続文字列',
      `redis://:p@${SECRET}@cache:6379`,
      'redis://:[REDACTED]@cache:6379',
    ],
  ])('%s の値だけを伏せる', (_name, input, expected) => {
    expect(redactSensitiveText(input)).toBe(expected);
  });

  it('調査に使う情報は残す', () => {
    const text = [
      `PrismaClientKnownRequestError code=P2002 project ${UUID}`,
      'GET https://api.example.com:8443/api/projects?page=2&sort=name failed ECONNREFUSED',
      '    at handler (file:///app/dist/routes/a.js:12:5)',
      'connect postgresql://db:5432/x as admin@example.com',
    ].join('\n');
    expect(redactSensitiveText(text)).toBe(text);
  });

  it.each([
    `eyJ-`.repeat(16000),
    `?a=`.repeat(21000),
    `a://b:`.repeat(10000),
    `token=`.repeat(10000),
    `/connector-uploads/`.repeat(3000),
  ])('上限の長さに近い敵対的な文を時間内に処理する', (text) => {
    expect(text.length).toBeLessThanOrEqual(MAX_SCANNED_TEXT_LENGTH);
    const startedAt = performance.now();
    redactSensitiveText(text);
    expect(performance.now() - startedAt).toBeLessThan(2000);
  });

  it('上限を超える文は全体を伏せる', () => {
    expect(redactSensitiveText('a'.repeat(MAX_SCANNED_TEXT_LENGTH + 1))).toBe('[REDACTED]');
  });

  it('アクセスログの URL のアップロード先の識別子を伏せる', () => {
    expect(redactUrlQuery(`/connector-uploads/${UUID}`)).toBe('/connector-uploads/[REDACTED]');
    expect(redactUrlQuery(`/connector-uploads/${UUID}?page=1`)).toBe(
      '/connector-uploads/[REDACTED]?page=1'
    );
  });
});

describe('ロガーの付帯する項目', () => {
  let actual: typeof import('../../../utils/logger.js');
  let lines: string[];
  let log: pino.Logger;

  const output = (): string => lines.join('');
  const entry = (): Record<string, unknown> =>
    JSON.parse(lines[lines.length - 1]!) as Record<string, unknown>;

  beforeAll(async () => {
    actual = await vi.importActual<typeof import('../../../utils/logger.js')>(
      '../../../utils/logger.js'
    );
  });

  beforeEach(() => {
    lines = [];
    log = pino(
      {
        redact: actual.loggerRedaction,
        serializers: actual.loggerSerializers,
        hooks: actual.loggerHooks,
      },
      { write: (chunk: string) => lines.push(chunk) }
    );
  });

  it('エラー以外の項目の文字列を深さを問わず伏せる', () => {
    log.warn(
      {
        url: `https://a.example/x?token=${SECRET}`,
        detail: { list: [`password=${SECRET}`], jwt: JWT },
      },
      'x'
    );
    expect(output()).not.toContain(SECRET);
    expect(output()).not.toContain(JWT);
  });

  it('識別子・code・state・数値・日時は残す', () => {
    const at = new Date('2026-12-25T00:00:00.000Z');
    log.info({ projectId: UUID, code: 'P2002', state: 'active', count: 3, at }, 'x');
    expect(entry()).toMatchObject({
      projectId: UUID,
      code: 'P2002',
      state: 'active',
      count: 3,
      at: at.toISOString(),
    });
  });

  it('文の後の差し込みの引数も伏せる', () => {
    log.info('failed %s', `token=${SECRET}`);
    expect(output()).not.toContain(SECRET);
  });
});

describe('エラー監視の付帯の情報', () => {
  it('extra と contexts の文字列を伏せる', () => {
    const event = scrubSentryEvent({
      extra: { url: `https://a.example/x?signature=${SECRET}`, requestId: UUID },
      contexts: { job: { connection: `redis://:${SECRET}@cache:6379` } },
    });
    expect(JSON.stringify(event)).not.toContain(SECRET);
    expect(event.extra).toMatchObject({ requestId: UUID });
  });

  it('breadcrumb の data の文字列を伏せる', () => {
    const breadcrumb = scrubSentryBreadcrumb({
      data: { reason: `password=${SECRET}`, status_code: 500 },
    });
    expect(JSON.stringify(breadcrumb)).not.toContain(SECRET);
    expect(breadcrumb.data).toMatchObject({ status_code: 500 });
  });
});
