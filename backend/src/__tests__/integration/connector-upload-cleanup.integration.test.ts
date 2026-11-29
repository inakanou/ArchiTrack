/**
 * @fileoverview 使われなかったアップロード先の後始末の統合検証（claude-connector タスク 5.5）
 *
 * テスト用の実データベースとローカルのストレージで、定期処理の処理の関数（createConnectorUploadCleanupRun）を
 * 時刻を進めて直に呼んで確かめる。
 * - 発行から 1 時間を過ぎた行と仮置きのファイルを消す。状態（発行済み・受け取り中・上げ済み・使用済み・失敗・
 *   使用中から 5 分を過ぎたもの）を問わない（9.9）
 * - 使用中から 5 分の間の行（登録の途中）は、次の回に回す
 * - 仮置きのファイルが既に無くても正常として扱う
 * - 仮置きのファイルを消せなかった行は残し、次の回で消す
 * - 2 度呼んでも安全である（冪等）
 *
 * 後始末は表の全体を対象にするので、他の試験の行（2026 年の時刻）に触れないよう、この試験の行は 2020 年の時刻で作り、
 * 基準の時刻もその近くに置く。
 *
 * Requirements (claude-connector): 9.9
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { randomUUID } from 'crypto';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { validateEnv } from '../../config/env.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

// 環境変数を初期化（サービスのインポート前に実行）
validateEnv();

import getPrismaClient from '../../db.js';
import { LocalStorageProvider } from '../../storage/local-storage.provider.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { UploadSlotService, stagingKeyOf } from '../../connector/upload/upload-slot.service.js';
import type { UploadSlotStorage } from '../../connector/upload/upload-slot.service.js';
import type { ConnectorCallContext } from '../../connector/connector.types.js';
import {
  CONNECTOR_UPLOAD_CLEANUP_CRON,
  CONNECTOR_UPLOAD_CLEANUP_JOB_NAME,
  createConnectorUploadCleanupRun,
} from '../../connector/upload/upload-cleanup.job.js';

const MARK = 'test-cc55-upload-cleanup';
const CLIENT_ID = `${MARK}-client`;
const USER_ID = `${MARK}-user`;
const PROJECT_ID = `${MARK}-project`;
const PDF = 'application/pdf';

/** 他の試験の行（2026 年）より前の基準の時刻 */
const BASE = new Date('2020-01-01T00:00:00.000Z');
const MINUTE = 60 * 1000;

function at(minutesFromBase: number): Date {
  return new Date(BASE.getTime() + minutesFromBase * MINUTE);
}

const NOW = at(61);

function contextOf(userId: string): ConnectorCallContext {
  return {
    principal: {
      userId,
      clientId: CLIENT_ID,
      connectionId: `${MARK}-conn`,
      scopes: ['read', 'write'],
    },
    request: {
      requestId: `${MARK}-req`,
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.55',
      userAgent: 'Claude-User/1.0',
    },
    now: NOW,
  };
}

type SlotStatus = 'ISSUED' | 'RECEIVING' | 'UPLOADED' | 'CLAIMED' | 'CONSUMED' | 'FAILED';

