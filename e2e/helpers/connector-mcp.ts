/**
 * @fileoverview connector の窓口（/mcp）とアップロードの受け口を E2E から呼ぶ補助
 *
 * claude-connector タスク9.2。design.md の Testing Strategy（E2E は `oauth-consent-flow.ts` で接続し、
 * JSON-RPC を `/mcp` へ送る）。外部アプリのトークンは `oauth-consent-flow.ts` の同意の流れ
 * （`connectViaConsent`）で得て、この補助に渡す。9.2〜9.7 の E2E が使う。
 *
 * - 要求は `node:http` で画面の配信元（公開の origin。frontend の nginx）へ送る。Playwright の要求は URL の `..` を
 *   正規化し、Host も確かめにくいため。応答の差し替えは用いない
 * - Host は公開の origin のホスト名のまま送る（backend の Host の検査を通る。本番では nginx が同じ値を渡す）
 * - /mcp の 2025 年代の stateless の要求には、SDK が SSE（`text/event-stream` の `message` 1 件）で答える
 *   （tasks.md 1.1 の注記）。JSON と SSE のどちらも 1 件の JSON-RPC の応答として読み、形が崩れていれば失敗させる
 * - アップロード先は、発行の操作（`create_upload_slot`）で得るほかに、発行で作れない状態（期限の後・別の用途）を
 *   作るための DB の試料を用意できる。行の形は発行のサービス（UploadSlotService.issue）と同じで、トークンは
 *   SHA-256 だけを残す
 */

import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { expect } from '@playwright/test';
import { API_BASE_URL } from '../config';
import { getPrismaClient } from '../fixtures/database';
import { headerValues, type HeaderEntry } from './frontend-security-headers';
import { OAUTH_APP_ORIGIN, OAUTH_RESOURCE_URL, OAUTH_TEST_CLIENT } from './oauth-consent-flow';

/** 窓口の経路（compose の `OAUTH_RESOURCE_URL` の経路） */
export const MCP_PATH = new URL(OAUTH_RESOURCE_URL).pathname;

/** 保護されたリソースの情報の経路と URL（RFC 9728 の窓口の経路つきの場所） */
export const PROTECTED_RESOURCE_METADATA_PATH = `/.well-known/oauth-protected-resource${MCP_PATH}`;
export const PROTECTED_RESOURCE_METADATA_URL = `${OAUTH_APP_ORIGIN}${PROTECTED_RESOURCE_METADATA_PATH}`;

/** Claude が今話す 2025 年代のプロトコルの版 */
export const MCP_LEGACY_PROTOCOL_VERSION = '2025-06-18';

/** アップロードの受け口の経路の前置き */
export const CONNECTOR_UPLOAD_PATH_PREFIX = '/connector-uploads';

/** 受領見積書の原本の用途（UploadSlotService の RECEIVED_QUOTATION_UPLOAD_PURPOSE） */
export const RECEIVED_QUOTATION_UPLOAD_PURPOSE = 'received_quotation_original';

/** 発行のサービスと同じアップロード先の期限（5 分） */
export const UPLOAD_SLOT_TTL_MS = 5 * 60 * 1000;

/**
 * backend のコンテナの中の仮置きの場所（docker-compose.test.yml・docker-compose.ci.yml の LOCAL_STORAGE_PATH と、
 * UploadSlotService の stagingKeyOf の `connector-uploads/<slotId>`）。保存先は tmpfs（RAM）なので後片付けで消す
 */
const STAGING_DIR_IN_BACKEND = '/app/storage/connector-uploads';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 公開の origin が返した応答（ヘッダーは届いた順のまま） */
export interface RawResponse {
  readonly status: number;
  readonly headers: HeaderEntry[];
  readonly body: string;
}

/**
 * パスを正規化せずに画面の配信元（公開の origin）へ送り、遷移を追わずに応答を返す。本文は Content-Length を付けて送る。
 * 本文の上限を超えると nginx は本文を読み切る前に応答して接続を閉じうるので、応答を受けた後の送信側の誤り
 * （EPIPE・ECONNRESET）は応答の観測の妨げにしない（backend の本文を読む前の拒否は、残りの本文を読み捨てて接続を閉じない）
 *
 * @param method - HTTP のメソッド
 * @param path - 送るパス（クエリを含めてよい。正規化しない）
 * @param options.headers - 付けるヘッダー（`Host` を渡せば偽の Host も送れる）
 * @param options.body - 本文（文字は UTF-8 で送る）
 */
