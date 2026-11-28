/**
 * @fileoverview 公開オリジンから connector の窓口（/mcp）と保護されたリソースの情報へ届く中継の E2E テスト
 *
 * claude-connector タスク3.3。design.md の File Structure Plan（`frontend/nginx.conf` の location）と
 * Security Considerations（DNS rebinding）。試験環境の実際の nginx と backend へ要求し、中継の設定そのものを観測する。
 *
 * Requirements coverage (claude-connector):
 * - REQ-1.1: 外部アプリ用の窓口を一つの URL（公開オリジンの /mcp）で公開する
 * - REQ-1.2: 窓口の URL の保護されたリソースの情報を、認証を求めずに公開オリジンで返す
 *
 * 観測の方針:
 * - 応答の差し替えは用いない。
 * - `node:http` で送る。Playwright の要求は URL の `..` を正規化し、Host の偽装も確かめにくいため。
 * - 窓口へ届いたことは、backend の認証の 401（保護されたリソースの情報の場所つき）で確かめる。
 *   backend は Host の検査を認証より前に行うので、この 401 は公開のホスト名が backend へ渡ったことも示す。
 *   トークンを使う操作の呼び出しはタスク9.2 の E2E が確かめる。
 */

import { test, expect } from '@playwright/test';
import http from 'node:http';
import { FRONTEND_BASE_URL } from '../../config';
import {
  expectSecurityHeaders,
  expectServerWithoutVersion,
  headerValues,
  type HeaderEntry,
} from '../../helpers/frontend-security-headers';

const APP_ORIGIN = new URL(FRONTEND_BASE_URL).origin;
const MCP_PATH = '/mcp';
const METADATA_PATH = '/.well-known/oauth-protected-resource/mcp';
const RESOURCE_URL = `${APP_ORIGIN}${MCP_PATH}`;
const METADATA_URL = `${APP_ORIGIN}${METADATA_PATH}`;

/** design の /mcp の本文の上限（nginx の `client_max_body_size 4m`、backend の 4 MiB と同じ） */
const MCP_BODY_LIMIT_BYTES = 4 * 1024 * 1024;
/** nginx の既定の本文の上限（1MB）を超え、窓口の上限（4MB）に収まる大きさ */
const MCP_BODY_WITHIN_LIMIT_BYTES = 3 * 1024 * 1024;
/** 保護されたリソースの情報の経路の本文の上限（1KB）を超える大きさ */
const METADATA_OVERSIZED_BODY_BYTES = 2 * 1024;

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
};

interface RawResponse {
  status: number;
  headers: HeaderEntry[];
  body: string;
}

/**
 * パスを正規化せずに画面の配信元へ送り、遷移を追わずに応答を返す。本文は Content-Length を付けて送る。
 * 本文の上限を超えると nginx は本文を読み切る前に応答して接続を閉じうるので、応答を受けた後の
 * 送信側の誤り（EPIPE・ECONNRESET）は応答の観測の妨げにしない
 */
