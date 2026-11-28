/**
 * @fileoverview アップロード先の発行の操作の単体の試験（claude-connector タスク 5.2）
 *
 * - 案件の閲覧範囲と見積依頼の編集の権限を ConnectorGuard で確かめ、拒まれれば発行しない（9.8）
 * - 発行に失敗すれば、その誤りをそのまま返す
 * - 発行できれば、識別子・URL・トークン・期限・大きさの上限・送り方を返す（9.1）。
 *   トークンは uploadToken の欄だけに入れ、送り方の説明やヘッダーの例には入れない。書き込みなので出力の記録は持たない
 *
 * 依存の部品は偽物にする（実 DB と /mcp を通した確かめは connector-upload-tools の統合の試験）。
 *
 * Requirements (claude-connector): 9.1, 9.8
 */

import { describe, it, expect, vi } from 'vitest';
import {
  CONNECTOR_TOOL_PERMISSIONS,
  type ConnectorGuard,
} from '../../../connector/connector-guard.js';
import type { ConnectorCallContext, RunToolDeps } from '../../../connector/connector.types.js';
import { createResultBudget } from '../../../connector/result-budget.js';
import { createToolError } from '../../../connector/tool-errors.js';
import {
  CREATE_UPLOAD_SLOT_TOOL_NAME,
  createUploadToolDefinitions,
  createUploadTools,
  type UploadToolDeps,
} from '../../../connector/tools/upload-tools.js';
import {
  UPLOAD_SLOT_MAX_BYTES,
  UPLOAD_SLOT_TTL_MS,
} from '../../../connector/upload/upload-slot.service.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const SLOT_ID = '77777777-7777-4777-8777-777777777777';
const TOKEN = 'secret-upload-token-value';
const UPLOAD_URL = `https://architrack.example/connector-uploads/${SLOT_ID}`;
const NOW = new Date('2026-11-28T00:00:00.000Z');

const ctx: ConnectorCallContext = {
  principal: {
    userId: 'user-1',
    clientId: 'client-1',
    connectionId: 'conn-1',
    scopes: ['read', 'write'],
  },
  request: {
    requestId: 'req-1',
    method: 'POST',
    path: '/mcp',
    ipAddress: '203.0.113.1',
    userAgent: 'Claude-User/1.0',
  },
  now: NOW,
};

const input = {
  projectId: PROJECT_ID,
  purpose: 'received_quotation_original',
  fileName: '見積書.pdf',
  contentType: 'application/pdf',
} as const;

function guardWith(decision: Awaited<ReturnType<ConnectorGuard['authorize']>>): ConnectorGuard {
  return {
    requirePermission: vi.fn(),
    authorize: vi.fn().mockResolvedValue(decision),
    hasPermission: vi.fn(),
    projectScopeWhere: vi.fn(),
  };
}

function issuedSlot() {
  return {
    ok: true,
    value: {
      slotId: SLOT_ID,
      uploadUrl: UPLOAD_URL,
      token: TOKEN,
      expiresAt: new Date(NOW.getTime() + UPLOAD_SLOT_TTL_MS),
      maxBytes: UPLOAD_SLOT_MAX_BYTES,
    },
  };
}

function depsWith(
  decision: Awaited<ReturnType<ConnectorGuard['authorize']>>,
  issued: unknown = issuedSlot()
) {
  const issue = vi.fn().mockResolvedValue(issued);
  const deps: UploadToolDeps = { guard: guardWith(decision), uploadSlotService: { issue } };
  return { ...deps, uploadSlotService: { issue } };
}