export function sendToPublicOrigin(
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: string | Buffer } = {}
): Promise<RawResponse> {
  const origin = new URL(OAUTH_APP_ORIGIN);
  const body = typeof options.body === 'string' ? Buffer.from(options.body, 'utf8') : options.body;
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
          body === undefined
            ? options.headers
            : { ...options.headers, 'Content-Length': String(body.length) },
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
    request.end(body);
  });
}

/** 応答のヘッダーがちょうど 1 つあることを主張し、その値を返す */
export function singleHeader(response: RawResponse, name: string): string {
  const values = headerValues(response.headers, name);
  expect(values, `${name} が一つある`).toHaveLength(1);
  return values[0]!;
}

// ============================================================================
// /mcp（JSON-RPC）
// ============================================================================

export interface JsonRpcError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface JsonRpcResponse {
  readonly jsonrpc: '2.0';
  readonly id: number | string | null;
  readonly result?: Record<string, unknown>;
  readonly error?: JsonRpcError;
}

export interface McpToolListEntry {
  readonly name: string;
  readonly title?: string;
  readonly description?: string;
  readonly inputSchema?: Record<string, unknown>;
  readonly annotations?: Record<string, unknown>;
}

export interface McpContentBlock {
  readonly type: string;
  readonly text?: string;
  readonly data?: string;
  readonly mimeType?: string;
}

export interface McpCallToolResult {
  readonly content: readonly McpContentBlock[];
  readonly isError?: boolean;
}

/** 操作のエラーの本文（tool-errors.ts の ConnectorError を JSON にしたもの） */
export interface ConnectorToolErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly retryable: boolean;
    readonly fields?: unknown;
    readonly existingId?: string;
  };
}

/** /mcp への要求の宛先と付けるもの */
export interface McpRequestOptions {
  /** 外部アプリのアクセストークン（無ければ Authorization を付けない） */
  readonly token?: string;
  /** そのまま送る Authorization の値（不正な形を送るとき。`token` より優先する） */
  readonly authorization?: string;
  /** 足すヘッダー（Origin・Host など） */
  readonly headers?: Readonly<Record<string, string>>;
  /** `MCP-Protocol-Version`（既定は 2025 年代の版） */
  readonly protocolVersion?: string;
}

let nextRpcId = 1;

/**
 * 公開の origin の /mcp へ JSON-RPC の本文を 1 つ送る（応答はそのまま返す）
 *
 * @param body - JSON-RPC の本文
 * @param options - トークンと足すヘッダー
 */
export function postMcp(body: object, options: McpRequestOptions = {}): Promise<RawResponse> {
  const authorization =
    options.authorization ?? (options.token === undefined ? undefined : `Bearer ${options.token}`);
  return sendToPublicOrigin('POST', MCP_PATH, {
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': options.protocolVersion ?? MCP_LEGACY_PROTOCOL_VERSION,
      ...(authorization === undefined ? {} : { Authorization: authorization }),
      ...options.headers,
    },
    body: JSON.stringify(body),
  });
}

/**
 * /mcp の応答を JSON-RPC の応答 1 件として読む。
 * SSE（`text/event-stream`）なら `data:` の行がちょうど 1 件であることを主張してから読む
 */
export function parseMcpResponse(response: RawResponse): JsonRpcResponse {
  const contentType = singleHeader(response, 'content-type');
  expect(contentType, '/mcp の応答は JSON か SSE').toMatch(
    /^(?:text\/event-stream|application\/json)(?:;|$)/
  );
  const isEventStream = contentType.startsWith('text/event-stream');
  return JSON.parse(
    isEventStream ? singleSseData(response.body) : response.body
  ) as JsonRpcResponse;
}

/** SSE の本文の `data:` の行がちょうど 1 件であることを確かめ、その値を返す（崩れていれば投げる） */
function singleSseData(body: string): string {
  const dataLines = body
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .filter((line) => line.length > 0);
  if (dataLines.length !== 1) {
    throw new Error(`SSE の message が 1 件でない（${dataLines.length} 件）`);
  }
  return dataLines[0]!;
}