describe('使われなかったアップロード先の後始末（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let storageRoot: string;
  let storage: LocalStorageProvider;

  /** 行を直に作る。withFile なら仮置きのファイルも置く */
  async function createSlot(options: {
    issuedAtMinutes: number;
    status: SlotStatus;
    claimedAtMinutes?: number;
    withFile?: boolean;
  }): Promise<string> {
    const id = randomUUID();
    const key = stagingKeyOf(id);
    const issuedAt = at(options.issuedAtMinutes);
    if (options.withFile === true) {
      await storage.upload(key, Buffer.from(`%PDF-1.4 ${id}`), { contentType: PDF });
    }
    await prisma.connectorUploadSlot.create({
      data: {
        id,
        tokenHash: randomUUID().replace(/-/g, '').padEnd(64, '0'),
        userId: USER_ID,
        clientId: CLIENT_ID,
        projectId: PROJECT_ID,
        purpose: 'received_quotation_original',
        fileName: '見積書.pdf',
        contentType: PDF,
        status: options.status,
        storageKey: options.withFile === true ? key : null,
        issuedAt,
        expiresAt: new Date(issuedAt.getTime() + 5 * MINUTE),
        claimedAt: options.claimedAtMinutes === undefined ? null : at(options.claimedAtMinutes),
      },
    });
    return id;
  }

  function slotService(): UploadSlotService {
    return new UploadSlotService({
      prisma,
      storage,
      auditLogService: new AuditLogService({ prisma }),
      publicOrigin: 'https://architrack.example.test',
    });
  }

  async function rowExists(id: string): Promise<boolean> {
    return (await prisma.connectorUploadSlot.findUnique({ where: { id } })) !== null;
  }

  async function fileExists(id: string): Promise<boolean> {
    return storage.exists(stagingKeyOf(id));
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    storageRoot = await mkdtemp(join(tmpdir(), 'cc55-upload-cleanup-'));
    storage = new LocalStorageProvider({ basePath: storageRoot });
    await storage.initialize();
  });

  afterEach(async () => {
    await prisma.connectorUploadSlot.deleteMany({ where: { clientId: CLIENT_ID } });
  });

  afterAll(async () => {
    await rm(storageRoot, { recursive: true, force: true });
  });

  it('定期処理の名前と周期（毎時 40 分）を持つ', () => {
    expect(CONNECTOR_UPLOAD_CLEANUP_JOB_NAME).toBe('connector-upload-cleanup');
    expect(CONNECTOR_UPLOAD_CLEANUP_CRON).toBe('40 * * * *');
  });

  /**
   * @requirement claude-connector/REQ-9.9
   */
  it('発行から 1 時間を過ぎた行と仮置きのファイルを状態を問わず消し、1 時間の前のものは残す', async () => {
    // 基準の時刻 + 0 分に発行したもの（後始末の時刻は + 61 分）
    const issued = await createSlot({ issuedAtMinutes: 0, status: 'ISSUED' });
    const receiving = await createSlot({ issuedAtMinutes: 0, status: 'RECEIVING' });
    const uploaded = await createSlot({ issuedAtMinutes: 0, status: 'UPLOADED', withFile: true });
    const consumed = await createSlot({
      issuedAtMinutes: 0,
      status: 'CONSUMED',
      claimedAtMinutes: 3,
      withFile: true,
    });
    const failed = await createSlot({ issuedAtMinutes: 0, status: 'FAILED', withFile: true });
    // 使用中のまま 5 分を過ぎた（登録が止まった）もの
    const staleClaimed = await createSlot({
      issuedAtMinutes: 0,
      status: 'CLAIMED',
      claimedAtMinutes: 55,
      withFile: true,
    });
    // 発行から 1 時間の前（+ 2 分に発行 → 59 分）のもの
    const recent = await createSlot({ issuedAtMinutes: 2, status: 'UPLOADED', withFile: true });

    const run = createConnectorUploadCleanupRun(
      prisma,
      () => storage,
      () => at(61)
    );
    const result = await run();

    for (const id of [issued, receiving, uploaded, consumed, failed, staleClaimed]) {
      expect(await rowExists(id)).toBe(false);
      expect(await fileExists(id)).toBe(false);
    }
    expect(await rowExists(recent)).toBe(true);
    expect(await fileExists(recent)).toBe(true);
    expect(result).toEqual({ removedRows: 6, removedFiles: 4, failedRows: 0 });
  });

  /**
   * @requirement claude-connector/REQ-9.9
   */
  it('使用中から 5 分の間の行（登録の途中）は、発行から 1 時間を過ぎても残し、次の回に消す', async () => {
    const claiming = await createSlot({
      issuedAtMinutes: 0,
      status: 'CLAIMED',
      claimedAtMinutes: 58,
      withFile: true,
    });

    // + 61 分：使用中から 3 分なので残す
    const first = await createConnectorUploadCleanupRun(
      prisma,
      () => storage,
      () => at(61)
    )();
    expect(first).toEqual({ removedRows: 0, removedFiles: 0, failedRows: 0 });
    expect(await prisma.connectorUploadSlot.findUnique({ where: { id: claiming } })).toMatchObject({
      status: 'CLAIMED',
    });
    expect(await fileExists(claiming)).toBe(true);

    // 次の回（+ 121 分）：使用中から 63 分なので消す
    const next = await createConnectorUploadCleanupRun(
      prisma,
      () => storage,
      () => at(121)
    )();
    expect(next).toEqual({ removedRows: 1, removedFiles: 1, failedRows: 0 });
    expect(await rowExists(claiming)).toBe(false);
    expect(await fileExists(claiming)).toBe(false);
  });

  /**
   * @requirement claude-connector/REQ-9.9
   */
  it('仮置きのファイルが既に無くても、行を消して正常に終える', async () => {
    const id = await createSlot({ issuedAtMinutes: 0, status: 'UPLOADED', withFile: true });
    await storage.delete(stagingKeyOf(id));

    const result = await createConnectorUploadCleanupRun(
      prisma,
      () => storage,
      () => at(61)
    )();

    expect(await rowExists(id)).toBe(false);
    expect(result).toEqual({ removedRows: 1, removedFiles: 1, failedRows: 0 });
  });

  /**
   * @requirement claude-connector/REQ-9.9
   */
  it('2 度呼んでも安全で、2 度目は何も消さない', async () => {
    const id = await createSlot({ issuedAtMinutes: 0, status: 'UPLOADED', withFile: true });
    const recent = await createSlot({ issuedAtMinutes: 30, status: 'UPLOADED', withFile: true });
    const run = createConnectorUploadCleanupRun(
      prisma,
      () => storage,
      () => at(61)
    );

    await expect(run()).resolves.toEqual({ removedRows: 1, removedFiles: 1, failedRows: 0 });
    await expect(run()).resolves.toEqual({ removedRows: 0, removedFiles: 0, failedRows: 0 });

    expect(await rowExists(id)).toBe(false);
    expect(await rowExists(recent)).toBe(true);
    expect(await fileExists(recent)).toBe(true);
  });

  /**
   * @requirement claude-connector/REQ-9.9
   */
  it('仮置きのファイルを消せなかった行は残して他を消し、次の回に消す（使用はもう通らない）', async () => {
    const broken = await createSlot({ issuedAtMinutes: 0, status: 'UPLOADED', withFile: true });
    const other = await createSlot({ issuedAtMinutes: 0, status: 'UPLOADED', withFile: true });
    const failingStorage: UploadSlotStorage = {
      upload: (key, data, options) => storage.upload(key, data, options),
      get: (key) => storage.get(key),
      delete: async (key) => {
        if (key === stagingKeyOf(broken)) {
          throw new Error('storage is temporarily unavailable');
        }
        await storage.delete(key);
      },
    };

    const first = await createConnectorUploadCleanupRun(
      prisma,
      () => failingStorage,
      () => at(61)
    )();

    expect(first).toEqual({ removedRows: 1, removedFiles: 1, failedRows: 1 });
    expect(await rowExists(other)).toBe(false);
    // 消せなかった行は残る。もう上げ済みではないので、使用（claim）は通らない
    expect(await prisma.connectorUploadSlot.findUnique({ where: { id: broken } })).toMatchObject({
      status: 'FAILED',
    });
    expect(await fileExists(broken)).toBe(true);
    const claimed = await slotService().claim(contextOf(USER_ID), {
      slotId: broken,
      projectId: PROJECT_ID,
      purpose: 'received_quotation_original',
    });
    expect(claimed.ok).toBe(false);
    expect(claimed.ok ? null : claimed.error.code).toBe('UPLOAD_SLOT_UNAVAILABLE');

    // 次の回には消える
    const next = await createConnectorUploadCleanupRun(
      prisma,
      () => storage,
      () => at(121)
    )();
    expect(next).toEqual({ removedRows: 1, removedFiles: 1, failedRows: 0 });
    expect(await rowExists(broken)).toBe(false);
    expect(await fileExists(broken)).toBe(false);
  });

  /**
   * @requirement claude-connector/REQ-9.9
   */
  it('UploadSlotService.purgeExpired も同じ後始末を行う', async () => {
    const id = await createSlot({ issuedAtMinutes: 0, status: 'UPLOADED', withFile: true });
    const service = new UploadSlotService({
      prisma,
      storage,
      auditLogService: new AuditLogService({ prisma }),
      publicOrigin: 'https://architrack.example.test',
    });

    await expect(service.purgeExpired(at(61))).resolves.toEqual({
      removedRows: 1,
      removedFiles: 1,
      failedRows: 0,
    });
    expect(await rowExists(id)).toBe(false);
    expect(await fileExists(id)).toBe(false);
  });

  /**
   * @requirement claude-connector/REQ-9.9
   */
  it('claimedAt の無い使用中の行は、猶予の対象にせず 1 時間を過ぎたら消す', async () => {
    const id = await createSlot({ issuedAtMinutes: 0, status: 'CLAIMED', withFile: true });
    const recent = await createSlot({ issuedAtMinutes: 2, status: 'CLAIMED', withFile: true });

    const result = await createConnectorUploadCleanupRun(
      prisma,
      () => storage,
      () => at(61)
    )();

    expect(result).toEqual({ removedRows: 1, removedFiles: 1, failedRows: 0 });
    expect(await rowExists(id)).toBe(false);
    expect(await fileExists(id)).toBe(false);
    expect(await rowExists(recent)).toBe(true);
  });

  /**
   * @requirement claude-connector/REQ-9.9
   */
  it('ファイルの保存先が設定されていなければ、行もファイルも消さずに処理を失敗にする（Bull の再試行と Sentry に任せる）', async () => {
    const id = await createSlot({ issuedAtMinutes: 0, status: 'UPLOADED', withFile: true });

    const run = createConnectorUploadCleanupRun(
      prisma,
      () => null,
      () => at(61)
    );

    await expect(run()).rejects.toThrow('storage provider');
    expect(await rowExists(id)).toBe(true);
    expect(await prisma.connectorUploadSlot.findUnique({ where: { id } })).toMatchObject({
      status: 'UPLOADED',
    });
    expect(await fileExists(id)).toBe(true);
  });
});
