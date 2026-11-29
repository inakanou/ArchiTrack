/**
 * @fileoverview 統合の試験で /mcp に JSON-RPC を送る手助け（claude-connector タスク 3.2）
 *
 * - 既存の同意の流れ（認可の開始 → 同意の API の 2FA と承認 → 再開 → 認可コードの交換）を app.ts で通し、
 *   外部アプリのアクセストークンを得る。範囲（読み取りだけ・読み取りと書き込み）は承認で選ぶ
 * - /mcp に initialize・tools/list・tools/call を送り、応答を読む。2025 年代の stateless の要求には SDK が
 *   SSE（`text/event-stream` の `message` 1 件）で答え、2026-07-28 の要求には JSON で答える（tasks.md 1.1 の注記）。
 *   どちらも 1 件の JSON-RPC の応答として読み、SSE の形が崩れていれば落とす
 * - Host の検査（公開のホスト名）を通すため、既定で資源の URL のホストを `Host` に置く（本番では nginx が置く）
 *
 * 3.x・7・9.1 の統合の試験が使う。操作のタスク（4〜6）は使わない。
 */

import { createHash, randomBytes, randomUUID } from 'crypto';
import type { Express } from 'express';
import { authenticator } from 'otplib';
import request from 'supertest';
import type { ConnectorDeps } from '../../connector/mount-connector.js';
import {
  UploadSlotService,
  createLazyUploadSlotStorage,
} from '../../connector/upload/upload-slot.service.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import redis from '../../redis.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { getStorageProvider } from '../../storage/index.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import { createTestUser } from './test-user-factory.js';

/** Claude が今話す 2025 年代のプロトコルの版 */
export const MCP_LEGACY_PROTOCOL_VERSION = '2025-06-18';

export const MCP_PATH = '/mcp';

/** 同意の流れを通す外部アプリ（`OAUTH_ALLOWED_CLIENTS` の 1 件と同じ値） */
export interface ConnectorTestClient {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  /** `OAUTH_RESOURCE_URL` */
  readonly resourceUrl: string;
}

/** 同意する利用者（2FA 登録済み、外部アプリの接続の権限つき） */
export interface ConsentingUser {
  readonly id: string;
  readonly email: string;
  readonly twoFactorSecret: string;
  /** 画面用のアクセストークン */
  readonly screenToken: string;
  readonly roleId: string;
}

export interface ExternalAppTokens {
  readonly accessToken: string;
  readonly refreshToken: string | undefined;
}

/** 同意の流れの手掛かり（app.ts の CSRF と画面の origin） */
export interface ConsentFlowContext {
  readonly app: Express;
  readonly prisma: PrismaClient;
  readonly client: ConnectorTestClient;
  readonly csrfToken: string;
  readonly frontendOrigin: string;
}

/** 試験が作ったものの控え（後始末に渡す） */
export interface ConnectorTestRecords {
  readonly userIds: string[];
  readonly roleIds: string[];
  readonly flowUids: Set<string>;
}

export function createConnectorTestRecords(): ConnectorTestRecords {
  return { userIds: [], roleIds: [], flowUids: new Set() };
}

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

export interface McpCallToolResult {
  readonly content: ReadonlyArray<{ readonly type: string; readonly text?: string }>;
  readonly isError?: boolean;
}

/** 応答の Path に従って Cookie を送る入れ物（同意の API の Cookie は同意の URL の下だけに届く） */
class PathCookieJar {
  private readonly cookies = new Map<string, { value: string; path: string }>();

  store(lines: string[] | string | undefined): void {
    const list = lines === undefined ? [] : Array.isArray(lines) ? lines : [lines];
    for (const line of list) {
      const [pair = '', ...attributes] = line.split(';');
      const separator = pair.indexOf('=');
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      const pathAttribute = attributes
        .map((attribute) => attribute.trim())
        .find((attribute) => attribute.toLowerCase().startsWith('path='));
      const path = pathAttribute?.slice('path='.length) ?? '/';
      if (value === '' || /expires=Thu, 01 Jan 1970/i.test(line)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, { value, path });
      }
    }
  }

  header(requestPath: string): string {
    return [...this.cookies]
      .filter(
        ([, { path }]) => path === '/' || requestPath === path || requestPath.startsWith(`${path}/`)
      )
      .map(([name, { value }]) => `${name}=${value}`)
      .join('; ');
  }
}

