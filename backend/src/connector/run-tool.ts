/**
 * @fileoverview すべての操作が通る共通の手順と、型を保つ操作の定義の関数（claude-connector タスク 2.6）
 *
 * runTool の手順（design §runTool）
 *   1. `execute` を呼ぶ。投げた例外は `ToolErrors.fromUnknown` で替え、例外の文を結果に出さない（4.5, 3.6）
 *   2. 返す JSON と画像を `ResultBudget.measure` で測り、150,000 文字を超えれば `RESULT_TOO_LARGE` にし記録しない（4.1）
 *   3. `export` があれば、実際に返す件数と ID で外部アプリつきの出力の記録をする（3.1, 3.5）
 *   4. 記録が範囲外なら `NOT_FOUND`、記録の失敗（例外を含む）なら `INTERNAL` にし、データを返さない
 *   5. `content` の text の塊に JSON、画像は image の塊で返す。`structuredContent` は使わない
 * - 読み取りの操作が `export` を返さなかったときも、記録の無い出力をしないため `INTERNAL` にする
 * - 失敗のログには要求の ID・操作の名前・エラーの種類に加えて利用者の ID を残す（design §Monitoring）
 *
 * Requirements: 3.1, 3.5, 4.1, 4.3, 4.5
 * Design: runTool, defineTool, RunToolDeps
 */

import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Logger } from 'pino';
import type { ExportRecordInput } from '../services/export-audit.service.js';
import {
  toAuditRequestContext,
  type ConnectorCallContext,
  type ConnectorError,
  type ConnectorErrorCode,
  type RegisteredTool,
  type RunToolDeps,
  type ToolDefinition,
  type ToolImage,
} from './connector.types.js';
import { createToolError, formatToolError, fromServiceError, fromUnknown } from './tool-errors.js';

const FAILURE_LOG_MESSAGE = 'connector tool failed';

/** 失敗のログに利用者の ID を足す logger（例外の文は fromUnknown が入れない） */
function withUserId(logger: Pick<Logger, 'error'>, userId: string): Pick<Logger, 'error'> {
  const error = (obj: unknown, msg?: string): void => {
    if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
      logger.error({ ...obj, userId }, msg ?? FAILURE_LOG_MESSAGE);
    } else {
      logger.error({ userId }, typeof obj === 'string' ? obj : FAILURE_LOG_MESSAGE);
    }
  };
  return { error };
}

/** 例外ではない失敗（記録の失敗・記録の欠け・大きさの超過）を残す */
function logFailure(
  def: { readonly name: string },
  ctx: ConnectorCallContext,
  deps: RunToolDeps,
  code: ConnectorErrorCode,
  reason: string
): void {
  deps.logger.error(
    {
      requestId: ctx.request.requestId,
      tool: def.name,
      userId: ctx.principal.userId,
      code,
      reason,
    },
    FAILURE_LOG_MESSAGE
  );
}

function errorResult(error: ConnectorError): CallToolResult {
  return formatToolError(error);
}

function buildContent(text: string, images: readonly ToolImage[]): CallToolResult['content'] {
  return [
    { type: 'text', text },
    ...images.map((image) => ({
      type: 'image' as const,
      data: image.base64,
      mimeType: image.mimeType,
    })),
  ];
}

/**
 * すべての操作を同じ手順で通す。例外を投げず、失敗は `isError: true` の結果で返す
 */
export async function runTool<I, O>(
  def: ToolDefinition<I, O>,
  input: I,
  ctx: ConnectorCallContext,
  deps: RunToolDeps
): Promise<CallToolResult> {
  const errorContext = {
    requestId: ctx.request.requestId,
    tool: def.name,
    logger: withUserId(deps.logger, ctx.principal.userId),
  };

  try {
    const outcome = await def.execute(input, ctx);
    if (!outcome.ok) {
      return errorResult(outcome.error);
    }

    if (outcome.export === null && def.scope === 'read') {
      logFailure(def, ctx, deps, 'INTERNAL', 'missing_export_record');
      return errorResult(createToolError('INTERNAL'));
    }

    const images = outcome.images ?? [];
    const text = JSON.stringify(outcome.data);
    if (deps.budget.measure(text, images) > deps.budget.maxChars) {
      logFailure(def, ctx, deps, 'RESULT_TOO_LARGE', 'result_exceeds_max_chars');
      return errorResult(createToolError('RESULT_TOO_LARGE'));
    }

    if (outcome.export !== null) {
      const recordInput: ExportRecordInput = {
        kind: outcome.export.kind,
        projectId: outcome.export.projectId,
        targetIds: [...outcome.export.targetIds],
        itemCount: outcome.export.itemCount,
        externalClientId: ctx.principal.clientId,
      };
      const recorded = await deps.exportAudit.record(
        ctx.principal.userId,
        recordInput,
        toAuditRequestContext(ctx.request)
      );
      if (!recorded.ok) {
        if (recorded.error.type === 'PROJECT_OUT_OF_SCOPE') {
          return errorResult(createToolError('NOT_FOUND'));
        }
        logFailure(def, ctx, deps, 'INTERNAL', 'export_record_failed');
        return errorResult(createToolError('INTERNAL'));
      }
    }

    return { content: buildContent(text, images) };
  } catch (error) {
    return errorResult(fromUnknown(error, errorContext));
  }
}

/**
 * 型引数を保ったまま操作を定義し、表に収める消去した形（RegisteredTool）にする。
 * `run` は入力のスキーマで検査し、通らなければ欄と理由を返す（4.3）。通れば検査の済んだ入力で runTool を呼ぶ
 */
export function defineTool<I, O>(def: ToolDefinition<I, O>): RegisteredTool {
  return {
    name: def.name,
    scope: def.scope,
    inputSchema: def.inputSchema,
    meta: { title: def.title, description: def.description, annotations: def.annotations },
    async run(rawInput, ctx, deps) {
      const parsed = def.inputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return errorResult(fromServiceError(parsed.error) ?? createToolError('VALIDATION_FAILED'));
      }
      return runTool(def, parsed.data, ctx, deps);
    },
  };
}
