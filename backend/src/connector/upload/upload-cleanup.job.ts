/**
 * @fileoverview 使われなかったアップロード先の後始末の定期処理（claude-connector タスク 5.5）
 *
 * 定期処理の実行基盤（jobs/scheduled-job-runner.ts）から毎時 40 分（Asia/Tokyo）に呼ばれ、
 * 発行から 1 時間を過ぎた行と仮置きのファイルを消す（purgeExpiredUploadSlots）。使用中から 5 分の間の行
 * （登録の途中）は次の回に回す。毎時に動くので、発行から遅くとも 2 時間以内に消える。
 *
 * - 仮置きのファイルを消せなかった行は残して記録し（logger.error）、処理は成功として結果を返す。次の回でやり直す
 * - ファイルの保存先は実行のはじめに 1 度解決する。未設定なら行もファイルも消さずに処理を失敗にし、Bull の再試行の後に
 *   エラーログと Sentry へ送る（soft-deleted-project-purge.job.ts と同じ形）
 *
 * Requirements (claude-connector): 9.9
 * Design: Connector / Upload > UploadCleanupJob
 */

import type { PrismaClient } from '../../generated/prisma/client.js';
import { getStorageProvider } from '../../storage/index.js';
import {
  purgeExpiredUploadSlots,
  type PurgeExpiredResult,
  type UploadSlotStorage,
} from './upload-slot.service.js';

/** 定期処理のジョブ名（繰り返しジョブの識別子を兼ねる） */
export const CONNECTOR_UPLOAD_CLEANUP_JOB_NAME = 'connector-upload-cleanup';

/** 毎時 40 分（Asia/Tokyo） */
export const CONNECTOR_UPLOAD_CLEANUP_CRON = '40 * * * *';

/**
 * 後始末の処理を返す
 *
 * @param prisma - データベースのクライアント
 * @param resolveStorage - 仮置きの保存先を返す（既定は本番の保存先。未設定なら null）
 * @param clock - 現在の時刻
 * @returns 処理。保存先が設定されていないときは例外を投げる
 */
export function createConnectorUploadCleanupRun(
  prisma: PrismaClient,
  resolveStorage: () => Pick<UploadSlotStorage, 'delete'> | null = getStorageProvider,
  clock: () => Date = () => new Date()
): () => Promise<PurgeExpiredResult> {
  return async () => {
    const storage = resolveStorage();
    if (storage === null) {
      throw new Error('Connector upload cleanup requires a configured storage provider');
    }
    return purgeExpiredUploadSlots({ prisma, storage }, clock());
  };
}
