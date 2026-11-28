/**
 * @fileoverview 1 回限りのアップロード先の発行・使用・戻し・使用済み（claude-connector タスク 5.1）
 *
 * - 発行：受領見積書の画面で添付できる種類だけに、5 分の期限・10MB の上限のアップロード先を作る。
 *   トークンは 32 バイトの乱数（base64url）で、表には SHA-256 だけを残す。URL は公開の origin から作り、
 *   トークンを入れない（`Authorization: Bearer` で送らせる）。発行を監査に残し、トークンと URL は残さない
 * - 使用（claim）：持ち主・案件・用途・上げ済みの条件つきの更新で 1 回に限って使用中にし、仮置きのファイルを返す。
 *   別の利用者の識別子は、存在しないものと同じエラーにする
 * - 戻し（release）：登録が失敗したら使用中を上げ済みに戻す（同じ識別子でやり直せる）
 * - 使用済み（consume）：登録が成功したら使用済みにして仮置きを消す。行が先に消されていても正常として扱う
 *
 * 受け取り（beginReceive・completeReceive）はタスク 5.3、後始末（purgeExpired）はタスク 5.5 が足す。
 * 判定（閲覧範囲と見積依頼の編集の権限）は操作の側（create_upload_slot・register_received_quotation）が行う。
 *
 * Requirements: 3.3, 9.2, 9.3, 9.6, 9.10, 10.3
 * Design: Connector / Upload > UploadSlotService
 */

import { createHash, randomBytes, randomUUID } from 'crypto';
import type { Logger } from 'pino';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { IAuditLogService } from '../../types/audit-log.types.js';
import type { StorageProvider } from '../../storage/storage-provider.interface.js';
import type { Result } from '../../types/result.js';
import {
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE,
  type FileInfo,
} from '../../services/received-quotation.service.js';
import logger from '../../utils/logger.js';
import { toAuditRequestContext } from '../connector.types.js';
import type { ConnectorCallContext, ConnectorError } from '../connector.types.js';
import { createToolError } from '../tool-errors.js';

/** アップロード先の用途 */
export const UPLOAD_PURPOSES = ['received_quotation_original'] as const;
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

/** 発行から受け取りの期限まで（5 分。要件9.2） */
export const UPLOAD_SLOT_TTL_MS = 5 * 60 * 1000;

/** 受け取る大きさの上限（受領見積書の画面と同じ 10MB。要件9.2・9.6） */
export const UPLOAD_SLOT_MAX_BYTES = MAX_FILE_SIZE;

/** ファイル名の長さの上限（UTF-16 の単位） */
export const UPLOAD_SLOT_FILE_NAME_MAX_LENGTH = 255;

/** 受け口の経路の接頭辞。URL は `${publicOrigin}${UPLOAD_ROUTE_PREFIX}/${slotId}` */
export const UPLOAD_ROUTE_PREFIX = '/connector-uploads';

/** トークンの乱数のバイト数（256 ビット） */
const TOKEN_BYTES = 32;

/** 発行の監査の対象の種類（対象は案件） */
const ISSUE_AUDIT_TARGET_TYPE = 'Project';

/** 仮置きのファイルの格納先 */
export function stagingKeyOf(slotId: string): string {
  return `connector-uploads/${slotId}`;
}

/** トークンの SHA-256 の 16 進（表にはこれだけを残す） */
export function hashUploadToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface IssueUploadSlotInput {
  readonly projectId: string;
  readonly purpose: UploadPurpose;
  readonly fileName: string;
  readonly contentType: string;
}

export interface IssuedUploadSlot {
  readonly slotId: string;
  readonly uploadUrl: string;
  /**
   * `Authorization: Bearer` で送る値。操作の結果で 1 回だけ返す。表・監査・ログには残さない（3.6）
   */
  readonly token: string;
  readonly expiresAt: Date;
  readonly maxBytes: number;
}

export interface ClaimUploadSlotInput {
  readonly slotId: string;
  readonly projectId: string;
  readonly purpose: UploadPurpose;
}

