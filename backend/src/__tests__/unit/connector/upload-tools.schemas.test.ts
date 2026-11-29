/**
 * @fileoverview アップロード先の発行の操作の入力のスキーマの単体の試験（claude-connector タスク 5.2）
 *
 * - contentType の受ける種類が、発行のサービス（UploadSlotService.issue）が使う受領見積書のサービスの定数と同じ値であること
 * - 操作の一覧の JSON Schema で、contentType が受ける種類の enum として示されること
 * - 用途・ファイル名の上限は発行のサービスと同じ値で検査し、知らない欄は欄の名前を示して拒むこと
 *
 * Requirements (claude-connector): 9.1, 9.6
 */

import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { ALLOWED_MIME_TYPES as SCHEMA_ALLOWED_MIME_TYPES } from '../../../schemas/received-quotation.schema.js';
import { ALLOWED_MIME_TYPES as SERVICE_ALLOWED_MIME_TYPES } from '../../../services/received-quotation.service.js';
import { createUploadSlotInputSchema } from '../../../connector/tools/upload-tools.schemas.js';
import {
  UPLOAD_PURPOSES,
  UPLOAD_SLOT_FILE_NAME_MAX_LENGTH,
} from '../../../connector/upload/upload-slot.service.js';

describe('create_upload_slot の入力のスキーマ', () => {
  it('受ける種類は、発行のサービスの検査が使う定数と同じ値である', () => {
    expect([...SCHEMA_ALLOWED_MIME_TYPES]).toEqual([...SERVICE_ALLOWED_MIME_TYPES]);
    expect(createUploadSlotInputSchema.shape.contentType.options).toEqual([
      ...SERVICE_ALLOWED_MIME_TYPES,
    ]);
  });

  it('JSON Schema で contentType が受ける種類の enum として示される', () => {
    const jsonSchema = z.toJSONSchema(createUploadSlotInputSchema, { io: 'input' });
    expect(jsonSchema.properties?.contentType).toMatchObject({
      type: 'string',
      enum: [...SERVICE_ALLOWED_MIME_TYPES],
    });
  });

  it('受けない種類は日本語の文で拒む', () => {
    const parsed = createUploadSlotInputSchema.safeParse({
      projectId: '00000000-0000-4000-8000-000000000000',
      purpose: 'received_quotation_original',
      fileName: 'a.gif',
      contentType: 'image/gif',
    });
    expect(parsed.success).toBe(false);
    const issue = parsed.error?.issues[0];
    expect(issue?.path).toEqual(['contentType']);
    expect(issue?.message).toContain('受領見積書に添付できる種類');
  });

  it('用途は received_quotation_original だけを受け、ファイル名は 1〜上限の字を受ける', () => {
    const base = {
      projectId: '00000000-0000-4000-8000-000000000000',
      purpose: 'received_quotation_original',
      fileName: 'あ'.repeat(UPLOAD_SLOT_FILE_NAME_MAX_LENGTH),
      contentType: 'application/pdf',
    };
    expect(createUploadSlotInputSchema.safeParse(base).success).toBe(true);
    expect(createUploadSlotInputSchema.shape.purpose.options).toEqual([...UPLOAD_PURPOSES]);

    const wrongPurpose = createUploadSlotInputSchema.safeParse({ ...base, purpose: 'other' });
    expect(wrongPurpose.error?.issues[0]?.message).toBe(
      '用途は received_quotation_original を指定してください'
    );
    expect(
      createUploadSlotInputSchema.safeParse({ ...base, fileName: '' }).error?.issues[0]?.message
    ).toBe('ファイル名が空です');
    expect(
      createUploadSlotInputSchema.safeParse({
        ...base,
        fileName: 'あ'.repeat(UPLOAD_SLOT_FILE_NAME_MAX_LENGTH + 1),
      }).error?.issues[0]?.message
    ).toBe(`ファイル名は ${UPLOAD_SLOT_FILE_NAME_MAX_LENGTH} 字までです`);
  });

  it('知らない欄は欄の名前を示して拒み、オブジェクトでない入力は日本語の文で拒む', () => {
    const unknownKey = createUploadSlotInputSchema.safeParse({
      projectId: '00000000-0000-4000-8000-000000000000',
      purpose: 'received_quotation_original',
      fileName: 'a.pdf',
      contentType: 'application/pdf',
      fileBase64: 'AAAA',
    });
    expect(unknownKey.error?.issues[0]?.message).toBe(
      '知らない欄があります（fileBase64）。この操作が受ける欄だけを渡してください'
    );
    expect(createUploadSlotInputSchema.safeParse('a.pdf').error?.issues[0]?.message).toBe(
      '入力はオブジェクトで渡してください'
    );
  });
});
