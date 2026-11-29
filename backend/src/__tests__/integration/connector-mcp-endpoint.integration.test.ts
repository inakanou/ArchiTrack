/**
 * @fileoverview /mcp の窓口の前段と、要求ごとのサーバーへの操作の登録の統合の確かめ（claude-connector タスク 3.2）
 *
 * 試験の中だけの読み取りと書き込みの操作を、connector の載せ方の依存（tools）で渡して確かめる。
 * トークンは既存の同意の流れ（app.ts）で得る。認可サーバーの保存は DB にあるので、同じ設定で載せた
 * 別の Express のアプリ（試験の操作を載せたもの・回数制限を有効にしたもの）でも同じトークンが通る。
 *
 * - トークンなし・無効・画面用のトークンは 401 と資源の情報の場所（1.3, 1.4）
 * - 回数の超過は 429 と待つ秒数（1.3。試験の中で回数制限を有効にする）
 * - Host の不一致は 403。Origin は公開のホスト名と claude.ai・claude.com だけを通す（1.1, 4.4）
 * - 読み取りの接続で書き込みの操作は 403 の step-up と範囲の拒否の記録（2.2）
 * - 正しいトークンで操作が呼べ、一覧に必要な範囲が示される（1.1, 1.7）
 *
 * Design: mountConnector と ConnectorConfig、McpServerFactory、API Contract
 *
 * @requirement claude-connector/REQ-1.1
 * @requirement claude-connector/REQ-1.3
 * @requirement claude-connector/REQ-1.4
 * @requirement claude-connector/REQ-1.7
 * @requirement claude-connector/REQ-2.2
 * @requirement claude-connector/REQ-4.4
 */

import { generateKeyPairSync, randomBytes } from 'crypto';
import express, { type Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RegisteredTool } from '../../connector/connector.types.js';
import { mountConnector } from '../../connector/mount-connector.js';
import { defineTool } from '../../connector/run-tool.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import {
  cleanupConnectorTestData,
  connectExternalApp,
  createConnectorTestRecords,
  createConnectorUploadDeps,
  createConsentingUser,
  mcpCallTool,
  mcpCallToolRaw,
  mcpInitialize,
  mcpListTools,
  parseMcpResponse,
  postMcp,
  type ConnectorTestClient,
  type ConsentFlowContext,
  type McpTarget,
} from './connector-mcp-client.js';

const ISSUER = 'http://localhost:5174';
const RESOURCE = `${ISSUER}/mcp`;
const PUBLIC_HOST = 'localhost:5174';
const METADATA_URL = `${ISSUER}/.well-known/oauth-protected-resource/mcp`;
const CLIENT: ConnectorTestClient = {
  clientId: 'test-connector32-client',
  clientSecret: randomBytes(24).toString('hex'),
  redirectUri: 'https://client.example/callback',
  resourceUrl: RESOURCE,
};
const READ_TOOL = 'test_only_read_echo';
const WRITE_TOOL = 'test_only_write_marker';
const OAUTH_KEYS = [
  'OAUTH_ALLOWED_CLIENTS',
  'OAUTH_ISSUER',
  'OAUTH_RESOURCE_URL',
  'OAUTH_JWKS',
  'OAUTH_COOKIE_KEYS',
  'OAUTH_TOKEN_HMAC_KEY',
] as const;

/** 書き込みの操作が呼ばれた回数（step-up で操作の前に止まることを確かめる） */
let writeCalls = 0;

/** 試験の中だけの操作。製品の操作の表には入れない */
const TEST_TOOLS: readonly RegisteredTool[] = [
  defineTool({
    name: READ_TOOL,
    title: 'Test only read echo',
    description: '試験の中だけの読み取りの操作。受けた値と呼んだ利用者を返す',
    scope: 'read',
    inputSchema: z.strictObject({ value: z.string().max(20) }),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async execute(input, ctx) {
      return {
        ok: true,
        data: { echo: input.value, userId: ctx.principal.userId, path: ctx.request.path },
        export: { kind: 'connector_project_list', projectId: null, targetIds: [], itemCount: 0 },
      };
    },
  }),
  defineTool({
    name: WRITE_TOOL,
    title: 'Test only write marker',
    description: '試験の中だけの書き込みの操作。呼ばれた回数を数える',
    scope: 'write',
    inputSchema: z.strictObject({}),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    async execute() {
      writeCalls += 1;
      return { ok: true, data: { written: true }, export: null };
    },
  }),
];