export interface UploadSlotServiceDeps {
  readonly prisma: PrismaClient;
  readonly storage: Pick<StorageProvider, 'get' | 'delete'>;
  readonly auditLogService: Pick<IAuditLogService, 'createLog'>;
  /** ConnectorConfig の公開の origin（本番と staging では https が設定の解決で保証される。9.3） */
  readonly publicOrigin: string;
  readonly logger?: Pick<Logger, 'error' | 'warn'>;
}

/** 使えないアップロード先のエラー。どの理由でも同じ文にする（別の利用者の識別子を存在しないものと同じにする。9.10） */
function unavailable(): ConnectorError {
  return createToolError('UPLOAD_SLOT_UNAVAILABLE');
}

function validateIssueInput(input: IssueUploadSlotInput): ConnectorError | null {
  const fields: Array<{ path: string; reason: string }> = [];
  if (!ALLOWED_MIME_TYPES.includes(input.contentType)) {
    fields.push({
      path: 'contentType',
      reason: '受領見積書に添付できる種類（PDF・Excel・JPEG・PNG）にしてください',
    });
  }
  if (input.fileName.length === 0 || input.fileName.length > UPLOAD_SLOT_FILE_NAME_MAX_LENGTH) {
    fields.push({
      path: 'fileName',
      reason: `ファイル名は 1〜${UPLOAD_SLOT_FILE_NAME_MAX_LENGTH} 字にしてください`,
    });
  }
  return fields.length > 0 ? createToolError('VALIDATION_FAILED', { fields }) : null;
}

/**
 * 1 回限りのアップロード先のサービス
 */
export class UploadSlotService {
  private readonly prisma: PrismaClient;
  private readonly storage: Pick<StorageProvider, 'get' | 'delete'>;
  private readonly auditLogService: Pick<IAuditLogService, 'createLog'>;
  private readonly publicOrigin: string;
  private readonly logger: Pick<Logger, 'error' | 'warn'>;

  constructor(deps: UploadSlotServiceDeps) {
    this.prisma = deps.prisma;
    this.storage = deps.storage;
    this.auditLogService = deps.auditLogService;
    this.publicOrigin = deps.publicOrigin.replace(/\/+$/, '');
    this.logger = deps.logger ?? logger;
  }

  /**
   * アップロード先を発行し、発行を監査に残す（行と監査は同じ取引で書く）
   *
   * @returns 受け付けない種類・ファイル名の誤りは VALIDATION_FAILED（行も監査も作らない）
   */
  async issue(
    ctx: ConnectorCallContext,
    input: IssueUploadSlotInput
  ): Promise<Result<IssuedUploadSlot, ConnectorError>> {
    const invalid = validateIssueInput(input);
    if (invalid !== null) {
      return { ok: false, error: invalid };
    }

    const slotId = randomUUID();
    const token = randomBytes(TOKEN_BYTES).toString('base64url');
    const issuedAt = ctx.now;
    const expiresAt = new Date(issuedAt.getTime() + UPLOAD_SLOT_TTL_MS);

    await this.prisma.$transaction(async (tx) => {
      await tx.connectorUploadSlot.create({
        data: {
          id: slotId,
          tokenHash: hashUploadToken(token),
          userId: ctx.principal.userId,
          clientId: ctx.principal.clientId,
          projectId: input.projectId,
          purpose: input.purpose,
          fileName: input.fileName,
          contentType: input.contentType,
          issuedAt,
          expiresAt,
        },
      });
      // トークンと URL は残さない（3.3, 3.6）
      await this.auditLogService.createLog(
        {
          action: 'CONNECTOR_UPLOAD_ISSUED',
          actorId: ctx.principal.userId,
          targetType: ISSUE_AUDIT_TARGET_TYPE,
          targetId: input.projectId,
          metadata: {
            externalClientId: ctx.principal.clientId,
            projectId: input.projectId,
            purpose: input.purpose,
            expiresAt: expiresAt.toISOString(),
            slotId,
            ...toAuditRequestContext(ctx.request),
          },
        },
        tx
      );
    });

    return {
      ok: true,
      value: {
        slotId,
        uploadUrl: `${this.publicOrigin}${UPLOAD_ROUTE_PREFIX}/${slotId}`,
        token,
        expiresAt,
        maxBytes: UPLOAD_SLOT_MAX_BYTES,
      },
    };
  }

