/**
 * @fileoverview 要求ごとの MCP サーバーの組み立ての単体の試験（claude-connector タスク 3.2）
 *
 * 試験の中だけの操作（偽の RegisteredTool）を、SDK の `createMcpHandler(factory, { legacy: 'stateless' })` に
 * 通して確かめる（実 DB と認証を通した確かめは connector-mcp-endpoint の統合の試験）。
 * - 一覧の範囲の示し方：description の末尾の範囲の注記（重ねない）と readOnlyHint（1.5）
 * - 操作には、認証の後に結び付けた主体と要求の情報と、呼び出しの時刻を渡す。要求ごとに別のサーバーを作り、
 *   別の利用者の主体を持ち越さない（1.7）
 * - 読み取りの接続で書き込みの操作を呼ぶと、範囲の拒否を記録してから 403 `insufficient_scope`（scope="read write"）を
 *   返し、操作を呼ばない。読み取りの操作は step-up にならない（2.2）
 * - 操作の名前の重なりと、主体の結び付いていない要求は組み立ての誤りとして例外にする
 *
 * Requirements (claude-connector): 1.5, 1.7, 2.2
 */

import { createMcpHandler, type AuthInfo, type CallToolResult } from '@modelcontextprotocol/server';
import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import type {
  ConnectorCallContext,
  ConnectorRequestInfo,
  RegisteredTool,
} from '../../../connector/connector.types.js';
import {
  CONNECTOR_SERVER_INFO,
  createConnectorAuthInfo,
  createConnectorServerFactory,
  withScopeNote,
  type McpServerFactoryDeps,
} from '../../../connector/mcp-server-factory.js';
import type { ExternalAppPrincipal } from '../../../oauth/oauth.types.js';

const LEGACY_PROTOCOL_VERSION = '2025-06-18';
const METADATA_URL = 'https://architrack.example/.well-known/oauth-protected-resource/mcp';
const NOW = new Date('2026-11-28T00:00:00.000Z');

const REQUEST_INFO: ConnectorRequestInfo = {
  requestId: 'req-1',
  method: 'POST',
  path: '/mcp',
  ipAddress: '203.0.113.1',
  userAgent: 'Claude-User/1.0',
};

function principal(userId: string, scopes: ExternalAppPrincipal['scopes']): ExternalAppPrincipal {
  return { userId, clientId: `client-of-${userId}`, connectionId: `conn-of-${userId}`, scopes };
}

interface FakeTool extends RegisteredTool {
  readonly calls: Array<{ args: unknown; ctx: ConnectorCallContext }>;
}

