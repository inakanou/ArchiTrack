/**
 * @fileoverview すべての操作が通る共通の手順と、型を保つ操作の定義の関数の確かめ（claude-connector タスク 2.6）
 *
 * 試験の中だけの読み取りと書き込みの操作で、次を確かめる。
 * - 記録の件数・ID と返した件数・ID が一致し、外部アプリと要求の文脈つきで記録する（3.1, 3.5）
 * - 0 件の結果でも記録する（3.1）
 * - 記録が範囲外で失敗したら NOT_FOUND、記録自体が失敗したら INTERNAL にし、データを返さない（3.1）
 * - 上限（150,000 文字）を超える結果は RESULT_TOO_LARGE にし、記録しない（4.1）
 * - 入力の検査に通らなければ欄と理由を返し、操作を呼ばない（4.3）
 * - 例外の文が結果に出ず、ログに利用者の ID が残る（4.5, design §Monitoring）
 *
 * Requirements (claude-connector): 3.1, 3.5, 4.1, 4.3, 4.5
 * Design: runTool, defineTool, RunToolDeps
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type {
  ConnectorCallContext,
  RegisteredTool,
  RunToolDeps,
  ToolDefinition,
  ToolOutcome,
} from '../../../connector/connector.types.js';
import { createResultBudget } from '../../../connector/result-budget.js';
import { defineTool, runTool } from '../../../connector/run-tool.js';
import type { ExportRecordInput } from '../../../services/export-audit.service.js';
import { Err, Ok } from '../../../types/result.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';

const CTX: ConnectorCallContext = {
  principal: {
    userId: 'user-1',
    clientId: 'client-claude',
    connectionId: 'conn-1',
    scopes: ['read', 'write'],
  },
  request: {
    requestId: 'req-1',
    method: 'POST',
    path: '/mcp',
    ipAddress: '203.0.113.10',
    userAgent: 'Claude-User/1.0',
  },
  now: new Date('2026-11-28T00:00:00.000Z'),
};

/** 結果やログに出てはならない文 */
const SECRET_MESSAGE =
  'connect ECONNREFUSED postgres://admin:s3cret@db.internal:5432/architrack SELECT "token_hash" FROM "external_app_tokens"';
const SECRET_FRAGMENTS = ['s3cret', 'postgres://', 'db.internal', 'token_hash', 'SELECT'];

type RecordFn = RunToolDeps['exportAudit']['record'];

function createDeps(record?: RecordFn): {
  deps: RunToolDeps;
  record: ReturnType<typeof vi.fn<RecordFn>>;
  error: ReturnType<typeof vi.fn>;
} {
  const recordMock = vi.fn<RecordFn>(record ?? (async () => Ok({ recordId: 'audit-1' })));
  const error = vi.fn();
  const deps: RunToolDeps = {
    exportAudit: { record: recordMock },
    budget: createResultBudget({ tool: 'test_tool', target: {}, paging: 'packed' }),
    logger: { error },
  };
  return { deps, record: recordMock, error };
}

interface TestItem {
  readonly id: string;
  readonly name: string;
}

interface TestListOutput {
  readonly items: readonly TestItem[];
  readonly nextCursor: string | null;
}

const listInputSchema = z.object({ count: z.number().int().min(0).max(100) });
type ListInput = z.infer<typeof listInputSchema>;

/** 試験の中だけの読み取りの操作：要求の数だけ項目を作り、返す件数と ID で記録を渡す */
function createReadTool(
  execute?: (input: ListInput) => Promise<ToolOutcome<TestListOutput>>
): ToolDefinition<ListInput, TestListOutput> {
  return {
    name: 'test_list_items',
    title: '試験の一覧',
    description: '試験の中だけの読み取りの操作（範囲：読み取り）',
    scope: 'read',
    inputSchema: listInputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    execute:
      execute ??
      (async (input) => {
        const items = Array.from({ length: input.count }, (_, i) => ({
          id: `item-${i + 1}`,
          name: `項目 ${i + 1}`,
        }));
        return {
          ok: true,
          data: { items, nextCursor: null },
          export: {
            kind: 'connector_site_survey_list',
            projectId: PROJECT_ID,
            targetIds: items.map((item) => item.id),
            itemCount: items.length,
          },
        };
      }),
  };
}

const writeInputSchema = z.object({ title: z.string().min(1).max(10) });
type WriteInput = z.infer<typeof writeInputSchema>;

