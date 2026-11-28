/**
 * @fileoverview MCP の公式 SDK v2 で、要求ごとに別のサーバーが作られることの確かめ（claude-connector タスク 1.1）
 *
 * Requirements (claude-connector): 1.7（一つの要求の処理に、別の利用者の要求の状態を持ち越さない）
 * Design: Technology Stack、McpServerFactory（`createMcpHandler(factory, { legacy: 'stateless', responseMode: 'json' })`）
 *
 * 試験の中だけの操作 1 つのサーバー（fixtures/fixed-response-mcp-server.ts）を使う。
 * このサーバーは製品の経路に載せない。
 */

import { createMcpHandler } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import {
  FIXED_RESPONSE_TEXT,
  FIXED_RESPONSE_TOOL_NAME,
  createFixedResponseServerFactory,
} from './fixtures/fixed-response-mcp-server.js';

/** Claude が今話す 2025 年代のプロトコルの版 */
const LEGACY_PROTOCOL_VERSION = '2025-06-18';

function toolsCallRequest(id: number): Request {
  return new Request('http://localhost/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': LEGACY_PROTOCOL_VERSION,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name: FIXED_RESPONSE_TOOL_NAME, arguments: {} },
    }),
  });
}

interface ToolCallBody {
  jsonrpc: string;
  id: number;
  result?: {
    content: Array<{ type: string; text: string }>;
    isError?: boolean;
  };
  error?: unknown;
}

/**
 * 応答の本文から JSON-RPC の応答を 1 件読む。
 * `responseMode: 'json'` は 2026 年代の要求だけに効き、2025 年代の stateless の要求には
 * SDK の既定どおり SSE（`text/event-stream`）で 1 件の `message` を返す。
 * SDK の版を上げて符号化が変われば落ちるように、SSE の形を固定して読む。
 */
async function readJsonRpc(response: Response): Promise<ToolCallBody> {
  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();
  expect(contentType).toContain('text/event-stream');
  const dataLines = text
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .filter((line) => line.length > 0);
  expect(dataLines).toHaveLength(1);
  return JSON.parse(dataLines[0] ?? '') as ToolCallBody;
}

describe('MCP SDK v2 の要求ごとのサーバー（試験の中だけのサーバー）', () => {
  it('2 つの要求が別のサーバーのインスタンスで処理され、どちらも固定の応答を返す', async () => {
    const fixture = createFixedResponseServerFactory();
    const handler = createMcpHandler(fixture.factory, {
      legacy: 'stateless',
      responseMode: 'json',
    });

    try {
      const first = await handler.fetch(toolsCallRequest(1));
      const second = await handler.fetch(toolsCallRequest(2));

      expect(first.status).toBe(200);
      expect(second.status).toBe(200);

      const firstBody = await readJsonRpc(first);
      const secondBody = await readJsonRpc(second);

      expect(firstBody.error).toBeUndefined();
      expect(secondBody.error).toBeUndefined();
      expect(firstBody.id).toBe(1);
      expect(secondBody.id).toBe(2);
      expect(firstBody.result?.isError).not.toBe(true);
      expect(firstBody.result?.content).toEqual([{ type: 'text', text: FIXED_RESPONSE_TEXT }]);
      expect(secondBody.result?.content).toEqual([{ type: 'text', text: FIXED_RESPONSE_TEXT }]);

      // 要求ごとに factory が呼ばれ、操作はそれぞれ別のインスタンスで呼ばれた
      expect(fixture.handledBy).toHaveLength(2);
      const [firstServer, secondServer] = fixture.handledBy;
      expect(firstServer).toBeDefined();
      expect(secondServer).toBeDefined();
      expect(firstServer).not.toBe(secondServer);
      expect(fixture.created).toContain(firstServer);
      expect(fixture.created).toContain(secondServer);

      // インスタンスの状態が次の要求へ持ち越されない（どちらの要求でも呼ばれた回数は 1）
      expect(fixture.callCountsAtCall).toEqual([1, 1]);
    } finally {
      await handler.close();
    }
  });

  it('試験の中だけのサーバーは製品のコードから参照されない', async () => {
    const { readdirSync, readFileSync, statSync } = await import('fs');
    const { join, resolve } = await import('path');
    const srcRoot = resolve(import.meta.dirname, '../../..');
    const testsRoot = resolve(srcRoot, '__tests__');

    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (full === testsRoot || entry === 'generated') continue;
        if (statSync(full).isDirectory()) {
          walk(full);
        } else if (full.endsWith('.ts')) {
          const text = readFileSync(full, 'utf8');
          if (
            text.includes('fixed-response-mcp-server') ||
            text.includes(FIXED_RESPONSE_TOOL_NAME)
          ) {
            offenders.push(full);
          }
        }
      }
    };
    walk(srcRoot);

    expect(offenders).toEqual([]);
  });
});