function failure(step: string, response: request.Response): Error {
  return new Error(`${step} failed: ${response.status} ${response.text.slice(0, 300)}`);
}

/**
 * 2FA 登録済みで、外部アプリの接続の権限（と追加の権限）を持つ利用者を作る
 *
 * @param prisma - Prisma クライアント
 * @param records - 後始末の控え
 * @param extraPermissions - 追加で与える権限（`resource:action`）
 */
export async function createConsentingUser(
  prisma: PrismaClient,
  records: ConnectorTestRecords,
  extraPermissions: readonly string[] = []
): Promise<ConsentingUser> {
  const { default: tokenService } = await import('../../services/token.service.js');
  const twoFactorSecret = authenticator.generateSecret();
  const id = randomUUID();
  const email = `connector-mcp-${id}@example.test`;
  await createTestUser(
    prisma,
    { id, email, displayName: 'Connector MCP', passwordHash: 'not-used' },
    { twoFactor: { secret: twoFactorSecret } }
  );
  records.userIds.push(id);
  const role = await prisma.role.create({
    data: { name: `connector-mcp-${randomUUID()}`, description: 'connector-mcp' },
  });
  records.roleIds.push(role.id);
  for (const name of ['external_app:connect', ...extraPermissions]) {
    const [resource = '', action = ''] = name.split(':');
    const permission = await prisma.permission.findUniqueOrThrow({
      where: { resource_action: { resource, action } },
    });
    await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
  }
  await prisma.userRole.create({ data: { userId: id, roleId: role.id } });
  const screenToken = await tokenService.generateAccessToken({
    userId: id,
    email,
    roles: [],
    accessTokenGeneration: 0,
  });
  return { id, email, twoFactorSecret, screenToken, roleId: role.id };
}

/**
 * 既存の同意の流れを app.ts で通し、外部アプリのトークンを得る
 *
 * @param ctx - 同意の流れの手掛かり
 * @param records - 後始末の控え（申し込みの ID を足す）
 * @param user - 同意する利用者
 * @param scopes - 承認で選ぶ範囲（読み取りは必須）
 */
export async function connectExternalApp(
  ctx: ConsentFlowContext,
  records: ConnectorTestRecords,
  user: ConsentingUser,
  scopes: readonly ('read' | 'write')[]
): Promise<ExternalAppTokens> {
  const { app, prisma, client } = ctx;
  const jar = new PathCookieJar();
  const verifier = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({
    client_id: client.clientId,
    response_type: 'code',
    redirect_uri: client.redirectUri,
    resource: client.resourceUrl,
    scope: 'offline_access read write',
    state: `state-${randomUUID()}`,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });
  const started = await request(app).get(`/oauth/authorize?${query.toString()}`).redirects(0);
  if (started.status !== 303) {
    throw failure('authorize', started);
  }
  jar.store(started.headers['set-cookie']);
  const uid = String(started.headers.location).split('/').pop() ?? '';
  records.flowUids.add(uid);

  const consentCall = (action: string, body?: object): request.Test => {
    const path = `/oauth/interaction/${uid}/${action}`;
    const cookies = [jar.header(path)];
    if (body === undefined) {
      return request(app)
        .get(path)
        .set('Authorization', `Bearer ${user.screenToken}`)
        .set('Cookie', cookies.filter((part) => part !== '').join('; '));
    }
    cookies.push(`csrf-token=${ctx.csrfToken}`);
    return request(app)
      .post(path)
      .set('Authorization', `Bearer ${user.screenToken}`)
      .set('Cookie', cookies.filter((part) => part !== '').join('; '))
      .set('Origin', ctx.frontendOrigin)
      .set('X-CSRF-Token', ctx.csrfToken)
      .send(body);
  };

  const details = await consentCall('details');
  if (details.status !== 200) {
    throw failure('consent details', details);
  }
  // 30 秒以内の同じコードの再利用の拒否に当たらないよう、最後に使った時間ステップを戻す
  await prisma.user.update({ where: { id: user.id }, data: { twoFactorLastUsedStep: null } });
  const verified = await consentCall('second-factor', {
    type: 'totp',
    code: authenticator.generate(user.twoFactorSecret),
  });
  if (verified.status !== 204) {
    throw failure('consent second factor', verified);
  }
  const approved = await consentCall('approve', { scopes });
  if (approved.status !== 200) {
    throw failure('consent approve', approved);
  }

  const resumePath = new URL(approved.body.redirectTo as string).pathname;
  const resumed = await request(app)
    .get(resumePath)
    .set('Cookie', jar.header(resumePath))
    .redirects(0);
  if (resumed.status !== 303) {
    throw failure('authorize resume', resumed);
  }
  const code = new URL(String(resumed.headers.location)).searchParams.get('code') ?? '';
  const tokens = await request(app).post('/oauth/token').type('form').send({
    grant_type: 'authorization_code',
    code,
    redirect_uri: client.redirectUri,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    code_verifier: verifier,
    resource: client.resourceUrl,
  });
  if (tokens.status !== 200) {
    throw failure('token exchange', tokens);
  }
  return {
    accessToken: tokens.body.access_token as string,
    refreshToken: tokens.body.refresh_token as string | undefined,
  };
}