function oauthEnv(): Record<(typeof OAUTH_KEYS)[number], string> {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    OAUTH_ALLOWED_CLIENTS: JSON.stringify([
      {
        clientId: CLIENT.clientId,
        clientSecret: CLIENT.clientSecret,
        displayName: 'Connector MCP Test App',
        redirectUris: [CLIENT.redirectUri],
      },
    ]),
    OAUTH_ISSUER: ISSUER,
    OAUTH_RESOURCE_URL: RESOURCE,
    OAUTH_JWKS: JSON.stringify({
      keys: [
        { ...privateKey.export({ format: 'jwk' }), kid: 'conn32-k1', use: 'sig', alg: 'RS256' },
      ],
    }),
    OAUTH_COOKIE_KEYS: JSON.stringify([randomBytes(32).toString('hex')]),
    OAUTH_TOKEN_HMAC_KEY: randomBytes(32).toString('hex'),
  };
}

describe('/mcp の窓口（タスク3.2）', () => {
  let app: Express;
  let mcpApp: Express;
  let prisma: PrismaClient;
  let flow: ConsentFlowContext;
  let mountOnNewApp: (env: NodeJS.ProcessEnv, nodeEnv: string) => Express;
  const records = createConnectorTestRecords();
  const saved = new Map<string, string | undefined>();

  beforeAll(async () => {
    for (const key of OAUTH_KEYS) {
      saved.set(key, process.env[key]);
    }
    Object.assign(process.env, oauthEnv());
    ({ default: app } = await import('../../app.js'));
    const { default: getPrismaClient } = await import('../../db.js');
    prisma = getPrismaClient();
    const redisModule = await import('../../redis.js');
    await redisModule.initRedis();
    expect(redisModule.default.getClient()?.status).toBe('ready');
    const { getEnv } = await import('../../config/env.js');
    const { mountExternalAppOAuth } = await import('../../oauth/provider.js');

    const csrfResponse = await request(app).get('/csrf-token');
    expect(csrfResponse.status).toBe(200);
    flow = {
      app,
      prisma,
      client: CLIENT,
      csrfToken: csrfResponse.body.csrfToken as string,
      frontendOrigin: new URL(getEnv().FRONTEND_URL).origin,
    };

    mountOnNewApp = (env, nodeEnv) => {
      const target = express();
      const mounted = mountExternalAppOAuth(target, prisma, env);
      if (mounted === null) {
        throw new Error('外部アプリの設定が載らなかった（試験の前提の誤り）');
      }
      mountConnector(target, mounted, {
        nodeEnv,
        tools: TEST_TOOLS,
        prisma,
        upload: createConnectorUploadDeps(prisma, ISSUER),
      });
      return target;
    };
    // 試験の操作を載せた窓口（試験の環境の設定。回数制限は外れる）
    mcpApp = mountOnNewApp(process.env, 'test');
  });

  beforeEach(() => {
    writeCalls = 0;
  });

  afterAll(async () => {
    await cleanupConnectorTestData(prisma, [CLIENT.clientId], records);
    const { default: redis } = await import('../../redis.js');
    await redis.disconnect();
    for (const [key, value] of saved) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  async function connected(scopes: readonly ('read' | 'write')[]): Promise<{
    userId: string;
    target: McpTarget;
  }> {
    const user = await createConsentingUser(prisma, records);
    const tokens = await connectExternalApp(flow, records, user, scopes);
    return {
      userId: user.id,
      target: { app: mcpApp, host: PUBLIC_HOST, token: tokens.accessToken },
    };
  }

  async function scopeDenials(userId: string) {
    return prisma.auditLog.findMany({
      where: { actorId: userId, action: 'PERMISSION_CHECK_FAILED' },
    });
  }

  describe('認証の不成立（要件1.3, 1.4）', () => {
    it('トークンが無ければ 401 と資源の情報の場所の挑戦を返し、本文を処理しない', async () => {
      const response = await mcpCallToolRaw({ app: mcpApp, host: PUBLIC_HOST }, READ_TOOL, {
        value: 'x',
      });

      expect(response.status).toBe(401);
      expect(response.headers['www-authenticate']).toBe(
        `Bearer resource_metadata="${METADATA_URL}", scope="read write"`
      );
    });

    it('無効なトークンは 401 invalid_token と資源の情報の場所を返す', async () => {
      const response = await mcpCallToolRaw(
        { app: mcpApp, host: PUBLIC_HOST, token: 'invalid-token-conn32' },
        READ_TOOL,
        { value: 'x' }
      );

      expect(response.status).toBe(401);
      expect(response.headers['www-authenticate']).toBe(
        `Bearer error="invalid_token", resource_metadata="${METADATA_URL}", scope="read write"`
      );
      expect(response.text).not.toContain('invalid-token-conn32');
    });

    it('画面用のアクセストークンは 401 invalid_token と資源の情報の場所を返す', async () => {
      const user = await createConsentingUser(prisma, records);
      const response = await mcpCallToolRaw(
        { app: mcpApp, host: PUBLIC_HOST, token: user.screenToken },
        READ_TOOL,
        { value: 'x' }
      );

      expect(response.status).toBe(401);
      expect(response.headers['www-authenticate']).toContain(`resource_metadata="${METADATA_URL}"`);
      expect(response.headers['www-authenticate']).toContain('error="invalid_token"');
    });

    it('app.ts にも /mcp が載り、トークンが無ければ 401 を返す', async () => {
      const response = await postMcp(
        { app, host: PUBLIC_HOST },
        { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
      );

      expect(response.status).toBe(401);
      expect(response.headers['www-authenticate']).toContain(`resource_metadata="${METADATA_URL}"`);
    });
  });

  describe('Host と Origin の検査（要件1.1, 4.4）', () => {
    it('Host が公開のホスト名でなければ 403 で、操作を呼ばない', async () => {
      const { target } = await connected(['read', 'write']);

      const response = await mcpCallToolRaw({ ...target, host: 'evil.example' }, WRITE_TOOL);

      expect(response.status).toBe(403);
      expect(writeCalls).toBe(0);
    });

    it('Origin が許す一覧に無ければ 403、claude.ai と claude.com と公開のホスト名は通る', async () => {
      const { target } = await connected(['read']);

      const rejected = await mcpCallToolRaw(
        { ...target, headers: { Origin: 'https://evil.example' } },
        READ_TOOL,
        { value: 'x' }
      );
      expect(rejected.status).toBe(403);

      for (const origin of ['https://claude.ai', 'https://claude.com', ISSUER]) {
        const result = await mcpCallTool({ ...target, headers: { Origin: origin } }, READ_TOOL, {
          value: 'ok',
        });
        expect(result.isError).not.toBe(true);
      }
    });
  });

  describe('正しいトークンでの呼び出し（要件1.1, 1.7）', () => {
    it('initialize に答え、一覧に必要な範囲と読み取りの注記を示す', async () => {
      const { target } = await connected(['read']);

      const initialized = await mcpInitialize(target);
      expect(initialized.capabilities).toEqual(
        expect.objectContaining({ tools: expect.anything() })
      );

      const tools = await mcpListTools(target);
      const byName = new Map(tools.map((tool) => [tool.name, tool]));
      // 読み取りだけの接続にも書き込みの操作を示す
      expect([...byName.keys()].sort()).toEqual([READ_TOOL, WRITE_TOOL].sort());
      expect(byName.get(READ_TOOL)?.description).toMatch(/（範囲：読み取り）$/);
      expect(byName.get(WRITE_TOOL)?.description).toMatch(/（範囲：書き込み）$/);
      expect(byName.get(READ_TOOL)?.annotations).toEqual(
        expect.objectContaining({ readOnlyHint: true })
      );
      expect(byName.get(WRITE_TOOL)?.annotations).toEqual(
        expect.objectContaining({ readOnlyHint: false })
      );
      expect(byName.get(READ_TOOL)?.inputSchema).toEqual(
        expect.objectContaining({ type: 'object' })
      );
    });

    it('読み取りの操作が呼べ、呼んだ利用者の文脈で実行し、外部アプリつきで出力を記録する', async () => {
      const { userId, target } = await connected(['read']);

      const response = await mcpCallToolRaw(target, READ_TOOL, { value: 'hello' });
      expect(response.status).toBe(200);
      // 2025 年代の stateless の要求は SSE の message 1 件で返る（design §McpServerFactory）
      expect(response.headers['content-type']).toContain('text/event-stream');
      const rpc = parseMcpResponse(response);
      const result = rpc.result as {
        content: Array<{ type: string; text: string }>;
        isError?: boolean;
      };
      expect(result.isError).not.toBe(true);
      expect(JSON.parse(result.content[0]?.text ?? '')).toEqual({
        echo: 'hello',
        userId,
        path: '/mcp',
      });

      const exportLogs = await prisma.auditLog.findMany({
        where: { actorId: userId, action: 'DATA_EXPORTED' },
      });
      expect(exportLogs).toHaveLength(1);
      expect(exportLogs[0]?.metadata).toEqual(
        expect.objectContaining({
          kind: 'connector_project_list',
          externalClientId: CLIENT.clientId,
        })
      );
    });

    it('別の利用者の要求は、それぞれの利用者の文脈で実行する', async () => {
      const first = await connected(['read']);
      const second = await connected(['read']);

      const firstResult = await mcpCallTool(first.target, READ_TOOL, { value: 'a' });
      const secondResult = await mcpCallTool(second.target, READ_TOOL, { value: 'b' });

      expect(JSON.parse(firstResult.content[0]?.text ?? '').userId).toBe(first.userId);
      expect(JSON.parse(secondResult.content[0]?.text ?? '').userId).toBe(second.userId);
    });

    it('読み取りと書き込みの接続は書き込みの操作が呼べ、範囲の拒否を記録しない', async () => {
      const { userId, target } = await connected(['read', 'write']);

      const result = await mcpCallTool(target, WRITE_TOOL);

      expect(result.isError).not.toBe(true);
      expect(JSON.parse(result.content[0]?.text ?? '')).toEqual({ written: true });
      expect(writeCalls).toBe(1);
      expect(await scopeDenials(userId)).toHaveLength(0);
    });

    it('GET と DELETE は stateless の既定で 405 を返す', async () => {
      const { target } = await connected(['read']);

      for (const method of ['get', 'delete'] as const) {
        const response = await request(mcpApp)
          [method]('/mcp')
          .set('Host', PUBLIC_HOST)
          .set('Accept', 'application/json, text/event-stream')
          .set('Authorization', `Bearer ${target.token ?? ''}`);
        expect(response.status).toBe(405);
      }
    });
  });

  describe('書き込みの範囲の不足（要件2.2）', () => {
    it('読み取りの接続で書き込みの操作を呼ぶと 403 の step-up を返し、操作の前に止めて範囲の拒否を記録する', async () => {
      const { userId, target } = await connected(['read']);

      const response = await mcpCallToolRaw(target, WRITE_TOOL);

      expect(response.status).toBe(403);
      const challenge = response.headers['www-authenticate'] ?? '';
      expect(challenge).toMatch(/^Bearer /);
      expect(challenge).toContain('error="insufficient_scope"');
      // 再同意で読み取りと書き込みの両方を申し込めるよう、完全な範囲を示す
      expect(challenge).toContain('scope="read write"');
      expect(challenge).toContain(`resource_metadata="${METADATA_URL}"`);
      expect(writeCalls).toBe(0);

      const denials = await scopeDenials(userId);
      expect(denials).toHaveLength(1);
      expect(denials[0]?.targetId).toBe('scope:write');
      expect(denials[0]?.metadata).toEqual(
        expect.objectContaining({ required: 'scope:write', externalClientId: CLIENT.clientId })
      );
    });

    it('読み取りの接続でも読み取りの操作は step-up にならない', async () => {
      const { userId, target } = await connected(['read']);

      const result = await mcpCallTool(target, READ_TOOL, { value: 'r' });

      expect(result.isError).not.toBe(true);
      expect(await scopeDenials(userId)).toHaveLength(0);
    });
  });

  describe('回数制限（要件1.3）', () => {
    it('回数制限を有効にした環境で、上限を超えると操作を行わずに 429 と待つ秒数を返す', async () => {
      // 試験の環境（NODE_ENV=test）は制限を外すので、開発の環境で無効化を明示しない設定で載せる
      const limitedApp = mountOnNewApp(
        {
          ...process.env,
          NODE_ENV: 'development',
          DISABLE_RATE_LIMIT: 'false',
          EXTERNAL_APP_RATE_LIMIT_MAX: '2',
        },
        'development'
      );
      // 書き込みの操作も呼べる接続にし、上限を超えた後に操作が行われないことを数え口で確かめる
      const { userId, target } = await connected(['read', 'write']);
      const limitedTarget: McpTarget = { ...target, app: limitedApp };

      const first = await mcpCallToolRaw(limitedTarget, READ_TOOL, { value: '1' });
      expect(first.status).toBe(200);
      // 制限が有効に掛かっている（外れていれば RateLimit の見出しが付かない）
      expect(first.headers['ratelimit-limit']).toBe('2');
      expect((await mcpCallToolRaw(limitedTarget, READ_TOOL, { value: '2' })).status).toBe(200);

      const limited = await mcpCallToolRaw(limitedTarget, READ_TOOL, { value: '3' });
      expect(limited.status).toBe(429);
      const retryAfter = Number(limited.headers['retry-after']);
      expect(retryAfter).toBeGreaterThan(0);
      expect(retryAfter).toBeLessThanOrEqual(60);
      expect(limited.body).toEqual({ error: 'rate_limited', retryAfterSeconds: retryAfter });

      // 上限を超えた後の書き込みの操作は 429 で止まり、操作の本体を呼ばない
      const limitedWrite = await mcpCallToolRaw(limitedTarget, WRITE_TOOL);
      expect(limitedWrite.status).toBe(429);
      expect(writeCalls).toBe(0);

      // 読み取りの操作の出力の記録は、上限の内の 2 回分だけで増えない
      const exportLogs = await prisma.auditLog.findMany({
        where: { actorId: userId, action: 'DATA_EXPORTED' },
      });
      expect(exportLogs).toHaveLength(2);
    });
  });
});
