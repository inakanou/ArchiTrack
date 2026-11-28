/**
 * @fileoverview 使われなかったアップロード先の後始末の定期処理の単体の試験（claude-connector タスク 5.5）
 *
 * - 毎時 40 分に動く繰り返しジョブとして名前と時刻の式を持つ
 * - 実行のはじめに保存先を解決し、未設定なら行もファイルも消さずに処理を失敗にする（Bull の再試行と通知に回す）
 * - 保存先があれば、与えた時刻から 1 時間を過ぎた行を後始末の対象にして消し、結果を返す（9.9）
 * - 保存先と時刻を省けば、本番の保存先と現在の時刻を使う
 *
 * DB は偽物にする（実 DB での行とファイルの後始末は connector-upload-cleanup の統合の試験）。
 *
 * Requirements (claude-connector): 9.9
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../storage/index.js', () => ({ getStorageProvider: vi.fn() }));

import type { PrismaClient } from '../../../generated/prisma/client.js';
import { getStorageProvider } from '../../../storage/index.js';
import {
  CONNECTOR_UPLOAD_CLEANUP_CRON,
  CONNECTOR_UPLOAD_CLEANUP_JOB_NAME,
  createConnectorUploadCleanupRun,
} from '../../../connector/upload/upload-cleanup.job.js';
import { UPLOAD_SLOT_RETENTION_MS } from '../../../connector/upload/upload-slot.service.js';

const NOW = new Date('2026-11-28T03:40:00.000Z');
const SLOT_ID = '77777777-7777-4777-8777-777777777777';

function fakePrisma(rows: Array<{ id: string; storageKey: string | null }>) {
  const slot = {
    findMany: vi.fn().mockResolvedValueOnce(rows).mockResolvedValue([]),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  return { prisma: { connectorUploadSlot: slot } as unknown as PrismaClient, slot };
}

describe('後始末の定期処理（9.9）', () => {
  beforeEach(() => {
    vi.mocked(getStorageProvider).mockReset();
  });

  it('毎時 40 分に動く繰り返しジョブである', () => {
    expect(CONNECTOR_UPLOAD_CLEANUP_JOB_NAME).toBe('connector-upload-cleanup');
    expect(CONNECTOR_UPLOAD_CLEANUP_CRON).toBe('40 * * * *');
  });

  it('保存先が未設定なら、行もファイルも消さずに失敗にする', async () => {
    const { prisma, slot } = fakePrisma([{ id: SLOT_ID, storageKey: null }]);
    const run = createConnectorUploadCleanupRun(
      prisma,
      () => null,
      () => NOW
    );

    await expect(run()).rejects.toThrow(
      'Connector upload cleanup requires a configured storage provider'
    );
    expect(slot.findMany).not.toHaveBeenCalled();
    expect(slot.deleteMany).not.toHaveBeenCalled();
  });

  it('与えた時刻から 1 時間を過ぎた行と仮置きのファイルを消し、結果を返す', async () => {
    const { prisma, slot } = fakePrisma([
      { id: SLOT_ID, storageKey: `connector-uploads/${SLOT_ID}` },
    ]);
    const storage = { delete: vi.fn().mockResolvedValue(undefined) };
    const run = createConnectorUploadCleanupRun(
      prisma,
      () => storage,
      () => NOW
    );

    await expect(run()).resolves.toEqual({ removedRows: 1, removedFiles: 1, failedRows: 0 });

    const where = slot.findMany.mock.calls[0]?.[0]?.where as {
      issuedAt: { lt: Date };
    };
    expect(where.issuedAt.lt).toEqual(new Date(NOW.getTime() - UPLOAD_SLOT_RETENTION_MS));
    expect(storage.delete).toHaveBeenCalledWith(`connector-uploads/${SLOT_ID}`);
    expect(slot.deleteMany).toHaveBeenCalledWith({ where: { id: SLOT_ID } });
  });

  it('保存先と時刻を省けば、本番の保存先と現在の時刻を使い、解決は実行のたびに行う', async () => {
    const storage = { delete: vi.fn().mockResolvedValue(undefined) };
    vi.mocked(getStorageProvider).mockReturnValue(
      storage as unknown as ReturnType<typeof getStorageProvider>
    );
    const { prisma, slot } = fakePrisma([]);
    const before = Date.now();
    const run = createConnectorUploadCleanupRun(prisma);

    expect(getStorageProvider).not.toHaveBeenCalled();
    await expect(run()).resolves.toEqual({ removedRows: 0, removedFiles: 0, failedRows: 0 });

    expect(getStorageProvider).toHaveBeenCalledTimes(1);
    const where = slot.findMany.mock.calls[0]?.[0]?.where as { issuedAt: { lt: Date } };
    const cutoff = where.issuedAt.lt.getTime() + UPLOAD_SLOT_RETENTION_MS;
    expect(cutoff).toBeGreaterThanOrEqual(before);
    expect(cutoff).toBeLessThanOrEqual(Date.now());
  });
});