/** 試験の中だけの書き込みの操作：出力の記録を持たない */
function createWriteTool(
  execute?: (input: WriteInput) => Promise<ToolOutcome<{ readonly id: string }>>
): ToolDefinition<WriteInput, { readonly id: string }> {
  return {
    name: 'test_register_item',
    title: '試験の登録',
    description: '試験の中だけの書き込みの操作（範囲：書き込み）',
    scope: 'write',
    inputSchema: writeInputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    execute: execute ?? (async () => ({ ok: true, data: { id: 'new-1' }, export: null })),
  };
}

function textOf(result: CallToolResult): string {
  return result.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n');
}

function parseText(result: CallToolResult): unknown {
  const first = result.content[0];
  if (first?.type !== 'text') {
    throw new Error('first content block is not text');
  }
  return JSON.parse(first.text);
}

function errorCodeOf(result: CallToolResult): string {
  expect(result.isError).toBe(true);
  const body = parseText(result) as { error: { code: string } };
  return body.error.code;
}

describe('runTool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('出力の記録（3.1, 3.5）', () => {
    it('返した件数・ID と記録の件数・ID が一致し、外部アプリと要求の文脈つきで 1 回だけ記録する', async () => {
      const { deps, record } = createDeps();
      const result = await runTool(createReadTool(), { count: 3 }, CTX, deps);

      expect(result.isError).not.toBe(true);
      const data = parseText(result) as TestListOutput;
      expect(data.items).toHaveLength(3);

      expect(record).toHaveBeenCalledTimes(1);
      const [actorId, input, requestContext] = record.mock.calls[0] as [
        string,
        ExportRecordInput,
        unknown,
      ];
      expect(actorId).toBe('user-1');
      expect(input).toEqual({
        kind: 'connector_site_survey_list',
        projectId: PROJECT_ID,
        targetIds: data.items.map((item) => item.id),
        itemCount: data.items.length,
        externalClientId: 'client-claude',
      });
      expect(requestContext).toEqual({ ipAddress: '203.0.113.10', userAgent: 'Claude-User/1.0' });
    });

    it('0 件の結果でも記録する', async () => {
      const { deps, record } = createDeps();
      const result = await runTool(createReadTool(), { count: 0 }, CTX, deps);

      expect(result.isError).not.toBe(true);
      expect((parseText(result) as TestListOutput).items).toEqual([]);
      expect(record).toHaveBeenCalledTimes(1);
      expect(record.mock.calls[0]?.[1]).toMatchObject({ targetIds: [], itemCount: 0 });
    });

    it('記録へは対象の ID の複写を渡す（操作のデータの配列を共有しない）', async () => {
      const targetIds: readonly string[] = ['a', 'b'];
      const { deps, record } = createDeps();
      await runTool(
        createReadTool(async () => ({
          ok: true,
          data: { items: [], nextCursor: null },
          export: { kind: 'connector_project_list', projectId: null, targetIds, itemCount: 2 },
        })),
        { count: 0 },
        CTX,
        deps
      );
      const passed = record.mock.calls[0]?.[1].targetIds;
      expect(passed).toEqual(['a', 'b']);
      expect(passed).not.toBe(targetIds);
    });

    it('書き込みの操作は出力の記録をせずに結果を返す', async () => {
      const { deps, record } = createDeps();
      const result = await runTool(createWriteTool(), { title: '見積' }, CTX, deps);

      expect(result.isError).not.toBe(true);
      expect(parseText(result)).toEqual({ id: 'new-1' });
      expect(record).not.toHaveBeenCalled();
    });

    it('記録を返さない読み取りの操作はデータを返さず INTERNAL にする（記録の無い出力をしない）', async () => {
      const { deps, record, error } = createDeps();
      const result = await runTool(
        createReadTool(async () => ({
          ok: true,
          data: { items: [{ id: 'leak-1', name: '出してはならない' }], nextCursor: null },
          export: null,
        })),
        { count: 1 },
        CTX,
        deps
      );

      expect(errorCodeOf(result)).toBe('INTERNAL');
      expect(textOf(result)).not.toContain('leak-1');
      expect(record).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);
    });
  });

  describe('記録の失敗（3.1）', () => {
    it('記録が範囲外で失敗したら NOT_FOUND にし、データを返さない', async () => {
      const { deps } = createDeps(async () => Err({ type: 'PROJECT_OUT_OF_SCOPE' }));
      const result = await runTool(createReadTool(), { count: 2 }, CTX, deps);

      expect(errorCodeOf(result)).toBe('NOT_FOUND');
      expect(textOf(result)).not.toContain('item-1');
      expect(result.content).toHaveLength(1);
    });

    it('記録自体が失敗したら INTERNAL にし、データも画像も返さず、利用者の ID とともにログに残す', async () => {
      const { deps, error } = createDeps(async () => Err({ type: 'RECORD_FAILED' }));
      const result = await runTool(
        createReadTool(async () => ({
          ok: true,
          data: { items: [{ id: 'item-1', name: '写真' }], nextCursor: null },
          export: {
            kind: 'connector_survey_images',
            projectId: PROJECT_ID,
            targetIds: ['item-1'],
            itemCount: 1,
          },
          images: [{ mimeType: 'image/jpeg', base64: 'QUJD' }],
        })),
        { count: 1 },
        CTX,
        deps
      );

      expect(errorCodeOf(result)).toBe('INTERNAL');
      expect((parseText(result) as { error: { retryable: boolean } }).error.retryable).toBe(true);
      expect(textOf(result)).not.toContain('item-1');
      expect(result.content.every((block) => block.type === 'text')).toBe(true);
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls[0]?.[0]).toMatchObject({
        requestId: 'req-1',
        tool: 'test_list_items',
        userId: 'user-1',
        code: 'INTERNAL',
      });
    });

    it('記録が例外を投げたら INTERNAL にし、データと例外の文を返さない', async () => {
      const { deps, error } = createDeps(async () => {
        throw new Error(SECRET_MESSAGE);
      });
      const result = await runTool(createReadTool(), { count: 2 }, CTX, deps);

      expect(errorCodeOf(result)).toBe('INTERNAL');
      const text = textOf(result);
      expect(text).not.toContain('item-1');
      for (const fragment of SECRET_FRAGMENTS) {
        expect(text).not.toContain(fragment);
      }
      expect(JSON.stringify(error.mock.calls)).not.toContain('s3cret');
    });
  });

  describe('例外とエラー（4.3, 4.5）', () => {
    it('操作が投げた例外の文を結果に出さず INTERNAL にし、ログに要求の ID・操作・利用者の ID を残す', async () => {
      const { deps, record, error } = createDeps();
      const result = await runTool(
        createReadTool(async () => {
          throw new Error(SECRET_MESSAGE);
        }),
        { count: 1 },
        CTX,
        deps
      );

      expect(errorCodeOf(result)).toBe('INTERNAL');
      const text = textOf(result);
      for (const fragment of SECRET_FRAGMENTS) {
        expect(text).not.toContain(fragment);
      }
      expect(record).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls[0]?.[0]).toMatchObject({
        requestId: 'req-1',
        tool: 'test_list_items',
        userId: 'user-1',
        code: 'INTERNAL',
        errorType: 'Error',
      });
      // 例外は既存の errorHandler と同じく err として渡し、接続の文字列（URL）の値は伏せる
      const logged = error.mock.calls[0]?.[0] as { err: Error };
      expect(logged.err).toBeInstanceOf(Error);
      expect(logged.err.message).toContain('ECONNREFUSED');
      expect(logged.err.message).not.toContain('s3cret');
      expect(logged.err.stack).not.toContain('s3cret');
      expect(JSON.stringify(error.mock.calls)).not.toContain('s3cret');
    });

    it('書き込みの操作が投げた例外も INTERNAL（再試行してよい）にする', async () => {
      const { deps } = createDeps();
      const result = await runTool(
        createWriteTool(async () => {
          throw new Error(SECRET_MESSAGE);
        }),
        { title: '見積' },
        CTX,
        deps
      );
      expect(errorCodeOf(result)).toBe('INTERNAL');
      expect(textOf(result)).not.toContain('s3cret');
    });

    it('操作が返したエラーは記録をせずにそのまま isError の結果にする', async () => {
      const { deps, record } = createDeps();
      const result = await runTool(
        createReadTool(async () => ({
          ok: false,
          error: {
            code: 'NOT_FOUND',
            message: '指定したデータは見つかりません',
            retryable: false,
          },
        })),
        { count: 1 },
        CTX,
        deps
      );
      expect(errorCodeOf(result)).toBe('NOT_FOUND');
      expect(record).not.toHaveBeenCalled();
    });
  });

  describe('結果の大きさ（4.1）', () => {
    it('上限の 150,000 文字を超える結果は RESULT_TOO_LARGE にし、記録しない', async () => {
      const { deps, record } = createDeps();
      const result = await runTool(
        createReadTool(async () => ({
          ok: true,
          data: { items: [{ id: 'big', name: 'x'.repeat(100) }], nextCursor: null },
          export: {
            kind: 'connector_survey_images',
            projectId: PROJECT_ID,
            targetIds: ['big'],
            itemCount: 1,
          },
          images: [{ mimeType: 'image/jpeg', base64: 'A'.repeat(150_000) }],
        })),
        { count: 1 },
        CTX,
        deps
      );
      expect(errorCodeOf(result)).toBe('RESULT_TOO_LARGE');
      expect(record).not.toHaveBeenCalled();
      expect(result.content.every((block) => block.type === 'text')).toBe(true);
    });

    it('上限に収まる画像は image の塊で返し、JSON は text の塊だけに入れる', async () => {
      const { deps } = createDeps();
      const result = await runTool(
        createReadTool(async () => ({
          ok: true,
          data: { items: [{ id: 'p1', name: '写真' }], nextCursor: null },
          export: {
            kind: 'connector_survey_images',
            projectId: PROJECT_ID,
            targetIds: ['p1'],
            itemCount: 1,
          },
          images: [
            { mimeType: 'image/jpeg', base64: 'QUJD' },
            { mimeType: 'image/png', base64: 'REVG' },
          ],
        })),
        { count: 1 },
        CTX,
        deps
      );

      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toBeUndefined();
      expect(result.content).toEqual([
        {
          type: 'text',
          text: JSON.stringify({ items: [{ id: 'p1', name: '写真' }], nextCursor: null }),
        },
        { type: 'image', data: 'QUJD', mimeType: 'image/jpeg' },
        { type: 'image', data: 'REVG', mimeType: 'image/png' },
      ]);
    });
  });
});

