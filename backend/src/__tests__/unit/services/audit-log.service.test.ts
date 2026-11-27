/**
 * 監査ログサービスの単体テスト
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { PrismaClient } from '../../../generated/prisma/client.js';
import { AuditLogService, snapshotAuditActor } from '../../../services/audit-log.service.js';
import {
  CreateAuditLogInput,
  AuditLogFilter,
  AuditLogInfo,
  AuditLogAction,
  TRADING_PARTNER_AUDIT_ACTIONS,
  TradingPartnerAuditAction,
  TRADING_PARTNER_TARGET_TYPE,
  SECURITY_REMEDIATION_AUDIT_ACTIONS,
  EXTERNAL_APP_AUDIT_ACTIONS,
  CONNECTOR_AUDIT_ACTIONS,
} from '../../../types/audit-log.types.js';

// PrismaClientのモック
const mockPrisma = {
  auditLog: {
    create: vi.fn(),
    findMany: vi.fn(),
  },
  user: {
    findUnique: vi.fn(),
  },
} as unknown as PrismaClient;

describe('AuditLogService', () => {
  let service: AuditLogService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AuditLogService({ prisma: mockPrisma });
  });

  describe('createLog', () => {
    it('監査ログを作成できること', async () => {
      const input: CreateAuditLogInput = {
        action: 'USER_CREATED',
        actorId: 'user-123',
        targetType: 'User',
        targetId: 'user-456',
        before: null,
        after: { email: 'test@example.com', displayName: 'Test User' },
        metadata: { ip: '127.0.0.1', userAgent: 'Test Browser' },
      };

      const mockCreatedLog = {
        id: 'log-123',
        action: 'USER_CREATED',
        actorId: 'user-123',
        actorEmail: null,
        actorDisplayName: null,
        targetType: 'User',
        targetId: 'user-456',
        before: null,
        after: { email: 'test@example.com', displayName: 'Test User' },
        metadata: { ip: '127.0.0.1', userAgent: 'Test Browser' },
        createdAt: new Date('2025-11-10T00:00:00Z'),
      };

      (mockPrisma.auditLog.create as ReturnType<typeof vi.fn>).mockResolvedValue(mockCreatedLog);

      const result = await service.createLog(input);

      expect(result).toEqual(mockCreatedLog);
    });

    it('メタデータなしで監査ログを作成できること', async () => {
      const input: CreateAuditLogInput = {
        action: 'ROLE_CREATED',
        actorId: 'admin-123',
        targetType: 'Role',
        targetId: 'role-456',
        before: null,
        after: { name: 'New Role', description: 'Test role' },
      };

      const mockCreatedLog = {
        id: 'log-456',
        action: 'ROLE_CREATED',
        actorId: 'admin-123',
        actorEmail: null,
        actorDisplayName: null,
        targetType: 'Role',
        targetId: 'role-456',
        before: null,
        after: { name: 'New Role', description: 'Test role' },
        metadata: null,
        createdAt: new Date('2025-11-10T01:00:00Z'),
      };

      (mockPrisma.auditLog.create as ReturnType<typeof vi.fn>).mockResolvedValue(mockCreatedLog);

      const result = await service.createLog(input);

      expect(result.metadata).toBeNull();
      expect(result).toEqual(mockCreatedLog);
    });

    it('変更前後の値を記録できること', async () => {
      const input: CreateAuditLogInput = {
        action: 'USER_UPDATED',
        actorId: 'user-123',
        targetType: 'User',
        targetId: 'user-456',
        before: { displayName: 'Old Name' },
        after: { displayName: 'New Name' },
      };

      const mockCreatedLog = {
        id: 'log-789',
        action: 'USER_UPDATED',
        actorId: 'user-123',
        actorEmail: null,
        actorDisplayName: null,
        targetType: 'User',
        targetId: 'user-456',
        before: { displayName: 'Old Name' },
        after: { displayName: 'New Name' },
        metadata: null,
        createdAt: new Date('2025-11-10T02:00:00Z'),
      };

      (mockPrisma.auditLog.create as ReturnType<typeof vi.fn>).mockResolvedValue(mockCreatedLog);

      const result = await service.createLog(input);

      expect(result.before).toEqual({ displayName: 'Old Name' });
      expect(result.after).toEqual({ displayName: 'New Name' });
    });
  });

  describe('実行者の写し（要件40.7）', () => {
    const input: CreateAuditLogInput = {
      action: 'USER_UPDATED',
      actorId: 'user-123',
      targetType: 'User',
      targetId: 'user-456',
    };

    it('記録時に実行者のメールアドレスと表示名を写す', async () => {
      (mockPrisma.user.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({
        email: 'actor@example.com',
        displayName: '実行者',
      });
      (mockPrisma.auditLog.create as ReturnType<typeof vi.fn>).mockResolvedValue({
        id: 'log-1',
        action: 'USER_UPDATED',
        actorId: 'user-123',
        actorEmail: 'actor@example.com',
        actorDisplayName: '実行者',
        targetType: 'User',
        targetId: 'user-456',
        before: null,
        after: null,
        metadata: null,
        createdAt: new Date('2025-11-10T00:00:00Z'),
      });

      const result = await service.createLog(input);

      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'user-123' },
        select: { email: true, displayName: true },
      });
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            actorId: 'user-123',
            actorEmail: 'actor@example.com',
            actorDisplayName: '実行者',
          }),
        })
      );
      expect(result.actorEmail).toBe('actor@example.com');
      expect(result.actorDisplayName).toBe('実行者');
    });

    it('トランザクションを渡すと、写しを同じトランザクションで読む', async () => {
      const tx = {
        user: {
          findUnique: vi.fn().mockResolvedValue({ email: 'tx@example.com', displayName: 'TX' }),
        },
        auditLog: {
          create: vi.fn().mockResolvedValue({
            id: 'log-2',
            action: 'USER_UPDATED',
            actorId: 'user-123',
            actorEmail: 'tx@example.com',
            actorDisplayName: 'TX',
            targetType: 'User',
            targetId: 'user-456',
            before: null,
            after: null,
            metadata: null,
            createdAt: new Date('2025-11-10T00:00:00Z'),
          }),
        },
      };

      await service.createLog(input, tx as unknown as Parameters<AuditLogService['createLog']>[1]);

      expect(tx.user.findUnique).toHaveBeenCalledOnce();
      expect(tx.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ actorEmail: 'tx@example.com', actorDisplayName: 'TX' }),
        })
      );
      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
      expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('実行者が利用者に無いときは写しを空にする', async () => {
      (mockPrisma.user.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);

      await expect(snapshotAuditActor(mockPrisma, 'missing')).resolves.toEqual({
        actorEmail: null,
        actorDisplayName: null,
      });
    });

    it('実行者が無いときは利用者を読まずに写しを空にする', async () => {
      await expect(snapshotAuditActor(mockPrisma, null)).resolves.toEqual({
        actorEmail: null,
        actorDisplayName: null,
      });
      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('getLogs', () => {
    it('全ての監査ログを取得できること', async () => {
      const mockLogs: AuditLogInfo[] = [
        {
          id: 'log-1',
          action: 'USER_CREATED',
          actorId: 'user-123',
          actorEmail: null,
          actorDisplayName: null,
          targetType: 'User',
          targetId: 'user-456',
          before: null,
          after: { email: 'test1@example.com' },
          metadata: null,
          createdAt: new Date('2025-11-10T00:00:00Z'),
        },
        {
          id: 'log-2',
          action: 'USER_UPDATED',
          actorId: 'user-123',
          actorEmail: null,
          actorDisplayName: null,
          targetType: 'User',
          targetId: 'user-456',
          before: { displayName: 'Old' },
          after: { displayName: 'New' },
          metadata: null,
          createdAt: new Date('2025-11-10T01:00:00Z'),
        },
      ];

      (mockPrisma.auditLog.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(mockLogs);

      const result = await service.getLogs();

      expect(mockPrisma.auditLog.findMany).toHaveBeenCalledWith({
        where: {},
        select: {
          id: true,
          action: true,
          actorId: true,
          actorEmail: true,
          actorDisplayName: true,
          targetType: true,
          targetId: true,
          before: true,
          after: true,
          metadata: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(result).toEqual(mockLogs);
    });

    it('actorIdでフィルタリングできること', async () => {
      const filter: AuditLogFilter = { actorId: 'user-123' };
      const mockLogs: AuditLogInfo[] = [
        {
          id: 'log-1',
          action: 'USER_CREATED',
          actorId: 'user-123',
          actorEmail: null,
          actorDisplayName: null,
          targetType: 'User',
          targetId: 'user-456',
          before: null,
          after: { email: 'test@example.com' },
          metadata: null,
          createdAt: new Date('2025-11-10T00:00:00Z'),
        },
      ];

      (mockPrisma.auditLog.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(mockLogs);

      const result = await service.getLogs(filter);

      expect(mockPrisma.auditLog.findMany).toHaveBeenCalledWith({
        where: { actorId: 'user-123' },
        select: {
          id: true,
          action: true,
          actorId: true,
          actorEmail: true,
          actorDisplayName: true,
          targetType: true,
          targetId: true,
          before: true,
          after: true,
          metadata: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(result).toEqual(mockLogs);
    });

    it('targetIdでフィルタリングできること', async () => {
      const filter: AuditLogFilter = { targetId: 'role-123' };
      const mockLogs: AuditLogInfo[] = [
        {
          id: 'log-1',
          action: 'ROLE_UPDATED',
          actorId: 'admin-123',
          actorEmail: null,
          actorDisplayName: null,
          targetType: 'Role',
          targetId: 'role-123',
          before: '{"name":"Old Role"}',
          after: '{"name":"New Role"}',
          metadata: null,
          createdAt: new Date('2025-11-10T00:00:00Z'),
        },
      ];

      (mockPrisma.auditLog.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(mockLogs);

      const result = await service.getLogs(filter);

      expect(mockPrisma.auditLog.findMany).toHaveBeenCalledWith({
        where: { targetId: 'role-123' },
        select: {
          id: true,
          action: true,
          actorId: true,
          actorEmail: true,
          actorDisplayName: true,
          targetType: true,
          targetId: true,
          before: true,
          after: true,
          metadata: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(result).toEqual(mockLogs);
    });

    it('actionでフィルタリングできること', async () => {
      const filter: AuditLogFilter = { action: 'LOGIN_SUCCESS' };
      const mockLogs: AuditLogInfo[] = [
        {
          id: 'log-1',
          action: 'LOGIN_SUCCESS',
          actorId: 'user-123',
          actorEmail: null,
          actorDisplayName: null,
          targetType: 'User',
          targetId: 'user-123',
          before: null,
          after: null,
          metadata: '{"ip":"127.0.0.1"}',
          createdAt: new Date('2025-11-10T00:00:00Z'),
        },
      ];

      (mockPrisma.auditLog.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(mockLogs);

      const result = await service.getLogs(filter);

      expect(mockPrisma.auditLog.findMany).toHaveBeenCalledWith({
        where: { action: 'LOGIN_SUCCESS' },
        select: {
          id: true,
          action: true,
          actorId: true,
          actorEmail: true,
          actorDisplayName: true,
          targetType: true,
          targetId: true,
          before: true,
          after: true,
          metadata: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(result).toEqual(mockLogs);
    });

    it('日付範囲でフィルタリングできること', async () => {
      const filter: AuditLogFilter = {
        startDate: '2025-11-10T00:00:00Z',
        endDate: '2025-11-11T00:00:00Z',
      };
      const mockLogs: AuditLogInfo[] = [
        {
          id: 'log-1',
          action: 'USER_CREATED',
          actorId: 'user-123',
          actorEmail: null,
          actorDisplayName: null,
          targetType: 'User',
          targetId: 'user-456',
          before: null,
          after: '{"email":"test@example.com"}',
          metadata: null,
          createdAt: new Date('2025-11-10T12:00:00Z'),
        },
      ];

      (mockPrisma.auditLog.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(mockLogs);

      const result = await service.getLogs(filter);

      expect(mockPrisma.auditLog.findMany).toHaveBeenCalledWith({
        where: {
          createdAt: {
            gte: new Date('2025-11-10T00:00:00Z'),
            lte: new Date('2025-11-11T00:00:00Z'),
          },
        },
        select: {
          id: true,
          action: true,
          actorId: true,
          actorEmail: true,
          actorDisplayName: true,
          targetType: true,
          targetId: true,
          before: true,
          after: true,
          metadata: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(result).toEqual(mockLogs);
    });

    it('複数条件でフィルタリングできること', async () => {
      const filter: AuditLogFilter = {
        actorId: 'user-123',
        action: 'USER_UPDATED',
        startDate: '2025-11-10T00:00:00Z',
      };
      const mockLogs: AuditLogInfo[] = [];

      (mockPrisma.auditLog.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(mockLogs);

      const result = await service.getLogs(filter);

      expect(mockPrisma.auditLog.findMany).toHaveBeenCalledWith({
        where: {
          actorId: 'user-123',
          action: 'USER_UPDATED',
          createdAt: {
            gte: new Date('2025-11-10T00:00:00Z'),
          },
        },
        select: {
          id: true,
          action: true,
          actorId: true,
          actorEmail: true,
          actorDisplayName: true,
          targetType: true,
          targetId: true,
          before: true,
          after: true,
          metadata: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(result).toEqual([]);
    });

    it('ページネーションが機能すること（skip/take）', async () => {
      const filter: AuditLogFilter = { skip: 10, take: 5 };
      const mockLogs: AuditLogInfo[] = [
        {
          id: 'log-11',
          action: 'USER_CREATED',
          actorId: 'user-123',
          actorEmail: null,
          actorDisplayName: null,
          targetType: 'User',
          targetId: 'user-456',
          before: null,
          after: '{"email":"test11@example.com"}',
          metadata: null,
          createdAt: new Date('2025-11-10T11:00:00Z'),
        },
      ];

      (mockPrisma.auditLog.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(mockLogs);

      const result = await service.getLogs(filter);

      expect(mockPrisma.auditLog.findMany).toHaveBeenCalledWith({
        where: {},
        select: {
          id: true,
          action: true,
          actorId: true,
          actorEmail: true,
          actorDisplayName: true,
          targetType: true,
          targetId: true,
          before: true,
          after: true,
          metadata: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        skip: 10,
        take: 5,
      });
      expect(result).toEqual(mockLogs);
    });
  });

  describe('exportLogs', () => {
    it('監査ログをJSON形式でエクスポートできること', async () => {
      const mockLogs: AuditLogInfo[] = [
        {
          id: 'log-1',
          action: 'USER_CREATED',
          actorId: 'user-123',
          actorEmail: null,
          actorDisplayName: null,
          targetType: 'User',
          targetId: 'user-456',
          before: null,
          after: '{"email":"test@example.com"}',
          metadata: '{"ip":"127.0.0.1"}',
          createdAt: new Date('2025-11-10T00:00:00Z'),
        },
        {
          id: 'log-2',
          action: 'USER_UPDATED',
          actorId: 'user-123',
          actorEmail: null,
          actorDisplayName: null,
          targetType: 'User',
          targetId: 'user-456',
          before: '{"displayName":"Old"}',
          after: '{"displayName":"New"}',
          metadata: null,
          createdAt: new Date('2025-11-10T01:00:00Z'),
        },
      ];

      (mockPrisma.auditLog.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(mockLogs);

      const result = await service.exportLogs();

      expect(result).toBe(JSON.stringify(mockLogs, null, 2));
    });

    it('フィルタリング条件を適用してエクスポートできること', async () => {
      const filter: AuditLogFilter = { actorId: 'user-123', action: 'LOGIN_SUCCESS' };
      const mockLogs: AuditLogInfo[] = [
        {
          id: 'log-1',
          action: 'LOGIN_SUCCESS',
          actorId: 'user-123',
          actorEmail: null,
          actorDisplayName: null,
          targetType: 'User',
          targetId: 'user-123',
          before: null,
          after: null,
          metadata: '{"ip":"127.0.0.1"}',
          createdAt: new Date('2025-11-10T00:00:00Z'),
        },
      ];

      (mockPrisma.auditLog.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(mockLogs);

      const result = await service.exportLogs(filter);

      expect(mockPrisma.auditLog.findMany).toHaveBeenCalledWith({
        where: {
          actorId: 'user-123',
          action: 'LOGIN_SUCCESS',
        },
        select: {
          id: true,
          action: true,
          actorId: true,
          actorEmail: true,
          actorDisplayName: true,
          targetType: true,
          targetId: true,
          before: true,
          after: true,
          metadata: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(result).toBe(JSON.stringify(mockLogs, null, 2));
    });

    it('空のログをエクスポートできること', async () => {
      (mockPrisma.auditLog.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);

      const result = await service.exportLogs();

      expect(result).toBe('[]');
    });
  });

  describe('セキュリティ是正の監査の種別と実行者の無い記録（要件40.1）', () => {
    /** design.md「#### 監査」の AuditLogService が定める追加の種別（文字どおり） */
    const designedActions = [
      'LOGIN_LOCKED',
      'TWO_FACTOR_VERIFIED',
      'TWO_FACTOR_FAILED',
      'LOGOUT_ALL',
      'INVITATION_RESENT',
      'INVITATION_ACCEPTED',
      'USER_DEACTIVATED',
      'USER_REACTIVATED',
      'USER_AUTO_DEACTIVATED',
      'TWO_FACTOR_RESET_BY_ADMIN',
      'TWO_FACTOR_REENROLLED',
      'REFRESH_TOKEN_REUSE_DETECTED',
      'PROJECT_SCOPE_DENIED',
      'DATA_EXPORTED',
      'OPERATIONAL_SETTING_CHANGED',
      'AUDIT_ARCHIVE_CREATED',
      'AUDIT_ARCHIVE_FAILED',
      'AUDIT_ARCHIVE_RESTORED',
    ] as const;

    const createdRow = (input: CreateAuditLogInput) => ({
      id: `log-${input.action}`,
      action: input.action,
      actorId: input.actorId,
      actorEmail: input.actorId ? 'actor@example.com' : null,
      actorDisplayName: input.actorId ? '実行者' : null,
      targetType: input.targetType,
      targetId: input.targetId,
      before: null,
      after: null,
      metadata: input.metadata ?? null,
      createdAt: new Date('2026-10-17T00:00:00Z'),
    });

    it('設計の定める種別を過不足なく一覧に持つ', () => {
      expect([...SECURITY_REMEDIATION_AUDIT_ACTIONS].sort()).toEqual([...designedActions].sort());
    });

    it.each(designedActions)('種別 %s を実行者ありで記録できる', async (action) => {
      (mockPrisma.user.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({
        email: 'actor@example.com',
        displayName: '実行者',
      });
      (mockPrisma.auditLog.create as ReturnType<typeof vi.fn>).mockImplementation(
        async ({ data }: { data: CreateAuditLogInput }) => createdRow(data)
      );
      const input: CreateAuditLogInput = {
        action,
        actorId: 'admin-1',
        targetType: 'User',
        targetId: 'user-1',
      };

      const result = await service.createLog(input);

      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action,
            actorId: 'admin-1',
            actorEmail: 'actor@example.com',
            actorDisplayName: '実行者',
          }),
        })
      );
      expect(result.action).toBe(action);
    });

    it.each([
      // 自動無効化（無人の処理）
      { action: 'USER_AUTO_DEACTIVATED', metadata: { trigger: 'inactivity' } },
      // アーカイブ（無人の処理）
      { action: 'AUDIT_ARCHIVE_CREATED', metadata: { trigger: 'schedule' } },
      { action: 'AUDIT_ARCHIVE_FAILED', metadata: { trigger: 'schedule' } },
      // 存在しないメールアドレスのログイン失敗
      {
        action: 'LOGIN_FAILED',
        metadata: { email: 'nobody@example.com', ipAddress: '203.0.113.1', userAgent: 'UA' },
      },
    ] as const)(
      '実行者の無い $action を、利用者を読まずに写しを空にして記録できる',
      async ({ action, metadata }) => {
        (mockPrisma.auditLog.create as ReturnType<typeof vi.fn>).mockImplementation(
          async ({ data }: { data: CreateAuditLogInput }) => createdRow(data)
        );
        const input: CreateAuditLogInput = {
          action,
          actorId: null,
          targetType: 'User',
          targetId: 'user-1',
          metadata,
        };

        const result = await service.createLog(input);

        expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
        expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              action,
              actorId: null,
              actorEmail: null,
              actorDisplayName: null,
              metadata,
            }),
          })
        );
        expect(result.actorId).toBeNull();
        expect(result.actorEmail).toBeNull();
        expect(result.actorDisplayName).toBeNull();
      }
    );
  });

  describe('外部アプリの接続の監査の種別（要件51.7）', () => {
    const designedActions = [
      'CONSENT_GRANTED',
      'CONSENT_DENIED',
      'CONNECTION_REPLACED',
      'CONNECTION_ENDED',
      'TOKEN_REUSE_DETECTED',
      'REFRESH_GRACE_APPLIED',
    ] as const;

    /**
     * @requirement user-authentication/REQ-51.7
     */
    it('設計の ConnectionAuditEvent の種別を過不足なく一覧に持つ', () => {
      expect([...EXTERNAL_APP_AUDIT_ACTIONS].sort()).toEqual([...designedActions].sort());
    });

    /**
     * @requirement user-authentication/REQ-51.7
     */
    it.each(designedActions)('種別 %s を実行者なしでも記録できる', async (action) => {
      (mockPrisma.auditLog.create as ReturnType<typeof vi.fn>).mockImplementation(
        async ({ data }: { data: CreateAuditLogInput }) => ({
          id: 'log-1',
          actorEmail: null,
          actorDisplayName: null,
          before: null,
          after: null,
          metadata: null,
          createdAt: new Date('2026-11-23T00:00:00Z'),
          ...data,
        })
      );

      const log = await service.createLog({
        action,
        actorId: null,
        targetType: 'ExternalAppConnection',
        targetId: 'connection-1',
      });

      expect(log.action).toBe(action);
      expect(log.actorId).toBeNull();
    });
  });

  describe('connector の監査の種別（claude-connector 要件3.3）', () => {
    /**
     * @requirement claude-connector/REQ-3.3
     */
    it('アップロード先の発行の種別を一覧に持つ', () => {
      expect([...CONNECTOR_AUDIT_ACTIONS]).toEqual(['CONNECTOR_UPLOAD_ISSUED']);
    });

    /**
     * @requirement claude-connector/REQ-3.3
     */
    it('アップロード先の発行を利用者・外部アプリ・案件・用途・期限・slotId とともに記録できる', async () => {
      (mockPrisma.auditLog.create as ReturnType<typeof vi.fn>).mockImplementation(
        async ({ data }: { data: CreateAuditLogInput }) => ({
          id: 'log-1',
          actorEmail: null,
          actorDisplayName: null,
          before: null,
          after: null,
          metadata: null,
          createdAt: new Date('2026-11-28T00:00:00Z'),
          ...data,
        })
      );
      const metadata = {
        externalClientId: 'claude-connector',
        projectId: 'project-1',
        purpose: 'received_quotation_original',
        expiresAt: '2026-11-28T00:15:00.000Z',
        slotId: 'slot-1',
      };

      const log = await service.createLog({
        action: 'CONNECTOR_UPLOAD_ISSUED',
        actorId: 'user-1',
        targetType: 'Project',
        targetId: 'project-1',
        metadata,
      });

      expect(log.action).toBe('CONNECTOR_UPLOAD_ISSUED');
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'CONNECTOR_UPLOAD_ISSUED', metadata }),
        })
      );
    });
  });

  describe('取引先監査ログアクション', () => {
    it('TRADING_PARTNER_CREATEDがAuditLogAction型に含まれること', () => {
      const action: AuditLogAction = 'TRADING_PARTNER_CREATED';
      expect(action).toBe('TRADING_PARTNER_CREATED');
    });

    it('TRADING_PARTNER_UPDATEDがAuditLogAction型に含まれること', () => {
      const action: AuditLogAction = 'TRADING_PARTNER_UPDATED';
      expect(action).toBe('TRADING_PARTNER_UPDATED');
    });

    it('TRADING_PARTNER_DELETEDがAuditLogAction型に含まれること', () => {
      const action: AuditLogAction = 'TRADING_PARTNER_DELETED';
      expect(action).toBe('TRADING_PARTNER_DELETED');
    });

    it('TRADING_PARTNER_AUDIT_ACTIONSに3つのアクションが含まれること', () => {
      expect(TRADING_PARTNER_AUDIT_ACTIONS).toContain('TRADING_PARTNER_CREATED');
      expect(TRADING_PARTNER_AUDIT_ACTIONS).toContain('TRADING_PARTNER_UPDATED');
      expect(TRADING_PARTNER_AUDIT_ACTIONS).toContain('TRADING_PARTNER_DELETED');
      expect(TRADING_PARTNER_AUDIT_ACTIONS.length).toBe(3);
    });

    it('TradingPartnerAuditAction型がAuditLogActionのサブセットであること', () => {
      // 型の互換性テスト（コンパイル時チェック）
      const created: TradingPartnerAuditAction = 'TRADING_PARTNER_CREATED';
      const updated: TradingPartnerAuditAction = 'TRADING_PARTNER_UPDATED';
      const deleted: TradingPartnerAuditAction = 'TRADING_PARTNER_DELETED';

      // TradingPartnerAuditActionはAuditLogActionに代入可能
      const asAuditLogAction: AuditLogAction = created;
      expect(asAuditLogAction).toBe('TRADING_PARTNER_CREATED');
      expect(updated).toBe('TRADING_PARTNER_UPDATED');
      expect(deleted).toBe('TRADING_PARTNER_DELETED');
    });

    it('TRADING_PARTNER_TARGET_TYPEが正しい定数であること', () => {
      expect(TRADING_PARTNER_TARGET_TYPE).toBe('TradingPartner');
    });

    it('取引先作成の監査ログを記録できること', async () => {
      const input: CreateAuditLogInput = {
        action: 'TRADING_PARTNER_CREATED',
        actorId: 'user-123',
        targetType: 'TradingPartner',
        targetId: 'partner-456',
        before: null,
        after: {
          name: '株式会社テスト',
          nameKana: 'カブシキガイシャテスト',
          types: ['CUSTOMER'],
          address: '東京都渋谷区',
        },
        metadata: { ip: '127.0.0.1', userAgent: 'Test Browser' },
      };

      const mockCreatedLog = {
        id: 'log-tp-1',
        action: 'TRADING_PARTNER_CREATED',
        actorId: 'user-123',
        actorEmail: null,
        actorDisplayName: null,
        targetType: 'TradingPartner',
        targetId: 'partner-456',
        before: null,
        after: {
          name: '株式会社テスト',
          nameKana: 'カブシキガイシャテスト',
          types: ['CUSTOMER'],
          address: '東京都渋谷区',
        },
        metadata: { ip: '127.0.0.1', userAgent: 'Test Browser' },
        createdAt: new Date('2025-12-10T00:00:00Z'),
      };

      (mockPrisma.auditLog.create as ReturnType<typeof vi.fn>).mockResolvedValue(mockCreatedLog);

      const result = await service.createLog(input);

      expect(result.action).toBe('TRADING_PARTNER_CREATED');
      expect(result.targetType).toBe('TradingPartner');
    });

    it('取引先更新の監査ログを記録できること', async () => {
      const input: CreateAuditLogInput = {
        action: 'TRADING_PARTNER_UPDATED',
        actorId: 'user-123',
        targetType: 'TradingPartner',
        targetId: 'partner-456',
        before: {
          name: '株式会社テスト',
          phoneNumber: null,
        },
        after: {
          name: '株式会社テスト',
          phoneNumber: '03-1234-5678',
        },
        metadata: { ip: '127.0.0.1' },
      };

      const mockCreatedLog = {
        id: 'log-tp-2',
        action: 'TRADING_PARTNER_UPDATED',
        actorId: 'user-123',
        actorEmail: null,
        actorDisplayName: null,
        targetType: 'TradingPartner',
        targetId: 'partner-456',
        before: {
          name: '株式会社テスト',
          phoneNumber: null,
        },
        after: {
          name: '株式会社テスト',
          phoneNumber: '03-1234-5678',
        },
        metadata: { ip: '127.0.0.1' },
        createdAt: new Date('2025-12-10T01:00:00Z'),
      };

      (mockPrisma.auditLog.create as ReturnType<typeof vi.fn>).mockResolvedValue(mockCreatedLog);

      const result = await service.createLog(input);

      expect(result.action).toBe('TRADING_PARTNER_UPDATED');
      expect(result.before).toEqual({ name: '株式会社テスト', phoneNumber: null });
      expect(result.after).toEqual({ name: '株式会社テスト', phoneNumber: '03-1234-5678' });
    });

    it('取引先削除の監査ログを記録できること', async () => {
      const input: CreateAuditLogInput = {
        action: 'TRADING_PARTNER_DELETED',
        actorId: 'user-123',
        targetType: 'TradingPartner',
        targetId: 'partner-456',
        before: {
          name: '株式会社テスト',
          nameKana: 'カブシキガイシャテスト',
        },
        after: null,
        metadata: { ip: '127.0.0.1' },
      };

      const mockCreatedLog = {
        id: 'log-tp-3',
        action: 'TRADING_PARTNER_DELETED',
        actorId: 'user-123',
        actorEmail: null,
        actorDisplayName: null,
        targetType: 'TradingPartner',
        targetId: 'partner-456',
        before: {
          name: '株式会社テスト',
          nameKana: 'カブシキガイシャテスト',
        },
        after: null,
        metadata: { ip: '127.0.0.1' },
        createdAt: new Date('2025-12-10T02:00:00Z'),
      };

      (mockPrisma.auditLog.create as ReturnType<typeof vi.fn>).mockResolvedValue(mockCreatedLog);

      const result = await service.createLog(input);

      expect(result.action).toBe('TRADING_PARTNER_DELETED');
      expect(result.before).toEqual({
        name: '株式会社テスト',
        nameKana: 'カブシキガイシャテスト',
      });
      expect(result.after).toBeNull();
    });

    it('取引先アクションでフィルタリングできること', async () => {
      const filter: AuditLogFilter = { action: 'TRADING_PARTNER_CREATED' };
      const mockLogs: AuditLogInfo[] = [
        {
          id: 'log-tp-1',
          action: 'TRADING_PARTNER_CREATED',
          actorId: 'user-123',
          actorEmail: null,
          actorDisplayName: null,
          targetType: 'TradingPartner',
          targetId: 'partner-456',
          before: null,
          after: { name: '株式会社テスト' },
          metadata: null,
          createdAt: new Date('2025-12-10T00:00:00Z'),
        },
      ];

      (mockPrisma.auditLog.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(mockLogs);

      const result = await service.getLogs(filter);

      expect(mockPrisma.auditLog.findMany).toHaveBeenCalledWith({
        where: { action: 'TRADING_PARTNER_CREATED' },
        select: {
          id: true,
          action: true,
          actorId: true,
          actorEmail: true,
          actorDisplayName: true,
          targetType: true,
          targetId: true,
          before: true,
          after: true,
          metadata: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      expect(result).toHaveLength(1);
      expect(result[0]?.action).toBe('TRADING_PARTNER_CREATED');
    });
  });
});