describe('create_upload_slot', () => {
  it('案件の閲覧範囲と見積依頼の編集の権限で判定し、拒まれれば発行しない（9.8）', async () => {
    const denied = createToolError('NOT_FOUND');
    const deps = depsWith({ allowed: false, error: denied });

    const outcome = await createUploadToolDefinitions(deps).createUploadSlot.execute(input, ctx);

    expect(outcome).toEqual({ ok: false, error: denied });
    expect(deps.guard.authorize).toHaveBeenCalledWith(
      ctx,
      CONNECTOR_TOOL_PERMISSIONS.create_upload_slot,
      { kind: 'project', projectId: PROJECT_ID }
    );
    expect(deps.uploadSlotService.issue).not.toHaveBeenCalled();
  });

  it('発行が誤りを返せば、その誤りをそのまま返す', async () => {
    const invalid = createToolError('VALIDATION_FAILED', {
      fields: [{ path: 'fileName', reason: 'ファイル名は 1〜255 字にしてください' }],
    });
    const deps = depsWith({ allowed: true, projectId: PROJECT_ID }, { ok: false, error: invalid });

    const outcome = await createUploadToolDefinitions(deps).createUploadSlot.execute(input, ctx);

    expect(outcome).toEqual({ ok: false, error: invalid });
  });

  it('発行できれば識別子・URL・トークン・期限・上限・送り方を返し、出力の記録を持たない（9.1）', async () => {
    const deps = depsWith({ allowed: true, projectId: PROJECT_ID });

    const outcome = await createUploadToolDefinitions(deps).createUploadSlot.execute(input, ctx);

    expect(deps.uploadSlotService.issue).toHaveBeenCalledWith(ctx, input);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.export).toBeNull();
    expect(outcome.data).toMatchObject({
      slotId: SLOT_ID,
      uploadUrl: UPLOAD_URL,
      uploadToken: TOKEN,
      method: 'PUT',
      expiresAt: '2026-11-28T00:05:00.000Z',
      expiresInSeconds: 300,
      maxBytes: UPLOAD_SLOT_MAX_BYTES,
      headers: {
        Authorization: 'Bearer <uploadToken>',
        'Content-Type': 'application/pdf',
        'Content-Length': '<ファイルのバイト数>',
      },
    });
    expect(outcome.data.howToUpload).toContain('PUT');
    expect(outcome.data.howToUpload).toContain('300 秒');
    expect(outcome.data.howToUpload).toContain(`${UPLOAD_SLOT_MAX_BYTES} バイト`);
    expect(outcome.data.howToUpload).toContain('register_received_quotation');
    // トークンは uploadToken の欄だけ（URL・説明・ヘッダーの例には入らない）
    const { uploadToken: _token, ...rest } = outcome.data;
    expect(JSON.stringify(rest)).not.toContain(TOKEN);
  });

  it('表に収める形は書き込みの範囲の 1 件で、読み取りの印を付けない', () => {
    const tools = createUploadTools(depsWith({ allowed: true, projectId: PROJECT_ID }));

    expect(tools).toHaveLength(1);
    expect(tools[0]?.name).toBe(CREATE_UPLOAD_SLOT_TOOL_NAME);
    expect(tools[0]?.scope).toBe('write');
    expect(tools[0]?.meta.annotations.readOnlyHint).toBe(false);
    expect(tools[0]?.meta.description).toMatch(/（範囲：書き込み）$/);
  });

  it('表の操作として回すと、トークンを結果の中だけに返し、記録もログも残さない', async () => {
    const [tool] = createUploadTools(depsWith({ allowed: true, projectId: PROJECT_ID }));
    const runDeps: RunToolDeps & { exportAudit: { record: ReturnType<typeof vi.fn> } } = {
      exportAudit: { record: vi.fn().mockResolvedValue({ ok: true, value: { recordId: 'r' } }) },
      budget: createResultBudget({ tool: 'run', target: {}, paging: 'list' }),
      logger: { error: vi.fn() },
    };

    const result = await tool!.run(input, ctx, runDeps);

    expect(result.isError).not.toBe(true);
    const block = result.content[0];
    const data = JSON.parse(block?.type === 'text' ? block.text : '{}') as { uploadToken?: string };
    expect(data.uploadToken).toBe(TOKEN);
    expect(runDeps.exportAudit.record).not.toHaveBeenCalled();
    expect(runDeps.logger.error).not.toHaveBeenCalled();
  });
});