describe('defineTool', () => {
  it('登録済みの操作の形に、名前・範囲・入力のスキーマ・表示の情報を写す', () => {
    const def = createReadTool();
    const tool: RegisteredTool = defineTool(def);
    expect(tool.name).toBe('test_list_items');
    expect(tool.scope).toBe('read');
    expect(tool.inputSchema).toBe(def.inputSchema);
    expect(tool.meta).toEqual({
      title: def.title,
      description: def.description,
      annotations: def.annotations,
    });
  });

  it('入力の検査の後に共通の手順を呼び、検査の済んだ入力を操作に渡す', async () => {
    const execute = vi.fn(async (input: ListInput): Promise<ToolOutcome<TestListOutput>> => ({
      ok: true,
      data: { items: [], nextCursor: null },
      export: {
        kind: 'connector_project_list',
        projectId: null,
        targetIds: [],
        itemCount: input.count,
      },
    }));
    const { deps, record } = createDeps();
    const tool = defineTool(createReadTool(execute));

    const result = await tool.run({ count: 0 }, CTX, deps);

    expect(result.isError).not.toBe(true);
    expect(execute).toHaveBeenCalledWith({ count: 0 }, CTX);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('入力が検査に通らなければ欄と理由の VALIDATION_FAILED を返し、操作も記録も呼ばない', async () => {
    const execute = vi.fn(async (): Promise<ToolOutcome<{ readonly id: string }>> => ({
      ok: true,
      data: { id: 'x' },
      export: null,
    }));
    const { deps, record } = createDeps();
    const tool = defineTool(createWriteTool(execute));

    const result = await tool.run({ title: '' }, CTX, deps);

    expect(errorCodeOf(result)).toBe('VALIDATION_FAILED');
    const body = parseText(result) as {
      error: { fields: Array<{ path: string; reason: string }> };
    };
    expect(body.error.fields.map((field) => field.path)).toEqual(['title']);
    expect(execute).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('型引数の違う操作を同じ表に収められる', () => {
    const table: readonly RegisteredTool[] = [
      defineTool(createReadTool()),
      defineTool(createWriteTool()),
    ];
    expect(table.map((tool) => tool.name)).toEqual(['test_list_items', 'test_register_item']);
  });
});