function send(
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: string } = {}
): Promise<RawResponse> {
  const origin = new URL(APP_ORIGIN);
  return new Promise((resolve, reject) => {
    let responded = false;
    const request = http.request(
      {
        hostname: origin.hostname,
        port: origin.port,
        method,
        path,
        // 本文の大きさを明示する（node:http は GET の本文に Content-Length も chunked も付けない）
        headers:
          options.body === undefined
            ? options.headers
            : { ...options.headers, 'Content-Length': String(Buffer.byteLength(options.body)) },
      },
      (response) => {
        responded = true;
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => {
          const headers: HeaderEntry[] = [];
          for (let i = 0; i < response.rawHeaders.length; i += 2) {
            headers.push({ name: response.rawHeaders[i]!, value: response.rawHeaders[i + 1]! });
          }
          resolve({
            status: response.statusCode ?? 0,
            headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    request.on('error', (error) => {
      if (!responded) reject(error);
    });
    request.end(options.body);
  });
}

function header(response: RawResponse, name: string): string {
  const values = headerValues(response.headers, name);
  expect(values, `${name} が一つある`).toHaveLength(1);
  return values[0]!;
}

/** 指定の大きさ（バイト）ちょうどの JSON-RPC の要求の本文 */
function jsonRpcBodyOfSize(bytes: number): string {
  const base = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
  const prefix = `{"padding":"`;
  const suffix = `",${base.slice(1)}`;
  const body = `${prefix}${'a'.repeat(bytes - prefix.length - suffix.length)}${suffix}`;
  expect(Buffer.byteLength(body), '本文の大きさ').toBe(bytes);
  return body;
}

/** 窓口の認証の 401 を backend が返したこと（保護されたリソースの情報の場所が公開オリジンで示される） */
function expectMcpUnauthorized(response: RawResponse, label: string): void {
  expect(response.status, label).toBe(401);
  expect(header(response, 'www-authenticate'), label).toContain(
    `resource_metadata="${METADATA_URL}"`
  );
}

/** nginx が本文の上限で返す JSON の 413（backend へ渡さない） */
function expectProxyPayloadTooLarge(response: RawResponse, label: string, detail: string): void {
  expect(response.status, label).toBe(413);
  expect(header(response, 'content-type'), label).toContain('application/json');
  expect(JSON.parse(response.body), label).toMatchObject({
    status: 413,
    code: 'PAYLOAD_TOO_LARGE',
    detail,
  });
  expectServerWithoutVersion(response.headers, label);
}

test.describe('公開オリジンから connector の窓口への中継（claude-connector 3.3）', () => {
  /** @requirement claude-connector/REQ-1.2 */
  test('保護されたリソースの情報が認証なしで公開オリジンの値で返り、偽の Host と転送ヘッダーで変わらない', async () => {
    const expected = {
      resource: RESOURCE_URL,
      authorization_servers: [APP_ORIGIN],
      scopes_supported: ['read', 'write'],
      bearer_methods_supported: ['header'],
    };

    const plain = await send('GET', METADATA_PATH);
    expect(plain.status).toBe(200);
    expect(header(plain, 'content-type')).toContain('application/json');
    expect(JSON.parse(plain.body)).toMatchObject(expected);
    expectSecurityHeaders(plain.headers, METADATA_PATH);
    expectServerWithoutVersion(plain.headers, METADATA_PATH);

    const forged = await send('GET', METADATA_PATH, {
      headers: {
        Host: 'attacker.example',
        'X-Forwarded-Host': 'attacker.example',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Port': '8443',
        'X-Forwarded-Prefix': '/evil',
        Forwarded: 'host=attacker.example;proto=https',
      },
    });
    expect(forged.status).toBe(200);
    expect(JSON.parse(forged.body)).toMatchObject(expected);
    expect(forged.body).not.toContain('attacker.example');
  });

  /** @requirement claude-connector/REQ-1.1 */
  test('窓口の要求が公開のホスト名のまま backend へ届き、別のホスト名の要求は backend の Host の検査で拒まれる', async () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });

    const plain = await send('POST', MCP_PATH, { headers: JSON_HEADERS, body });
    expectMcpUnauthorized(plain, 'POST /mcp');
    expectSecurityHeaders(plain.headers, 'POST /mcp');
    expectServerWithoutVersion(plain.headers, 'POST /mcp');

    // 画面の配信元と同じ Origin（ブラウザからの要求）も Origin の検査を通る
    const sameOrigin = await send('POST', MCP_PATH, {
      headers: { ...JSON_HEADERS, Origin: APP_ORIGIN },
      body,
    });
    expectMcpUnauthorized(sameOrigin, 'POST /mcp（同じ Origin）');

    // DNS rebinding：nginx は受けた Host を渡すので、公開のホスト名でない Host は backend が 403 で拒む
    const rebinding = await send('POST', MCP_PATH, {
      headers: { ...JSON_HEADERS, Host: 'attacker.example' },
      body,
    });
    expect(rebinding.status).toBe(403);
    expect(headerValues(rebinding.headers, 'www-authenticate')).toEqual([]);
  });

  /** @requirement claude-connector/REQ-1.1 */
  test('窓口の本文は 4MB まで backend へ届き、超えると backend へ渡さず JSON の 413 を返す', async () => {
    const within = await send('POST', MCP_PATH, {
      headers: JSON_HEADERS,
      body: jsonRpcBodyOfSize(MCP_BODY_WITHIN_LIMIT_BYTES),
    });
    expectMcpUnauthorized(within, '3MB の本文');

    const oversized = await send('POST', MCP_PATH, {
      headers: JSON_HEADERS,
      body: jsonRpcBodyOfSize(MCP_BODY_LIMIT_BYTES + 1),
    });
    expectProxyPayloadTooLarge(
      oversized,
      '4MB を超える本文',
      '要求の本文が上限（4MB）を超えています'
    );
  });

  /** @requirement claude-connector/REQ-1.2 */
  test('保護されたリソースの情報の経路は本文を受けず、上限を超えると backend へ渡さず JSON の 413 を返す', async () => {
    const oversized = await send('GET', METADATA_PATH, {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ padding: 'a'.repeat(METADATA_OVERSIZED_BODY_BYTES) }),
    });
    expectProxyPayloadTooLarge(
      oversized,
      '保護されたリソースの情報への本文',
      '要求の本文が上限（1KB）を超えています'
    );
  });

  /**
   * @requirement claude-connector/REQ-1.1
   * @requirement claude-connector/REQ-1.2
   */
  test('正規化で窓口と保護されたリソースの情報に入るパスを、元の形のまま backend へ渡さない', async () => {
    for (const [method, path] of [
      ['POST', '/docs/../mcp'],
      ['POST', '/health/../mcp'],
      ['POST', '/%6dcp'],
      ['POST', '//mcp'],
      ['POST', '/mcp/../mcp'],
      ['POST', '/api/%2e%2e/mcp'],
      ['GET', `/docs/..${METADATA_PATH}`],
      ['GET', '/.well-known/oauth-protected-resource/%6dcp'],
      ['GET', `/${METADATA_PATH}`],
    ] as const) {
      const response = await send(method, path, {
        headers: method === 'POST' ? JSON_HEADERS : undefined,
        body: method === 'POST' ? '{}' : undefined,
      });
      expect(response.status, `${method} ${path}`).toBe(400);
    }

    // クエリの値は検査の対象にしない（`..` を含むクエリでも窓口へ届く）
    const query = await send('GET', `${METADATA_PATH}?x=a/../b`);
    expect(query.status).toBe(200);
    expect(JSON.parse(query.body)).toMatchObject({ resource: RESOURCE_URL });
  });

  /**
   * @requirement claude-connector/REQ-1.1
   * @requirement claude-connector/REQ-1.2
   */
  test('窓口と保護されたリソースの情報の他のパスは中継せず、SPA の配信が変わらない', async () => {
    const index = await send('GET', '/');
    expect(index.status).toBe(200);
    expect(header(index, 'content-type')).toContain('text/html');

    for (const path of [
      '/mcp/',
      '/mcp/extra',
      '/mcpx',
      '/.well-known/oauth-protected-resource',
      `${METADATA_PATH}/`,
      `${METADATA_PATH}/extra`,
    ]) {
      const response = await send('GET', path);
      expect(response.status, path).toBe(200);
      expect(header(response, 'content-type'), path).toContain('text/html');
      expect(response.body, `${path} が SPA の index.html である`).toBe(index.body);
      expectSecurityHeaders(response.headers, path);
    }
  });
});