/** HTTP 200 と JSON-RPC の成功を主張し、結果を返す */
function expectRpcResult(step: string, response: RawResponse): Record<string, unknown> {
  expect(response.status, `${step}: ${response.body.slice(0, 300)}`).toBe(200);
  const rpc = parseMcpResponse(response);
  expect(rpc.error, `${step} の JSON-RPC のエラー`).toBeUndefined();
  expect(rpc.result, `${step} の JSON-RPC の結果`).toBeDefined();
  return rpc.result!;
}

/** initialize の本文 */
export function initializeRequestBody(protocolVersion = MCP_LEGACY_PROTOCOL_VERSION): object {
  return {
    jsonrpc: '2.0',
    id: nextRpcId++,
    method: 'initialize',
    params: {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: 'architrack-e2e', version: '0.0.0' },
    },
  };
}

/** tools/list の本文 */
export function listToolsRequestBody(): object {
  return { jsonrpc: '2.0', id: nextRpcId++, method: 'tools/list', params: {} };
}

/** tools/call の本文 */
export function callToolRequestBody(name: string, args: Record<string, unknown> = {}): object {
  return {
    jsonrpc: '2.0',
    id: nextRpcId++,
    method: 'tools/call',
    params: { name, arguments: args },
  };
}

/** initialize を送り、結果（サーバーの情報と能力）を返す */
export async function mcpInitialize(token: string): Promise<Record<string, unknown>> {
  return expectRpcResult('initialize', await postMcp(initializeRequestBody(), { token }));
}

/** tools/list を送り、操作の一覧を返す */
export async function mcpListTools(token: string): Promise<readonly McpToolListEntry[]> {
  const result = expectRpcResult('tools/list', await postMcp(listToolsRequestBody(), { token }));
  expect(Array.isArray(result.tools), 'tools/list の結果に tools の配列がある').toBe(true);
  return result.tools as McpToolListEntry[];
}

/** tools/call を送り、HTTP の応答をそのまま返す（401・403 の step-up などを確かめる） */
export function mcpCallToolRaw(
  token: string,
  name: string,
  args: Record<string, unknown> = {}
): Promise<RawResponse> {
  return postMcp(callToolRequestBody(name, args), { token });
}

/** tools/call を送り、操作の結果を返す（HTTP 200 と JSON-RPC の成功を主張する。操作のエラーは isError で返る） */
export async function mcpCallTool(
  token: string,
  name: string,
  args: Record<string, unknown> = {}
): Promise<McpCallToolResult> {
  const result = expectRpcResult(`tools/call ${name}`, await mcpCallToolRaw(token, name, args));
  return result as unknown as McpCallToolResult;
}

/** 操作の結果の最初の text の塊を JSON として読む（text の塊が無ければ失敗する） */
export function toolResultJson<T>(result: McpCallToolResult): T {
  const text = result.content.find((block) => block.type === 'text')?.text;
  expect(text, '操作の結果に text の塊がある').toBeDefined();
  return JSON.parse(text!) as T;
}

// ============================================================================
// アップロードの受け口（PUT /connector-uploads/:slotId）
// ============================================================================

/**
 * アップロード先の URL（発行の結果の `uploadUrl`）か経路を、公開の origin の経路にする。
 * URL のときは公開の origin であることを主張する
 */
export function uploadPathOf(uploadUrlOrPath: string): string {
  if (uploadUrlOrPath.startsWith('/')) {
    return uploadUrlOrPath;
  }
  const url = new URL(uploadUrlOrPath);
  expect(url.origin, 'アップロード先は公開の origin').toBe(OAUTH_APP_ORIGIN);
  return `${url.pathname}${url.search}`;
}

/**
 * 公開の origin のアップロードの受け口へ PUT する
 *
 * @param uploadUrlOrPath - 発行の結果の `uploadUrl`、または `/connector-uploads/<slotId>` の経路
 * @param options.token - アップロード先のトークン（無ければ Authorization を付けない）
 * @param options.contentType - 本文の種類（無ければ Content-Type を付けない）
 * @param options.body - 本文
 * @param options.headers - 足すヘッダー
 */
