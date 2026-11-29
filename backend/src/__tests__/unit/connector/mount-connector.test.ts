/**
 * @fileoverview connector の経路の載せ方の単体の試験（claude-connector タスク 3.1・3.2）
 *
 * 外部アプリの認証（`protect`）・範囲の拒否の記録・閲覧範囲の判定は偽物にし、mountConnector が載せる
 * 経路と前段の順序を確かめる（実の認可サーバー・実 DB での確かめは connector-mcp-endpoint・connector-mount-enabled の統合の試験）。
 * - 保護されたリソースの情報を認証なしで返し、resource は OAUTH_RESOURCE_URL の文字のまま（1.2）
 * - /mcp の前段は Host → Origin（claude.ai・claude.com を許す）→ 本文の解析（4 MiB）→ 認証（read）の順で、
 *   どこかで止まれば操作を呼ばない（1.1, 1.3, 1.4, 4.4）
 * - 本文の解析の失敗は、要求の値を返さない決まりの応答（400・413）にする
 * - 操作には、認証の主体と要求の情報（要求の識別子・送信元・User-Agent・経路 /mcp）を渡す（1.7）。
 *   出力の記録の閲覧範囲の判定は、要求のたびに共有の判定を取り直す
 * - 読み取りの接続で書き込みの操作を呼ぶと、外部アプリつきで範囲の拒否（scope:write）を記録して 403 にする（2.2）
 * - 設定が不正なら例外を投げて何も載せない（9.3）。アップロードの受け口も同じ呼び出しで載る（9.4）
 *
 * Requirements (claude-connector): 1.1, 1.2, 1.3, 1.4, 1.7, 2.2, 4.4, 9.4
 */

import express, { type Express, type Request, type RequestHandler } from 'express';
import request from 'supertest';
import { z } from 'zod';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ExternalAppPrincipal } from '../../../oauth/oauth.types.js';

const principals = vi.hoisted(() => new WeakMap<object, unknown>());

vi.mock('../../../middleware/external-app-auth.middleware.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../middleware/external-app-auth.middleware.js')>();
  return {
    ...actual,
    getExternalAppPrincipal: vi.fn((req: object) => {
      const principal = principals.get(req);
      if (principal === undefined) {
        throw new Error(
          'authenticateExternalApp must run before reading the external app principal'
        );
      }
      return principal;
    }),
  };
});
vi.mock('../../../middleware/authorize.middleware.js', () => ({
  recordPermissionCheckFailure: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../services/project-scope.service.js', () => ({
  getSharedProjectScopeService: vi.fn(),
}));

import { recordPermissionCheckFailure } from '../../../middleware/authorize.middleware.js';
import { getSharedProjectScopeService } from '../../../services/project-scope.service.js';
import type { PrismaClient } from '../../../generated/prisma/client.js';
import type { MountedExternalAppOAuth } from '../../../oauth/provider.js';
import { ConnectorConfigError } from '../../../connector/connector-config.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  RunToolDeps,
} from '../../../connector/connector.types.js';
import {
  MCP_MAX_REQUEST_BODY_BYTES,
  MCP_PATH,
  mountConnector,
  type ConnectorDeps,
} from '../../../connector/mount-connector.js';
import { PROTECTED_RESOURCE_METADATA_PATH } from '../../../connector/protected-resource-metadata.js';

const ISSUER = 'http://localhost:5174';
const RESOURCE = `${ISSUER}/mcp`;
const HOST = 'localhost:5174';
const LEGACY_PROTOCOL_VERSION = '2025-06-18';
const UPLOAD_SLOT_ID = '77777777-7777-4777-8777-777777777777';

const PRINCIPAL_READ: ExternalAppPrincipal = {
  userId: 'user-1',
  clientId: 'client-1',
  connectionId: 'conn-1',
  scopes: ['read'],
};

interface RecordingTool extends RegisteredTool {
  readonly calls: Array<{ ctx: ConnectorCallContext; recorded: unknown }>;
}