/** /mcp への要求の宛先 */
export interface McpTarget {
  readonly app: Express;
  /** 外部アプリのアクセストークン（無ければ Authorization を付けない） */
  readonly token?: string;
  /** `Host`（既定は資源の URL のホストを呼ぶ側が渡す） */
  readonly host: string;
  /** 足すヘッダー（Origin など） */
  readonly headers?: Readonly<Record<string, string>>;
  /** `MCP-Protocol-Version`（既定は 2025 年代の版） */
  readonly protocolVersion?: string;
}

let nextRpcId = 1;

/**
 * /mcp に JSON-RPC の本文を 1 つ送る（応答はそのまま返す）
 */
export function postMcp(target: McpTarget, body: object): request.Test {
  let call = request(target.app)
    .post(MCP_PATH)
    .set('Host', target.host)
    .set('Content-Type', 'application/json')
    .set('Accept', 'application/json, text/event-stream')
    .set('MCP-Protocol-Version', target.protocolVersion ?? MCP_LEGACY_PROTOCOL_VERSION);
  if (target.token !== undefined) {
    call = call.set('Authorization', `Bearer ${target.token}`);
  }
  for (const [name, value] of Object.entries(target.headers ?? {})) {
    call = call.set(name, value);
  }
  return call.send(JSON.stringify(body));
}

/**
 * /mcp の応答を JSON-RPC の応答 1 件として読む。
 * SSE（`text/event-stream`）なら `data:` の行がちょうど 1 件であることを確かめてから読む
 *
 * @throws {Error} 形が崩れているとき（SDK の版を上げて符号化が変われば落ちる）
 */
export function parseMcpResponse(response: request.Response): JsonRpcResponse {
  const contentType = String(response.headers['content-type'] ?? '');
  if (contentType.includes('text/event-stream')) {
    const dataLines = response.text
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).trim())
      .filter((line) => line.length > 0);
    if (dataLines.length !== 1) {
      throw new Error(`expected exactly one SSE message, got ${dataLines.length}`);
    }
    return JSON.parse(dataLines[0] ?? '') as JsonRpcResponse;
  }
  if (contentType.includes('application/json')) {
    return JSON.parse(response.text) as JsonRpcResponse;
  }
  throw new Error(`unexpected MCP response content type: ${contentType || '(none)'}`);
}

function expectOk(step: string, response: request.Response): JsonRpcResponse {
  if (response.status !== 200) {
    throw failure(step, response);
  }
  const rpc = parseMcpResponse(response);
  if (rpc.error !== undefined) {
    throw new Error(`${step} returned JSON-RPC error ${rpc.error.code}: ${rpc.error.message}`);
  }
  return rpc;
}

/** initialize を送り、結果（サーバーの情報と能力）を返す */
export async function mcpInitialize(target: McpTarget): Promise<Record<string, unknown>> {
  const response = await postMcp(target, {
    jsonrpc: '2.0',
    id: nextRpcId++,
    method: 'initialize',
    params: {
      protocolVersion: target.protocolVersion ?? MCP_LEGACY_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'architrack-integration-test', version: '0.0.0' },
    },
  });
  return expectOk('initialize', response).result ?? {};
}