export function putConnectorUpload(
  uploadUrlOrPath: string,
  options: {
    token?: string;
    contentType?: string;
    body: Buffer;
    headers?: Record<string, string>;
  }
): Promise<RawResponse> {
  return sendToPublicOrigin('PUT', uploadPathOf(uploadUrlOrPath), {
    headers: {
      ...(options.token === undefined ? {} : { Authorization: `Bearer ${options.token}` }),
      ...(options.contentType === undefined ? {} : { 'Content-Type': options.contentType }),
      ...options.headers,
    },
    body: options.body,
  });
}

/** DB の試料で用意したアップロード先 */
export interface UploadSlotFixture {
  readonly slotId: string;
  /** トークンの原文（DB には SHA-256 だけを残す） */
  readonly token: string;
  /** 受け口の経路（`/connector-uploads/<slotId>`） */
  readonly path: string;
}

/**
 * 発行のサービスと同じ形のアップロード先を DB に用意する（発行の操作で作れない状態を作るため）
 *
 * 後片付けは呼び出し側が、返した `slotId` の行と仮置きのファイル（`removeStagedUploadFiles`）を消す。
 *
 * @param input.userId - 発行した利用者
 * @param input.projectId - 案件
 * @param input.clientId - 外部アプリ（既定は試験の環境の外部アプリ）
 * @param input.purpose - 用途（既定は受領見積書の原本）
 * @param input.issuedAt - 発行の日時（既定は今）
 * @param input.expiresAt - 期限（既定は発行から 5 分）
 */
export async function createUploadSlotFixture(input: {
  userId: string;
  projectId: string;
  clientId?: string;
  purpose?: string;
  fileName?: string;
  contentType?: string;
  issuedAt?: Date;
  expiresAt?: Date;
}): Promise<UploadSlotFixture> {
  const token = randomBytes(32).toString('base64url');
  const issuedAt = input.issuedAt ?? new Date();
  const slot = await getPrismaClient().connectorUploadSlot.create({
    data: {
      tokenHash: createHash('sha256').update(token).digest('hex'),
      userId: input.userId,
      clientId: input.clientId ?? OAUTH_TEST_CLIENT.clientId,
      projectId: input.projectId,
      purpose: input.purpose ?? RECEIVED_QUOTATION_UPLOAD_PURPOSE,
      fileName: input.fileName ?? 'quotation.pdf',
      contentType: input.contentType ?? 'application/pdf',
      issuedAt,
      expiresAt: input.expiresAt ?? new Date(issuedAt.getTime() + UPLOAD_SLOT_TTL_MS),
    },
    select: { id: true },
  });
  return { slotId: slot.id, token, path: `${CONNECTOR_UPLOAD_PATH_PREFIX}/${slot.id}` };
}

/**
 * 上げた仮置きのファイルを、backend のコンテナの中で消す（行だけを消すと試験の環境の tmpfs に溜まり続ける）。
 * コンテナは API_BASE_URL のポートを公開しているもの（試験の環境は architrack-backend-test、CI は architrack-backend）。
 * 見つからない・消せないときは失敗させる（溜まり続けるのを黙って見逃さない）
 */
export function removeStagedUploadFiles(slotIds: readonly string[]): void {
  if (slotIds.length === 0) return;
  const port = new URL(API_BASE_URL).port || '80';
  const containers = execFileSync(
    'docker',
    ['ps', '--filter', `publish=${port}`, '--format', '{{.Names}}'],
    { encoding: 'utf8' }
  )
    .split('\n')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  if (containers.length !== 1) {
    throw new Error(
      `ポート ${port} を公開する backend のコンテナが 1 つに定まりません: ${JSON.stringify(containers)}`
    );
  }
  const paths = slotIds.map((slotId) => {
    if (!UUID_PATTERN.test(slotId)) {
      throw new Error(`アップロード先の識別子の形が違います: ${slotId}`);
    }
    return `${STAGING_DIR_IN_BACKEND}/${slotId}`;
  });
  execFileSync('docker', ['exec', containers[0]!, 'rm', '-f', '--', ...paths]);
}
