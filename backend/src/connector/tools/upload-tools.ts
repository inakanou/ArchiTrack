/**
 * @fileoverview アップロード先の発行の操作（claude-connector タスク 5.2）
 *
 * - create_upload_slot：案件の閲覧範囲と見積依頼の編集の権限を ConnectorGuard で確かめ（9.8）、
 *   UploadSlotService.issue で 1 回だけ使えるアップロード先を発行する（9.1）
 * - 結果は識別子・URL・トークン・期限・大きさの上限・送り方（PUT・Bearer・種類・大きさのヘッダー）を返す。
 *   トークンは応答で 1 回だけ返し、送り方の説明やヘッダーの例には入れない
 * - 書き込みの操作なので出力の記録を持たない（`export: null`）。発行の監査（CONNECTOR_UPLOAD_ISSUED）はサービスが残す。
 *   トークンと URL は結果の data の外（記録・ログ・誤りの文）に出さない（3.6）
 * - 書き込みの範囲の step-up は /mcp への登録（3.2）が `scope: 'write'` を見て付ける
 * - 操作の表（TOOL_DEFINITIONS）への登録はタスク 7 が行う
 *
 * Requirements (claude-connector): 9.1, 9.8
 * Design: UploadTools（Connector / Tools）、UploadSlotService
 */

import { CONNECTOR_TOOL_PERMISSIONS, type ConnectorGuard } from '../connector-guard.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  ToolAnnotations,
  ToolDefinition,
  ToolOutcome,
} from '../connector.types.js';
import { defineTool } from '../run-tool.js';
import { UPLOAD_SLOT_TTL_MS, type UploadSlotService } from '../upload/upload-slot.service.js';
import { createUploadSlotInputSchema, type CreateUploadSlotInput } from './upload-tools.schemas.js';

export const CREATE_UPLOAD_SLOT_TOOL_NAME = 'create_upload_slot';

/** 上げるときの HTTP のメソッド */
const UPLOAD_METHOD = 'PUT';

const WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

export interface UploadToolDeps {
  readonly guard: ConnectorGuard;
  readonly uploadSlotService: Pick<UploadSlotService, 'issue'>;
}

export interface CreateUploadSlotResult {
  readonly slotId: string;
  /** 上げる先。トークンは入っていない */
  readonly uploadUrl: string;
  /** `Authorization: Bearer` で送る値。この応答で 1 回だけ返す */
  readonly uploadToken: string;
  readonly method: typeof UPLOAD_METHOD;
  /** 受け取りの期限（ISO 8601） */
  readonly expiresAt: string;
  readonly expiresInSeconds: number;
  /** 受け取る大きさの上限（バイト） */
  readonly maxBytes: number;
  /** 送るヘッダー。トークンは `<uploadToken>` の置き場所で示す */
  readonly headers: {
    readonly Authorization: 'Bearer <uploadToken>';
    readonly 'Content-Type': string;
    readonly 'Content-Length': '<ファイルのバイト数>';
  };
  /** 送り方の説明 */
  readonly howToUpload: string;
}

export interface UploadToolDefinitions {
  readonly createUploadSlot: ToolDefinition<CreateUploadSlotInput, CreateUploadSlotResult>;
}

function howToUploadOf(maxBytes: number, expiresInSeconds: number): string {
  return [
    `uploadUrl に ${UPLOAD_METHOD} で、ファイルの中身をそのまま本文にして送る（multipart にしない）。`,
    'ヘッダーは headers のとおり（Authorization は Bearer の後に uploadToken を置く。Content-Type は発行のときの種類）。',
    `受け取るのは発行から ${expiresInSeconds} 秒の間に 1 回だけで、大きさは ${maxBytes} バイトまで。`,
    '応答の sha256 と size を確かめ、register_received_quotation の uploadSlotId に slotId を渡す。',
    '期限を過ぎたときや失敗したときは、このアップロード先は使えないので発行し直す。',
  ].join('');
}

/** アップロード先の発行の操作の定義を作る（execute を直に呼ぶ試験と、表への登録の両方に使う） */
export function createUploadToolDefinitions(deps: UploadToolDeps): UploadToolDefinitions {
  const createUploadSlot: ToolDefinition<CreateUploadSlotInput, CreateUploadSlotResult> = {
    name: CREATE_UPLOAD_SLOT_TOOL_NAME,
    title: 'アップロード先の発行',
    description:
      '受領見積書の原本（PDF・Excel・JPEG・PNG、10MB まで）を、会話に載せずにローカルから ArchiTrack へ上げるための 1 回限りのアップロード先を発行する。期限は発行から 5 分。結果の uploadUrl に PUT で、Authorization: Bearer <uploadToken> を付けて送る。トークンはこの応答でしか返らない（範囲：書き込み）',
    scope: 'write',
    inputSchema: createUploadSlotInputSchema,
    annotations: WRITE_ANNOTATIONS,

    async execute(
      input: CreateUploadSlotInput,
      ctx: ConnectorCallContext
    ): Promise<ToolOutcome<CreateUploadSlotResult>> {
      const decision = await deps.guard.authorize(
        ctx,
        CONNECTOR_TOOL_PERMISSIONS.create_upload_slot,
        { kind: 'project', projectId: input.projectId }
      );
      if (!decision.allowed) {
        return { ok: false, error: decision.error };
      }

      const issued = await deps.uploadSlotService.issue(ctx, {
        projectId: input.projectId,
        purpose: input.purpose,
        fileName: input.fileName,
        contentType: input.contentType,
      });
      if (!issued.ok) {
        return { ok: false, error: issued.error };
      }

      const slot = issued.value;
      const expiresInSeconds = UPLOAD_SLOT_TTL_MS / 1000;
      return {
        ok: true,
        data: {
          slotId: slot.slotId,
          uploadUrl: slot.uploadUrl,
          uploadToken: slot.token,
          method: UPLOAD_METHOD,
          expiresAt: slot.expiresAt.toISOString(),
          expiresInSeconds,
          maxBytes: slot.maxBytes,
          headers: {
            Authorization: 'Bearer <uploadToken>',
            'Content-Type': input.contentType,
            'Content-Length': '<ファイルのバイト数>',
          },
          howToUpload: howToUploadOf(slot.maxBytes, expiresInSeconds),
        },
        export: null,
      };
    },
  };

  return { createUploadSlot };
}

/** 操作の表（タスク 7）に収める形にしたアップロード先の操作 */
export function createUploadTools(deps: UploadToolDeps): readonly RegisteredTool[] {
  const definitions = createUploadToolDefinitions(deps);
  return [defineTool(definitions.createUploadSlot)];
}