/** tools/list を送り、操作の一覧を返す */
export async function mcpListTools(target: McpTarget): Promise<readonly McpToolListEntry[]> {
  const response = await postMcp(target, {
    jsonrpc: '2.0',
    id: nextRpcId++,
    method: 'tools/list',
    params: {},
  });
  const result = expectOk('tools/list', response).result ?? {};
  return (result.tools ?? []) as McpToolListEntry[];
}

/** tools/call を送り、HTTP の応答をそのまま返す（403 の step-up などを確かめる） */
export function mcpCallToolRaw(
  target: McpTarget,
  name: string,
  args: Record<string, unknown> = {}
): request.Test {
  return postMcp(target, {
    jsonrpc: '2.0',
    id: nextRpcId++,
    method: 'tools/call',
    params: { name, arguments: args },
  });
}

/** tools/call を送り、操作の結果を返す（HTTP 200 と JSON-RPC の成功を求める） */
export async function mcpCallTool(
  target: McpTarget,
  name: string,
  args: Record<string, unknown> = {}
): Promise<McpCallToolResult> {
  const response = await mcpCallToolRaw(target, name, args);
  return expectOk(`tools/call ${name}`, response).result as unknown as McpCallToolResult;
}

/**
 * 試験が作った利用者・接続・認可サーバーの行・監査ログ・Redis の鍵を消す
 *
 * @param prisma - Prisma クライアント
 * @param clientIds - 試験の外部アプリの ID
 * @param records - 試験の控え
 */
export async function cleanupConnectorTestData(
  prisma: PrismaClient,
  clientIds: readonly string[],
  records: ConnectorTestRecords
): Promise<void> {
  const { userIds, roleIds, flowUids } = records;
  await prisma.externalAppConnection.deleteMany({ where: { clientId: { in: [...clientIds] } } });
  for (const clientId of clientIds) {
    await prisma.oAuthStoreRecord.deleteMany({
      where: { payload: { path: ['clientId'], equals: clientId } },
    });
    await prisma.oAuthStoreRecord.deleteMany({
      where: { payload: { path: ['params', 'client_id'], equals: clientId } },
    });
  }
  if (userIds.length > 0) {
    await prisma.oAuthStoreRecord.deleteMany({
      where: {
        kind: 'Session',
        OR: userIds.map((id) => ({ payload: { path: ['accountId'], equals: id } })),
      },
    });
  }
  await deleteAuditLogsWithArchivePermission(prisma, { targetId: { in: userIds } });
  await deleteAuditLogsWithArchivePermission(prisma, { actorId: { in: userIds } });
  await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.rolePermission.deleteMany({ where: { roleId: { in: roleIds } } });
  await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });

  const client = redis.getClient();
  if (client === null) {
    return;
  }
  if (userIds.length > 0) {
    await client.del(...userIds.map((id) => `rl:external-app:user:${id}`));
  }
  let cursor = '0';
  do {
    const [next, keys] = await client.scan(cursor, 'MATCH', 'oauth:consent:*', 'COUNT', 500);
    cursor = next;
    const own = keys.filter((key) => flowUids.has(key.split(':')[3] ?? ''));
    if (own.length > 0) {
      await client.del(...own);
    }
  } while (cursor !== '0');
}

/**
 * `mountConnector` に渡すアップロードの受け口の部品（受け口を確かめない試験の既定）。
 * ファイルの保存先はアプリと同じもの（試験の環境は LOCAL_STORAGE_PATH）を要求のたびに解決し、
 * 回数制限は実行環境の判定（試験の環境では外れる）と共有の Redis で組み立てる
 *
 * @param prisma - Prisma クライアント
 * @param publicOrigin - アップロード先の URL を作る公開の origin
 */
export function createConnectorUploadDeps(
  prisma: PrismaClient,
  publicOrigin: string
): ConnectorDeps['upload'] {
  return {
    uploadSlotService: new UploadSlotService({
      prisma,
      storage: createLazyUploadSlotStorage(getStorageProvider),
      auditLogService: new AuditLogService({ prisma }),
      publicOrigin,
    }),
    rateLimit: {},
  };
}