  /**
   * 上げ済みのアップロード先を、持ち主・案件・用途の条件つきの更新で 1 回に限って使用中にし、ファイルを返す。
   * 同時の使用は行の状態の比較で 1 つだけが勝つ
   *
   * @returns 条件に合わないとき（別の利用者・別の案件・別の用途・まだ上げていない・使用中・使用済み・存在しない）は
   *   すべて同じ UPLOAD_SLOT_UNAVAILABLE
   */
  async claim(
    ctx: ConnectorCallContext,
    input: ClaimUploadSlotInput
  ): Promise<Result<FileInfo, ConnectorError>> {
    const { count } = await this.prisma.connectorUploadSlot.updateMany({
      where: {
        id: input.slotId,
        userId: ctx.principal.userId,
        projectId: input.projectId,
        purpose: input.purpose,
        status: 'UPLOADED',
      },
      data: { status: 'CLAIMED', claimedAt: ctx.now },
    });
    if (count === 0) {
      return { ok: false, error: unavailable() };
    }

    const slot = await this.prisma.connectorUploadSlot.findUnique({
      where: { id: input.slotId },
      select: { storageKey: true, fileName: true, contentType: true },
    });
    if (slot === null) {
      // 使用中にした直後に行が消された（後始末は使用中の 5 分の間は消さないため通常は起きない）
      return { ok: false, error: unavailable() };
    }

    let buffer: Buffer | null;
    try {
      buffer = await this.storage.get(slot.storageKey ?? stagingKeyOf(input.slotId));
    } catch (error) {
      // 取り出せない一時の失敗は上げ済みに戻し、やり直せるようにする
      await this.release(input.slotId);
      throw error;
    }
    if (buffer === null) {
      // ファイルが無いものはもう使えない（1 回限り）
      await this.prisma.connectorUploadSlot.updateMany({
        where: { id: input.slotId, status: 'CLAIMED' },
        data: { status: 'FAILED' },
      });
      this.logger.warn({ slotId: input.slotId }, 'connector upload staging file is missing');
      return { ok: false, error: unavailable() };
    }

    return {
      ok: true,
      value: {
        buffer,
        originalName: slot.fileName,
        mimeType: slot.contentType,
        size: buffer.length,
      },
    };
  }

  /**
   * 登録が失敗したとき、使用中を上げ済みに戻す。使用中でなければ何もしない
   */
  async release(slotId: string): Promise<void> {
    await this.prisma.connectorUploadSlot.updateMany({
      where: { id: slotId, status: 'CLAIMED' },
      data: { status: 'UPLOADED', claimedAt: null },
    });
  }

  /**
   * 登録が成功したとき、使用済みにして仮置きのファイルを消す。
   * 後始末が先に行を消していて更新が 0 件でも正常として扱う（ファイルは claim の時点で読み終えている）。
   * 仮置きを消すのに失敗しても記録して続ける（後始末の定期処理が消す）
   */
  async consume(slotId: string): Promise<void> {
    const slot = await this.prisma.connectorUploadSlot.findUnique({
      where: { id: slotId },
      select: { storageKey: true },
    });
    await this.prisma.connectorUploadSlot.updateMany({
      where: { id: slotId, status: 'CLAIMED' },
      data: { status: 'CONSUMED', consumedAt: new Date() },
    });

    const key = slot?.storageKey ?? stagingKeyOf(slotId);
    try {
      await this.storage.delete(key);
    } catch (err) {
      this.logger.error({ err, slotId }, 'Failed to delete connector upload staging file');
    }
  }
}
