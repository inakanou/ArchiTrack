/**
 * @fileoverview 権限チェックミドルウェア
 *
 * Requirements:
 * - 21.1: APIエンドポイントにアクセスする際、必要な権限を検証
 * - 21.2: ユーザーが必要な権限を持たない場合、403 Forbiddenエラーを返す
 * - 21.7: 権限チェックに失敗した場合、監査ログに記録
 *
 * Design Patterns:
 * - Higher-Order Function: ミドルウェアファクトリーパターン
 * - Dependency Injection: RBACServiceとPrismaClientを注入可能
 * - 注入が無いときは Redis の権限キャッシュを持つ共有の RBACService（getSharedRBACService）を使う
 */

import type { Request, Response, NextFunction } from 'express';
import type { PrismaClient } from '../generated/prisma/client.js';
import { RBACService, getSharedRBACService } from '../services/rbac.service.js';
import { snapshotAuditActor } from '../services/audit-log.service.js';
import getPrismaClient from '../db.js';
import redisConnection from '../redis.js';
import logger from '../utils/logger.js';
import { isDatabaseConnectionTimeout } from '../utils/db-connection-timeout.js';
import { getClientIp } from './client-ip.js';
import { observeSecurityAnomaly } from '../services/security-anomaly-monitor.service.js';

/**
 * 権限チェックミドルウェアファクトリー
 *
 * 指定された権限を持っているかチェックするミドルウェアを生成します。
 *
 * @param permission - 必要な権限（例: "adr:read", "user:create"）
 * @param rbacService - RBACServiceインスタンス（テスト用オプション。省略時は共有のインスタンス）
 * @param prismaClient - PrismaClientインスタンス（テスト用オプション）
 * @returns Expressミドルウェア関数
 *
 * @example
 * ```typescript
 * app.get('/api/adr/:id',
 *   authenticate,
 *   requirePermission('adr:read'),
 *   getADRHandler
 * );
 * ```
 */
export function requirePermission(
  permission: string,
  rbacService?: RBACService,
  prismaClient?: PrismaClient
) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // 認証チェック（req.userが存在するか）
      if (!req.user) {
        logger.warn({ permission }, 'Permission check failed: user not authenticated');
        res.status(401).json({
          error: 'UNAUTHORIZED',
          message: 'Authentication required',
        });
        return;
      }

      const { userId } = req.user;

      // RBACServiceとPrismaClientインスタンスを取得（テスト時は注入されたものを使用）
      const client = prismaClient || getPrismaClient();
      // 注入が無ければ、Redis の権限キャッシュを持つ共有の RBACService を使う（要件21.9 / 24.2、タスク36.2）。
      // キャッシュの無効化（roles.routes.ts / user-roles.routes.ts）も同じインスタンスを使う。
      // PrismaClient だけを注入したときは、そのクライアントで同じキャッシュを読み書きする
      const service =
        rbacService ||
        (prismaClient
          ? new RBACService(prismaClient, () => redisConnection.getClient())
          : getSharedRBACService());

      // 権限チェック
      const hasPermission = await service.hasPermission(userId, permission);

      if (!hasPermission) {
        logger.warn(
          { userId, email: req.user.email, permission },
          'Permission check failed: insufficient permissions'
        );

        // 権限の拒否を異常の検知へ送る（要件43.2。計数を待たない）
        observeSecurityAnomaly({
          signal: 'permission_denied',
          sourceIp: getClientIp(req),
          userId,
        });

        // 監査ログに記録
        await recordPermissionCheckFailure(
          userId,
          permission,
          getClientIp(req),
          req.get('user-agent') || 'unknown',
          client
        );

        res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Insufficient permissions',
          required: permission,
        });
        return;
      }

      // 権限チェック成功
      logger.debug({ userId, permission }, 'Permission check passed');
      next();
    } catch (error) {
      // DB 接続のタイムアウトはエラーハンドラーの 503（Problem Details）へ渡す（要件24.1）。
      // ログはエラーハンドラーが残すため、ここでは記録しない
      if (isDatabaseConnectionTimeout(error)) {
        next(error);
        return;
      }
      logger.error({ err: error, permission, userId: req.user?.userId }, 'Permission check error');
      res.status(500).json({
        error: 'INTERNAL_ERROR',
        message: 'Failed to check permissions',
      });
    }
  };
}

/**
 * 権限チェック失敗の記録に添える任意の識別（claude-connector 要件3.4）
 */
export interface PermissionCheckFailureOptions {
  /** 外部アプリ（Claude のコネクタ等）の client_id。渡したときだけ metadata に残す */
  externalClientId?: string;
}

/**
 * 権限チェック失敗を監査ログに記録
 *
 * Express の要求に依存しない。画面の経路（requirePermission）と、要求を持たない経路
 * （claude-connector の操作の判定）が同じ形で記録するために共有する（要件21.7、claude-connector 要件3.4）。
 * 記録の失敗は例外を投げない
 *
 * @param actorId - アクターID（ユーザーID）
 * @param requiredPermission - 必要な権限
 * @param ip - IPアドレス
 * @param userAgent - User-Agent
 * @param prismaClient - PrismaClientインスタンス（省略時は共有のクライアント）
 * @param options - 任意の識別（外部アプリの識別子）
 */
export async function recordPermissionCheckFailure(
  actorId: string,
  requiredPermission: string,
  ip: string,
  userAgent: string,
  prismaClient: PrismaClient = getPrismaClient(),
  options: PermissionCheckFailureOptions = {}
): Promise<void> {
  const { externalClientId } = options;
  try {
    await prismaClient.auditLog.create({
      data: {
        action: 'PERMISSION_CHECK_FAILED',
        actorId,
        // 実行者の写し（要件40.7）
        ...(await snapshotAuditActor(prismaClient, actorId)),
        targetType: 'Permission',
        targetId: requiredPermission,
        metadata: {
          required: requiredPermission,
          ip,
          userAgent,
          ...(externalClientId !== undefined ? { externalClientId } : {}),
        },
      },
    });
  } catch (error) {
    // 監査ログ記録失敗はエラーをスローせずログに記録
    logger.error({ err: error, actorId, requiredPermission }, 'Failed to record audit log');
  }
}
