/**
 * @fileoverview 試験の中だけの MCP サーバー（claude-connector タスク 1.1）
 *
 * 固定の応答を返す操作を 1 つだけ持つ。要求ごとに作られたインスタンスと、
 * 操作がどのインスタンスで呼ばれたかを控え、要求の間で状態を持ち越さないこと（Requirement 1.7）を
 * 試験で確かめられるようにする。
 *
 * 製品の経路（/mcp）には載せない。製品の操作の表は backend/src/connector/ に置く。
 */

import { McpServer } from '@modelcontextprotocol/server';
import type { McpServerFactory } from '@modelcontextprotocol/server';

export const FIXED_RESPONSE_TOOL_NAME = 'test_only_fixed_response';
export const FIXED_RESPONSE_TEXT = 'fixed-response-from-test-only-server';

export interface FixedResponseServerFixture {
  /** createMcpHandler に渡す factory。呼ばれるたびに新しい McpServer を作る */
  readonly factory: McpServerFactory;
  /** factory が作ったインスタンス（作った順） */
  readonly created: readonly McpServer[];
  /** 操作を処理したインスタンス（呼ばれた順） */
  readonly handledBy: readonly McpServer[];
  /** 操作が呼ばれた時点での、そのインスタンスでの呼び出しの回数（呼ばれた順） */
  readonly callCountsAtCall: readonly number[];
}

export function createFixedResponseServerFactory(): FixedResponseServerFixture {
  const created: McpServer[] = [];
  const handledBy: McpServer[] = [];
  const callCountsAtCall: number[] = [];

  const factory: McpServerFactory = () => {
    const server = new McpServer({ name: 'architrack-test-only', version: '0.0.0' });
    // インスタンスごとの状態。要求をまたいで共有されれば 2 回目で 2 になる
    let callCount = 0;

    server.registerTool(
      FIXED_RESPONSE_TOOL_NAME,
      {
        title: 'Test only fixed response',
        description: '試験の中だけの操作。固定の文を返す',
      },
      async () => {
        callCount += 1;
        handledBy.push(server);
        callCountsAtCall.push(callCount);
        return { content: [{ type: 'text', text: FIXED_RESPONSE_TEXT }] };
      }
    );

    created.push(server);
    return server;
  };

  return { factory, created, handledBy, callCountsAtCall };
}