/** 試験の中だけの操作。出力の記録を 1 回呼び、その結果を控える */
function recordingTool(name: string, scope: 'read' | 'write'): RecordingTool {
  const calls: RecordingTool['calls'] = [];
  return {
    name,
    scope,
    inputSchema: z.strictObject({}),
    meta: {
      title: name,
      description: name,
      annotations: {
        readOnlyHint: scope === 'read',
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    calls,
    async run(_args: unknown, ctx: ConnectorCallContext, deps: RunToolDeps) {
      const recorded = await deps.exportAudit.record(
        ctx.principal.userId,
        { kind: 'connector_project_detail', projectId: 'project-1', targetIds: [], itemCount: 0 },
        {}
      );
      calls.push({ ctx, recorded });
      return { content: [{ type: 'text' as const, text: `${name}:ok` }] };
    },
  };
}

/** 偽の認証：Authorization が無ければ 401、あれば X-Test-Scopes の範囲の主体を置く */
function fakeProtect(): RequestHandler {
  return (req, res, next) => {
    if (req.headers.authorization === undefined) {
      res.status(401).json({ error: 'invalid_token' });
      return;
    }
    const scopes = String(req.headers['x-test-scopes'] ?? 'read').split(' ');
    principals.set(req, { ...PRINCIPAL_READ, scopes });
    next();
  };
}

interface SetupOptions {
  readonly nodeEnv?: string | undefined;
  /** pino-http が付ける要求の識別子（文字・数・無し） */
  readonly requestId?: string | number | undefined;
}

function setup(options: SetupOptions = { nodeEnv: 'test', requestId: 'req-42' }) {
  const { nodeEnv } = options;
  const readTool = recordingTool('read_tool', 'read');
  const writeTool = recordingTool('write_tool', 'write');
  const protect = vi.fn(() => [fakeProtect()]);
  const mounted = {
    resourceUrl: RESOURCE,
    issuer: ISSUER,
    externalAppAuth: { protect },
  } as unknown as MountedExternalAppOAuth;
  const prisma = {} as PrismaClient;
  const uploadSlotService = {
    beginReceive: vi.fn().mockResolvedValue({ ok: false, status: 404 }),
    completeReceive: vi.fn(),
    abortReceive: vi.fn(),
  };
  const deps: ConnectorDeps = {
    nodeEnv,
    tools: [readTool, writeTool],
    prisma,
    upload: {
      uploadSlotService,
      rateLimit: {
        runtimeMode: { isRateLimitBypassAllowed: () => true },
        getRedisClient: () => null,
      },
    },
  };
  const app: Express = express();
  // pino-http が付ける要求の識別子の代わり
  app.use((req, _res, next) => {
    if (options.requestId !== undefined) {
      (req as Request & { id?: unknown }).id = options.requestId;
    }
    next();
  });
  return { app, mounted, deps, readTool, writeTool, protect, prisma, uploadSlotService };
}

function mounted(options?: SetupOptions) {
  const context = setup(options);
  mountConnector(context.app, context.mounted, context.deps);
  return context;
}

function postMcp(
  app: Express,
  body: string,
  headers: Record<string, string> = {},
  userAgent: string | null = 'Claude-User/1.0'
) {
  let call = request(app)
    .post(MCP_PATH)
    .set('Host', HOST)
    .set('Content-Type', 'application/json')
    .set('Accept', 'application/json, text/event-stream')
    .set('MCP-Protocol-Version', LEGACY_PROTOCOL_VERSION);
  if (userAgent !== null) {
    call = call.set('User-Agent', userAgent);
  }
  for (const [name, value] of Object.entries(headers)) {
    call = call.set(name, value);
  }
  return call.send(body);
}

function callTool(name: string): string {
  return JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: {} },
  });
}

const AUTH = { Authorization: 'Bearer access-token' };

