/**
 * @fileoverview アップロード先の発行の操作の入力のスキーマ（claude-connector タスク 5.2）
 *
 * - connector 専用の JSON 向けのスキーマ。知らない欄は欄の名前を示して拒む
 * - 種類・ファイル名の上限・用途は、発行のサービス（UploadSlotService.issue）の検査と同じ値を使う。
 *   種類は画面のスキーマの `as const` の定数で enum にし、操作の一覧の JSON Schema に受ける種類を出す
 *   （サービスの定数と同じ値であることは単体の試験 upload-tools.schemas.test.ts が確かめる）
 * - `z.preprocess` は使わない（操作の一覧の JSON Schema への変換を崩さないため）
 *
 * Requirements (claude-connector): 9.1, 9.8
 * Design: UploadTools（create_upload_slot）, ToolErrors（入力の検査）
 */

import { z } from 'zod';
import { ALLOWED_MIME_TYPES } from '../../schemas/received-quotation.schema.js';
import {
  UPLOAD_PURPOSES,
  UPLOAD_SLOT_FILE_NAME_MAX_LENGTH,
} from '../upload/upload-slot.service.js';

/**
 * 入力の全体（オブジェクト）の誤りの文。知らない欄は欄の名前を示す（zod の英語の既定の文を出さない）
 */
const inputObjectError: z.core.$ZodErrorMap = (issue) =>
  issue.code === 'unrecognized_keys'
    ? `知らない欄があります（${issue.keys.join(', ')}）。この操作が受ける欄だけを渡してください`
    : '入力はオブジェクトで渡してください';

const CONTENT_TYPE_MESSAGE = `受領見積書に添付できる種類（${ALLOWED_MIME_TYPES.join(', ')}）にしてください`;

export const createUploadSlotInputSchema = z.strictObject(
  {
    projectId: z.uuid('案件の ID の形が正しくありません').describe('原本を添える案件の ID'),
    purpose: z
      .enum(UPLOAD_PURPOSES, `用途は ${UPLOAD_PURPOSES.join(', ')} を指定してください`)
      .describe('アップロード先の用途。受領見積書の原本は received_quotation_original'),
    fileName: z
      .string('ファイル名は文字で指定してください')
      .min(1, 'ファイル名が空です')
      .max(
        UPLOAD_SLOT_FILE_NAME_MAX_LENGTH,
        `ファイル名は ${UPLOAD_SLOT_FILE_NAME_MAX_LENGTH} 字までです`
      )
      .describe('上げるファイルの名前（受領見積書の原本の名前として残る）'),
    contentType: z
      .enum(ALLOWED_MIME_TYPES, CONTENT_TYPE_MESSAGE)
      .describe(
        `上げるファイルの種類（${ALLOWED_MIME_TYPES.join(', ')} のいずれか）。上げるときの Content-Type と同じにする`
      ),
  },
  { error: inputObjectError }
);

export type CreateUploadSlotInput = z.infer<typeof createUploadSlotInputSchema>;
