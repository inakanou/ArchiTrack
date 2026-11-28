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
 * - 受け取り（beginReceive・completeReceive・abortReceive。タスク 5.3）：本文を読む前に、トークン・大きさの申告・種類を照合し、
 *   発行済みかつ期限の前の行だけを条件つきの更新で受け取り中にする（1 回限り）。そのあと読み切った本文の SHA-256 を求めて
 *   仮置きに保存し、上げ済みにする。途中で失敗したら発行済みに戻さず失敗にする
 *
 * - 後始末（purgeExpired。タスク 5.5）：発行から 1 時間を過ぎた行と仮置きのファイルを消す。使用中から 5 分の間の行（登録の途中）は
 *   次の回に回す。定期処理（upload-cleanup.job.ts）が毎時 40 分に呼ぶ
 * 判定（閲覧範囲と見積依頼の編集の権限）は操作の側（create_upload_slot・register_received_quotation）が行う。
 *
 * Requirements (claude-connector): 3.3, 9.2, 9.3, 9.4, 9.5, 9.6, 9.9, 9.10, 10.3
 * Design: Connector / Upload > UploadSlotService, UploadCleanupJob
 */

import { createHash, randomBytes, randomUUID } from 'crypto';
import type { Logger } from 'pino';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { IAuditLogService } from '../../types/audit-log.types.js';
import type { StorageProvider } from '../../storage/storage-provider.interface.js';
import type { Result } from '../../types/result.js';
import {
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE,
  computeOriginalFingerprint,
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

/** 発行から後始末の対象になるまで（1 時間。要件9.9） */
export const UPLOAD_SLOT_RETENTION_MS = 60 * 60 * 1000;

/** 使用中にしてから後始末の対象にしない間（5 分。登録の途中で消さない） */
export const UPLOAD_SLOT_CLAIM_GRACE_MS = 5 * 60 * 1000;

/** 後始末が 1 回の問い合わせで読む行の件数 */
export const UPLOAD_SLOT_PURGE_BATCH_SIZE = 100;

/** トークンの乱数のバイト数（256 ビット） */
const TOKEN_BYTES = 32;

/** 発行の監査の対象の種類（対象は案件） */
const ISSUE_AUDIT_TARGET_TYPE = 'Project';

/** アップロード先の識別子の形（発行は randomUUID）。形の違う識別子は照合せずに見つからないものとする */
const SLOT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** アップロード先のサービスが使うファイルの保存先（仮置きの保存・取り出し・削除） */
export type UploadSlotStorage = Pick<StorageProvider, 'upload' | 'get' | 'delete'>;

/**
 * 呼ぶたびに保存先を解決する保存先を作る（app.ts は起動の時点で保存先が未設定でも経路を載せられる）
 *
 * @param resolve - 保存先を返す関数（未設定なら null）
 * @returns 未設定のまま使うと例外を投げる保存先
 */
export function createLazyUploadSlotStorage(
  resolve: () => UploadSlotStorage | null
): UploadSlotStorage {
  const required = (): UploadSlotStorage => {
    const storage = resolve();
    if (storage === null) {
      throw new Error('Storage provider is not configured. Check environment settings.');
    }
    return storage;
  };
  return {
    upload: (key, data, options) => required().upload(key, data, options),
    get: (key) => required().get(key),
    delete: (key) => required().delete(key),
  };
}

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

/** 本文を読む前の照合の入力（受け口が要求の見出しから作る） */
export interface BeginReceiveInput {
  readonly slotId: string;
  /** `Authorization: Bearer` のトークン（無い・Bearer でなければ null） */
  readonly token: string | null;
  /** `Content-Type` の種類（引数を除き小文字にしたもの。無ければ null） */
  readonly contentType: string | null;
  /** `Content-Length`（無ければ null） */
  readonly contentLength: number | null;
}

/** 本文を読む前の照合の結果。通れば受け取り中になっている */
export type BeginReceiveResult =
  | { readonly ok: true; readonly slotId: string }
  | { readonly ok: false; readonly status: 401 | 404 | 409 | 411 | 413 | 415 };

/** 本文を読んだ後の受け取りの結果 */
export type ReceiveResult =
  | { readonly ok: true; readonly slotId: string; readonly sha256: string; readonly size: number }
  | { readonly ok: false; readonly status: 400 | 413 };

export interface UploadSlotServiceDeps {
  readonly prisma: PrismaClient;
  readonly storage: UploadSlotStorage;
  readonly auditLogService: Pick<IAuditLogService, 'createLog'>;
  /** ConnectorConfig の公開の origin（NODE_ENV が development・test 以外では https が設定の解決で保証される。9.3） */
  readonly publicOrigin: string;
  readonly logger?: Pick<Logger, 'error' | 'warn'>;
}

/** 後始末の結果 */
export interface PurgeExpiredResult {
  /** 消した行の数 */
  readonly removedRows: number;
  /** 格納先のある行について、仮置きのファイルを消した数（既に無かったものを含む） */
  readonly removedFiles: number;
  /** 仮置きのファイルを消せずに残した行の数（次の回に消す） */
  readonly failedRows: number;
}

export interface PurgeExpiredDeps {
  readonly prisma: PrismaClient;
  readonly storage: Pick<UploadSlotStorage, 'delete'>;
  readonly logger?: Pick<Logger, 'error'>;
  readonly batchSize?: number;
}

/**
 * 後始末の対象の条件：発行から 1 時間を過ぎ、使用中から 5 分の間（登録の途中）でないもの
 */
function purgeableWhere(now: Date): Prisma.ConnectorUploadSlotWhereInput {
  const claimGraceStart = new Date(now.getTime() - UPLOAD_SLOT_CLAIM_GRACE_MS);
  return {
    issuedAt: { lt: new Date(now.getTime() - UPLOAD_SLOT_RETENTION_MS) },
    OR: [
      { status: { not: 'CLAIMED' } },
      { claimedAt: null },
      { claimedAt: { lt: claimGraceStart } },
    ],
  };
}

/**
 * 発行から 1 時間を過ぎた行と仮置きのファイルを消す（9.9）。使用中から 5 分の間の行は次の回に回す。
 *
 * 1 行ずつ次の順で行う。何度呼んでも結果は変わらず、途中で止まっても次の回に残りを消す
 * 1. 条件つきの更新で失敗にする（その後の使用・受け取りの完了を通さない。条件に合わなくなっていれば飛ばす）
 * 2. 仮置きのファイルを消す（既に無ければ正常）。消せなければ行を残して記録し、次の回に回す
 * 3. 行を消す
 *
 * @param deps - データベースと仮置きの保存先
 * @param now - 期限の判定の基準の時刻
 */
export async function purgeExpiredUploadSlots(
  deps: PurgeExpiredDeps,
  now: Date
): Promise<PurgeExpiredResult> {
  const log = deps.logger ?? logger;
  const batchSize = deps.batchSize ?? UPLOAD_SLOT_PURGE_BATCH_SIZE;
  const where = purgeableWhere(now);
  let removedRows = 0;
  let removedFiles = 0;
  let failedRows = 0;
  let afterId: string | null = null;

  for (;;) {
    const batch: Array<{ id: string; storageKey: string | null }> =
      await deps.prisma.connectorUploadSlot.findMany({
        where: afterId === null ? where : { AND: [where, { id: { gt: afterId } }] },
        select: { id: true, storageKey: true },
        orderBy: { id: 'asc' },
        take: batchSize,
      });
    if (batch.length === 0) {
      break;
    }
    afterId = batch[batch.length - 1]?.id ?? afterId;

    for (const slot of batch) {
      const { count } = await deps.prisma.connectorUploadSlot.updateMany({
        where: { AND: [where, { id: slot.id }] },
        data: { status: 'FAILED' },
      });
      if (count === 0) {
        // 読んだ後に使用中になった（登録の途中）か、先に消された
        continue;
      }

      const keys = new Set([stagingKeyOf(slot.id), slot.storageKey ?? stagingKeyOf(slot.id)]);
      try {
        for (const key of keys) {
          await deps.storage.delete(key);
        }
      } catch (err) {
        failedRows += 1;
        log.error({ err, slotId: slot.id }, 'Failed to delete connector upload staging file');
        continue;
      }
      if (slot.storageKey !== null) {
        removedFiles += 1;
      }

      const deleted = await deps.prisma.connectorUploadSlot.deleteMany({
        where: { id: slot.id },
      });
      removedRows += deleted.count;
    }

    if (batch.length < batchSize) {
      break;
    }
  }

  return { removedRows, removedFiles, failedRows };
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
  private readonly storage: UploadSlotStorage;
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
   * 本文を読む前の照合（9.5, 9.6）。次の順に確かめ、通れば発行済みかつ期限の前の行だけを受け取り中にする（1 回限り）
   * 1. トークンが無ければ 401
   * 2. 識別子とトークンの SHA-256 が一致する行が無ければ 404（別のアップロード先のトークンも 404）
   * 3. 大きさの申告が無ければ 411、上限を超えれば 413
   * 4. 種類が発行の時と違えば 415
   * 5. 発行済みかつ期限の前でなければ 409（使用済み・期限切れ・受け取り中・失敗）
   *
   * 1〜4 で拒んだときは行を変えない（同じアップロード先で正しく送り直せる）
   */
  async beginReceive(
    input: BeginReceiveInput,
    now: Date = new Date()
  ): Promise<BeginReceiveResult> {
    if (input.token === null || input.token === '') {
      return { ok: false, status: 401 };
    }
    if (!SLOT_ID_PATTERN.test(input.slotId)) {
      return { ok: false, status: 404 };
    }
    const slot = await this.prisma.connectorUploadSlot.findFirst({
      where: { id: input.slotId, tokenHash: hashUploadToken(input.token) },
      select: { contentType: true },
    });
    if (slot === null) {
      return { ok: false, status: 404 };
    }
    if (input.contentLength === null) {
      return { ok: false, status: 411 };
    }
    if (input.contentLength > UPLOAD_SLOT_MAX_BYTES) {
      return { ok: false, status: 413 };
    }
    if (input.contentType !== slot.contentType) {
      return { ok: false, status: 415 };
    }
    const { count } = await this.prisma.connectorUploadSlot.updateMany({
      where: { id: input.slotId, status: 'ISSUED', expiresAt: { gt: now } },
      data: { status: 'RECEIVING' },
    });
    if (count === 0) {
      return { ok: false, status: 409 };
    }
    return { ok: true, slotId: input.slotId };
  }

  /**
   * 読み切った本文を受け取る（9.4, 9.6）。上限を超える（413）・申告と違う（400）ときは保存せずに失敗にする。
   * 受け取れたら SHA-256 を求めて仮置きに保存し、上げ済みにする。保存に失敗したら失敗にして例外を投げ直す
   *
   * @param slotId - `beginReceive` が受け取り中にしたアップロード先
   * @param body - 読み切った本文
   * @param declaredLength - 要求の `Content-Length`
   */
  async completeReceive(
    slotId: string,
    body: Buffer,
    declaredLength: number
  ): Promise<ReceiveResult> {
    if (body.length > UPLOAD_SLOT_MAX_BYTES) {
      await this.abortReceive(slotId);
      return { ok: false, status: 413 };
    }
    if (body.length !== declaredLength) {
      await this.abortReceive(slotId);
      return { ok: false, status: 400 };
    }

    const sha256 = computeOriginalFingerprint(body);
    const key = stagingKeyOf(slotId);
    try {
      await this.storage.upload(key, body);
    } catch (error) {
      await this.abortReceive(slotId);
      throw error;
    }

    const { count } = await this.prisma.connectorUploadSlot.updateMany({
      where: { id: slotId, status: 'RECEIVING' },
      data: {
        status: 'UPLOADED',
        sizeBytes: body.length,
        sha256,
        storageKey: key,
        uploadedAt: new Date(),
      },
    });
    if (count === 0) {
      // 受け取りの途中で行が消された（後始末）か失敗にされた。置いたファイルは残さない
      try {
        await this.storage.delete(key);
      } catch (err) {
        this.logger.error({ err, slotId }, 'Failed to delete connector upload staging file');
      }
      throw new Error('Connector upload slot is no longer receiving');
    }
    return { ok: true, slotId, sha256, size: body.length };
  }

  /**
   * 受け取りの途中の失敗（本文の読み取りの失敗・切断・保存の失敗）で、受け取り中を失敗にする。
   * 発行済みには戻さない（1 回限り。利用者は新しいアップロード先を発行し直す）
   */
  async abortReceive(slotId: string): Promise<void> {
    await this.prisma.connectorUploadSlot.updateMany({
      where: { id: slotId, status: 'RECEIVING' },
      data: { status: 'FAILED' },
    });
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
   * 発行から 1 時間を過ぎた行と仮置きのファイルを消す（9.9）。詳細は purgeExpiredUploadSlots
   */
  async purgeExpired(now: Date): Promise<PurgeExpiredResult> {
    return purgeExpiredUploadSlots(
      { prisma: this.prisma, storage: this.storage, logger: this.logger },
      now
    );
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