describe('mountConnector', () => {
  beforeEach(() => {
    vi.mocked(recordPermissionCheckFailure).mockClear();
    vi.mocked(getSharedProjectScopeService).mockReset();
    vi.mocked(getSharedProjectScopeService).mockReturnValue({
      evaluateProjectAccess: vi.fn().mockResolvedValue('not_found'),
    } as unknown as ReturnType<typeof getSharedProjectScopeService>);
  });

  describe('保護されたリソースの情報（1.2）', () => {
    it('認証なしで返し、resource は OAUTH_RESOURCE_URL の文字のまま、認可サーバーは OAUTH_ISSUER', async () => {
      const { app, protect } = mounted();

      const response = await request(app).get(PROTECTED_RESOURCE_METADATA_PATH);

      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('max-age=300');
      expect(response.body).toEqual({
        resource: RESOURCE,
        authorization_servers: [ISSUER],
        scopes_supported: ['read', 'write'],
        bearer_methods_supported: ['header'],
        resource_name: 'ArchiTrack',
      });
      // 認証は /mcp だけに掛ける（範囲は read）
      expect(protect).toHaveBeenCalledWith('read');
    });
  });

  describe('設定の誤り（9.3）', () => {
    it('本番で資源の URL が https でなければ例外を投げ、何も載せない', async () => {
      const context = setup({ nodeEnv: 'production' });

      expect(() => mountConnector(context.app, context.mounted, context.deps)).toThrow(
        ConnectorConfigError
      );
      expect(context.protect).not.toHaveBeenCalled();
      expect((await request(context.app).get(PROTECTED_RESOURCE_METADATA_PATH)).status).toBe(404);
      expect((await postMcp(context.app, callTool('read_tool'), AUTH)).status).toBe(404);
    });

    it('実行環境が未設定なら本番と同じく https を求める', () => {
      const context = setup({ nodeEnv: undefined });
      expect(() => mountConnector(context.app, context.mounted, context.deps)).toThrow(
        ConnectorConfigError
      );
    });
  });

  describe('/mcp の前段の順序（1.1, 1.3, 1.4, 4.4）', () => {
    it('Host が公開のホスト名でなければ 403 で、認証も操作も通らない', async () => {
      const { app, readTool } = mounted();

      const response = await postMcp(app, callTool('read_tool'), {
        ...AUTH,
        Host: 'evil.example',
      });

      expect(response.status).toBe(403);
      expect(readTool.calls).toHaveLength(0);
    });

    it('Origin は公開のホスト名・claude.ai・claude.com だけを通す', async () => {
      const { app, readTool } = mounted();

      expect(
        (await postMcp(app, callTool('read_tool'), { ...AUTH, Origin: 'https://evil.example' }))
          .status
      ).toBe(403);
      expect(readTool.calls).toHaveLength(0);

      for (const origin of ['https://claude.ai', 'https://claude.com', 'http://localhost:5174']) {
        const response = await postMcp(app, callTool('read_tool'), { ...AUTH, Origin: origin });
        expect(response.status).toBe(200);
      }
      expect(readTool.calls).toHaveLength(3);
    });

    it('壊れた JSON は 400、4 MiB を超える本文は 413 の決まりの応答で、要求の値を返さない', async () => {
      const { app, readTool } = mounted();

      const broken = await postMcp(app, '{"jsonrpc": "2.0", "secret-value', AUTH);
      expect(broken.status).toBe(400);
      expect(broken.body).toEqual({ error: 'invalid_request' });
      expect(broken.text).not.toContain('secret-value');

      const large = await postMcp(
        app,
        JSON.stringify({ pad: 'x'.repeat(MCP_MAX_REQUEST_BODY_BYTES) }),
        AUTH
      );
      expect(large.status).toBe(413);
      expect(large.body).toEqual({ error: 'payload_too_large' });
      expect(readTool.calls).toHaveLength(0);
    });

    it('認証が通らなければ止まり、操作を呼ばない', async () => {
      const { app, readTool } = mounted();

      const response = await postMcp(app, callTool('read_tool'));

      expect(response.status).toBe(401);
      expect(readTool.calls).toHaveLength(0);
    });

    it('GET は要求ごとのサーバーの既定で 405 にする', async () => {
      const { app } = mounted();
      const response = await request(app)
        .get(MCP_PATH)
        .set('Host', HOST)
        .set('Accept', 'text/event-stream')
        .set('Authorization', 'Bearer access-token');
      expect(response.status).toBe(405);
    });
  });

  describe('操作の呼び出し（1.7）', () => {
    it('操作に認証の主体と要求の情報を渡し、出力の記録の閲覧範囲の判定を要求のたびに取り直す', async () => {
      const { app, readTool } = mounted();

      for (let i = 0; i < 2; i += 1) {
        const response = await postMcp(app, callTool('read_tool'), AUTH);
        expect(response.status).toBe(200);
        expect(response.text).toContain('read_tool:ok');
      }

      expect(readTool.calls).toHaveLength(2);
      const ctx = readTool.calls[0]?.ctx;
      expect(ctx?.principal).toEqual(PRINCIPAL_READ);
      expect(ctx?.request).toEqual({
        requestId: 'req-42',
        method: 'POST',
        path: MCP_PATH,
        ipAddress: expect.any(String),
        userAgent: 'Claude-User/1.0',
      });
      expect(ctx?.now).toBeInstanceOf(Date);
      // 閲覧範囲の判定に通らない案件は記録しない
      expect(readTool.calls[0]?.recorded).toEqual({
        ok: false,
        error: { type: 'PROJECT_OUT_OF_SCOPE' },
      });
      expect(getSharedProjectScopeService).toHaveBeenCalledTimes(2);
    });

    it.each([
      [7, '7'],
      [undefined, null],
    ] as const)(
      '要求の識別子 %s は %s として渡し、User-Agent が無ければ null にする',
      async (id, expected) => {
        const { app, readTool } = mounted({ nodeEnv: 'test', requestId: id });

        const response = await postMcp(app, callTool('read_tool'), AUTH, null);

        expect(response.status).toBe(200);
        expect(readTool.calls[0]?.ctx.request.requestId).toBe(expected);
        expect(readTool.calls[0]?.ctx.request.userAgent).toBeNull();
      }
    );
  });

  describe('書き込みの範囲の不足（2.2）', () => {
    it('読み取りの接続で書き込みの操作を呼ぶと、外部アプリつきで scope:write の拒否を記録して 403 にする', async () => {
      const { app, writeTool, prisma } = mounted();

      const response = await postMcp(app, callTool('write_tool'), AUTH);

      expect(response.status).toBe(403);
      expect(response.headers['www-authenticate']).toContain('error="insufficient_scope"');
      expect(response.headers['www-authenticate']).toContain(
        'resource_metadata="http://localhost:5174/.well-known/oauth-protected-resource/mcp"'
      );
      expect(writeTool.calls).toHaveLength(0);
      expect(recordPermissionCheckFailure).toHaveBeenCalledWith(
        'user-1',
        'scope:write',
        expect.any(String),
        'Claude-User/1.0',
        prisma,
        { externalClientId: 'client-1' }
      );
    });

    it('User-Agent が無い要求の範囲の拒否は unknown として記録する', async () => {
      const { app, prisma } = mounted();

      const response = await postMcp(app, callTool('write_tool'), AUTH, null);

      expect(response.status).toBe(403);
      expect(recordPermissionCheckFailure).toHaveBeenCalledWith(
        'user-1',
        'scope:write',
        expect.any(String),
        'unknown',
        prisma,
        { externalClientId: 'client-1' }
      );
    });

    it('書き込みの範囲のある接続は書き込みの操作を呼べる', async () => {
      const { app, writeTool } = mounted();

      const response = await postMcp(app, callTool('write_tool'), {
        ...AUTH,
        'X-Test-Scopes': 'read write',
      });

      expect(response.status).toBe(200);
      expect(writeTool.calls).toHaveLength(1);
      expect(recordPermissionCheckFailure).not.toHaveBeenCalled();
    });
  });

  describe('アップロードの受け口（9.4）', () => {
    it('同じ呼び出しで PUT /connector-uploads/:slotId を載せ、渡した受け取りのサービスで照合する', async () => {
      const { app, uploadSlotService } = mounted();

      const response = await request(app)
        .put(`/connector-uploads/${UPLOAD_SLOT_ID}`)
        .set('Authorization', 'Bearer upload-token')
        .set('Content-Type', 'application/pdf')
        .send('abc');

      expect(response.status).toBe(404);
      expect(uploadSlotService.beginReceive).toHaveBeenCalledWith(
        expect.objectContaining({ slotId: UPLOAD_SLOT_ID, token: 'upload-token' })
      );
    });
  });
});