function fakeTool(name: string, scope: 'read' | 'write', description: string): FakeTool {
  const calls: FakeTool['calls'] = [];
  return {
    name,
    scope,
    inputSchema: z.strictObject({ value: z.string().optional() }),
    meta: {
      title: `${name} の題`,
      description,
      annotations: {
        readOnlyHint: scope === 'write',
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    calls,
    async run(args, ctx, deps): Promise<CallToolResult> {
      calls.push({ args, ctx });
      expect(deps.budget).toBeDefined();
      return { content: [{ type: 'text', text: `${name}:${ctx.principal.userId}` }] };
    },
  };
}

function setup(overrides: Partial<McpServerFactoryDeps> = {}) {
  const readTool = fakeTool('read_tool', 'read', '読む');
  const writeTool = fakeTool('write_tool', 'write', '書く（範囲：書き込み）');
  const recordScopeDenied = vi.fn().mockResolvedValue(undefined);
  const deps: McpServerFactoryDeps = {
    tools: [readTool, writeTool],
    exportAudit: { record: vi.fn() },
    logger: { error: vi.fn() },
    recordScopeDenied,
    now: () => NOW,
    ...overrides,
  };
  const factory = createConnectorServerFactory(deps);
  const handler = createMcpHandler(factory, { legacy: 'stateless', responseMode: 'json' });
  return { readTool, writeTool, recordScopeDenied, factory, handler };
}

function rpcRequest(method: string, params: Record<string, unknown>): Request {
  return new Request('http://localhost/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': LEGACY_PROTOCOL_VERSION,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
}

async function readRpc(response: Response): Promise<{ result?: Record<string, unknown> }> {
  const text = await response.text();
  const data = text
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .filter((line) => line.length > 0);
  expect(data).toHaveLength(1);
  return JSON.parse(data[0] ?? '') as { result?: Record<string, unknown> };
}

function authFor(p: ExternalAppPrincipal): AuthInfo {
  return createConnectorAuthInfo('access-token', p, REQUEST_INFO, METADATA_URL);
}

describe('認証の情報の結び付け', () => {
  it('SDK の AuthInfo に外部アプリと範囲と資源の情報の URL を載せる', () => {
    const p = principal('user-1', ['read']);
    expect(createConnectorAuthInfo('access-token', p, REQUEST_INFO, METADATA_URL)).toEqual({
      token: 'access-token',
      clientId: 'client-of-user-1',
      scopes: ['read'],
      resourceMetadataUrl: METADATA_URL,
      extra: { userId: 'user-1', connectionId: 'conn-of-user-1' },
    });
  });
});

describe('一覧の範囲の示し方（1.5）', () => {
  it('範囲の注記を末尾に足し、既にあれば重ねない', () => {
    expect(withScopeNote('読む', 'read')).toBe('読む（範囲：読み取り）');
    expect(withScopeNote('書く（範囲：書き込み）', 'write')).toBe('書く（範囲：書き込み）');
  });

  it('一覧は範囲の注記と readOnlyHint（読み取りで true）を操作の範囲から決める', async () => {
    const { handler } = setup();
    try {
      const response = await handler.fetch(rpcRequest('tools/list', {}), {
        authInfo: authFor(principal('user-1', ['read'])),
      });
      expect(response.status).toBe(200);
      const tools = (await readRpc(response)).result?.tools as Array<{
        name: string;
        title: string;
        description: string;
        annotations: { readOnlyHint: boolean };
      }>;

      expect(tools.map((tool) => tool.name)).toEqual(['read_tool', 'write_tool']);
      expect(tools[0]).toMatchObject({
        title: 'read_tool の題',
        description: '読む（範囲：読み取り）',
        annotations: { readOnlyHint: true },
      });
      expect(tools[1]).toMatchObject({
        description: '書く（範囲：書き込み）',
        annotations: { readOnlyHint: false },
      });
    } finally {
      await handler.close();
    }
  });

  it('サーバーの名前を initialize で示す', async () => {
    const { handler } = setup();
    try {
      const response = await handler.fetch(
        rpcRequest('initialize', {
          protocolVersion: LEGACY_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'unit', version: '0' },
        }),
        { authInfo: authFor(principal('user-1', ['read'])) }
      );
      expect((await readRpc(response)).result?.serverInfo).toMatchObject(CONNECTOR_SERVER_INFO);
    } finally {
      await handler.close();
    }
  });
});

describe('操作の呼び出し（1.7）', () => {
  it('操作に要求の主体・要求の情報・時刻を渡し、要求ごとに別の主体で呼ぶ', async () => {
    const { handler, readTool } = setup();
    try {
      for (const userId of ['user-1', 'user-2']) {
        const response = await handler.fetch(
          rpcRequest('tools/call', { name: 'read_tool', arguments: { value: userId } }),
          { authInfo: authFor(principal(userId, ['read'])) }
        );
        const result = (await readRpc(response)).result as unknown as CallToolResult;
        expect(result.content).toEqual([{ type: 'text', text: `read_tool:${userId}` }]);
      }

      expect(readTool.calls.map((call) => call.ctx.principal.userId)).toEqual(['user-1', 'user-2']);
      expect(readTool.calls[0]?.ctx).toEqual({
        principal: principal('user-1', ['read']),
        request: REQUEST_INFO,
        now: NOW,
      });
      expect(readTool.calls[1]?.args).toEqual({ value: 'user-2' });
    } finally {
      await handler.close();
    }
  });

  it('時刻を省けば呼び出しの時点の現在の時刻を渡す', async () => {
    const { handler, readTool } = setup({ now: undefined });
    const before = Date.now();
    try {
      await handler.fetch(rpcRequest('tools/call', { name: 'read_tool', arguments: {} }), {
        authInfo: authFor(principal('user-1', ['read'])),
      });
      const at = readTool.calls[0]?.ctx.now.getTime() ?? 0;
      expect(at).toBeGreaterThanOrEqual(before);
      expect(at).toBeLessThanOrEqual(Date.now());
    } finally {
      await handler.close();
    }
  });
});

describe('書き込みの範囲の不足（2.2）', () => {
  it('読み取りの接続で書き込みの操作を呼ぶと、範囲の拒否を記録して 403 の step-up を返し、操作を呼ばない', async () => {
    const { handler, writeTool, recordScopeDenied } = setup();
    const p = principal('user-1', ['read']);
    try {
      const response = await handler.fetch(
        rpcRequest('tools/call', { name: 'write_tool', arguments: {} }),
        { authInfo: authFor(p) }
      );

      expect(response.status).toBe(403);
      const challenge = response.headers.get('www-authenticate') ?? '';
      expect(challenge).toContain('error="insufficient_scope"');
      expect(challenge).toContain('scope="read write"');
      expect(challenge).toContain(`resource_metadata="${METADATA_URL}"`);
      expect(writeTool.calls).toHaveLength(0);
      expect(recordScopeDenied).toHaveBeenCalledWith(p, REQUEST_INFO);
    } finally {
      await handler.close();
    }
  });

  it('書き込みの範囲のある接続は書き込みの操作を呼べ、読み取りの操作は step-up にならない', async () => {
    const { handler, writeTool, readTool, recordScopeDenied } = setup();
    try {
      const write = await handler.fetch(
        rpcRequest('tools/call', { name: 'write_tool', arguments: {} }),
        { authInfo: authFor(principal('user-1', ['read', 'write'])) }
      );
      expect(write.status).toBe(200);
      const read = await handler.fetch(
        rpcRequest('tools/call', { name: 'read_tool', arguments: {} }),
        { authInfo: authFor(principal('user-2', ['read'])) }
      );
      expect(read.status).toBe(200);

      expect(writeTool.calls).toHaveLength(1);
      expect(readTool.calls).toHaveLength(1);
      expect(recordScopeDenied).not.toHaveBeenCalled();
    } finally {
      await handler.close();
    }
  });
});

describe('組み立ての誤り', () => {
  it('操作の名前が重なれば組み立てのときに例外にする', () => {
    const tool = fakeTool('same', 'read', 'a');
    expect(() =>
      createConnectorServerFactory({
        tools: [tool, fakeTool('same', 'write', 'b')],
        exportAudit: { record: vi.fn() },
        logger: { error: vi.fn() },
        recordScopeDenied: vi.fn(),
      })
    ).toThrow('connector tool is registered twice: same');
  });

  it('認証の後に結び付けた主体の無い要求は、サーバーを作らずに例外にする', () => {
    const { factory } = setup();
    expect(() => factory({ era: 'legacy' })).toThrow(
      'connector request reached the MCP server without an authenticated principal'
    );
    // 結び付けていない AuthInfo（mountConnector を通らない要求）も同じ
    expect(() =>
      factory({ era: 'legacy', authInfo: { token: 't', clientId: 'c', scopes: ['read'] } })
    ).toThrow('without an authenticated principal');
  });
});
