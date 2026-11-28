/**
 * @fileoverview ProjectService ユニットテスト
 *
 * TDD: RED phase - テストを先に書く
 *
 * Requirements:
 * - 1.7, 1.8, 1.14, 1.15: プロジェクト作成（初期ステータス履歴含む）
 * - 2.1, 2.2, 2.6: プロジェクト一覧表示
 * - 3.1, 3.2, 3.3, 3.4, 3.5: ページネーション
 * - 4.1, 4.1a, 4.1b: 検索（プロジェクト名・顧客名・営業担当者・工事担当者）
 * - 5.1, 5.2, 5.3, 5.4: フィルタリング
 * - 6.1, 6.2, 6.5: ソート
 * - 7.1: プロジェクト詳細取得
 * - 8.2, 8.3, 8.6: プロジェクト更新（楽観的排他制御）
 * - 9.2, 9.6: プロジェクト論理削除
 * - 11.5, 11.6: 関連データ件数取得（機能フラグ対応）
 * - 12.4, 12.6: 監査ログ連携
 * - 13.4, 13.6: 担当者IDバリデーション
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  ProjectService,
  type ProjectServiceDependencies,
} from '../../../services/project.service.js';
import type { PrismaClient } from '../../../generated/prisma/client.js';
import type { IAuditLogService } from '../../../types/audit-log.types.js';
import type { CreateProjectInput, UpdateProjectInput } from '../../../schemas/project.schema.js';
import {
  ProjectNotFoundError,
  ProjectConflictError,
  ProjectValidationError,
  DuplicateProjectNameError,
} from '../../../errors/projectError.js';

// テスト用モック
function createMockPrisma() {
  return {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    project: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    projectStatusHistory: {
      create: vi.fn(),
    },
    // 関連データの種類ごとの件数（9.5。タスク80.1）
    siteSurvey: { count: vi.fn().mockResolvedValue(0) },
    quantityTable: { count: vi.fn().mockResolvedValue(0) },
    itemizedStatement: { count: vi.fn().mockResolvedValue(0) },
    estimateRequest: { count: vi.fn().mockResolvedValue(0) },
    receivedQuotation: { count: vi.fn().mockResolvedValue(0) },
    estimate: { count: vi.fn().mockResolvedValue(0) },
    contract: { count: vi.fn().mockResolvedValue(0) },
    constructionSchedule: { count: vi.fn().mockResolvedValue(0) },
    executionBudget: { count: vi.fn().mockResolvedValue(0) },
    constructionPhoto: { count: vi.fn().mockResolvedValue(0) },
    $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        user: {
          findUnique: vi.fn(),
        },
        project: {
          findUnique: vi.fn(),
          create: vi.fn(),
          update: vi.fn(),
          count: vi.fn(),
        },
        projectStatusHistory: {
          create: vi.fn(),
        },
      })
    ),
  } as unknown as PrismaClient;
}

function createMockAuditLogService(): IAuditLogService {
  return {
    createLog: vi.fn().mockResolvedValue({ id: 'audit-log-id' }),
    getLogs: vi.fn().mockResolvedValue([]),
    exportLogs: vi.fn().mockResolvedValue('[]'),
  };
}

// テスト用サンプルデータ
const mockUser = {
  id: 'user-123',
  email: 'user@example.com',
  displayName: 'テストユーザー',
  passwordHash: 'hash',
  twoFactorEnabled: false,
  isLocked: false,
  loginFailures: 0,
  createdAt: new Date('2024-01-01'),
  updatedAt: new Date('2024-01-01'),
};

const mockAdminUser = {
  ...mockUser,
  id: 'admin-id',
  email: 'admin@example.com',
  userRoles: [{ role: { name: 'admin' } }],
};

const mockTradingPartner = {
  id: 'trading-partner-123',
  name: 'テスト取引先',
  nameKana: 'テストトリヒキサキ',
};

const mockProject = {
  id: 'project-123',
  name: 'テストプロジェクト',
  tradingPartnerId: 'trading-partner-123',
  tradingPartner: mockTradingPartner,
  salesPersonId: 'user-123',
  constructionPersonId: null,
  siteAddress: '東京都渋谷区1-1-1',
  description: 'テスト概要',
  status: 'PREPARING',
  createdAt: new Date('2024-01-01'),
  updatedAt: new Date('2024-01-02'),
  deletedAt: null,
  createdById: 'user-123',
  salesPerson: mockUser,
  constructionPerson: null,
  createdBy: mockUser,
};

describe('ProjectService', () => {
  let service: ProjectService;
  let mockPrisma: ReturnType<typeof createMockPrisma>;
  let mockAuditLogService: IAuditLogService;

  beforeEach(() => {
    mockPrisma = createMockPrisma();
    mockAuditLogService = createMockAuditLogService();

    const deps: ProjectServiceDependencies = {
      prisma: mockPrisma,
      auditLogService: mockAuditLogService,
    };

    service = new ProjectService(deps);
  });

  describe('createProject', () => {
    const validInput: CreateProjectInput = {
      name: 'テストプロジェクト',
      tradingPartnerId: 'trading-partner-123',
      salesPersonId: 'user-123',
      constructionPersonId: 'user-456',
      siteAddress: '東京都渋谷区1-1-1',
      description: 'テスト概要',
    };

    it('正常にプロジェクトを作成し、初期ステータス履歴を記録する', async () => {
      // Arrange
      const actorId = 'actor-123';
      const createdProject = {
        ...mockProject,
        salesPerson: mockUser,
        constructionPerson: { ...mockUser, id: 'user-456', displayName: '工事担当者' },
        createdBy: { ...mockUser, id: actorId },
      };

      // トランザクション内のモック設定
      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi
              .fn()
              .mockResolvedValueOnce({ ...mockUser, userRoles: [] }) // salesPerson
              .mockResolvedValueOnce({ ...mockUser, id: 'user-456', userRoles: [] }), // constructionPerson
          },
          project: {
            findFirst: vi.fn().mockResolvedValue(null), // プロジェクト名重複なし
            create: vi.fn().mockResolvedValue(createdProject),
          },
          projectStatusHistory: {
            create: vi.fn().mockResolvedValue({ id: 'history-1' }),
          },
        };
        return fn(tx);
      });

      // Act
      const result = await service.createProject(validInput, actorId);

      // Assert
      expect(result).toBeDefined();
      expect(result.name).toBe('テストプロジェクト');
      expect(result.status).toBe('PREPARING');
      expect(mockAuditLogService.createLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PROJECT_CREATED',
          actorId,
          targetType: 'Project',
        })
      );
    });

    it('営業担当者がadminの場合はエラーを返す', async () => {
      // Arrange
      const actorId = 'actor-123';
      const inputWithAdmin: CreateProjectInput = {
        ...validInput,
        salesPersonId: 'admin-id',
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({
              ...mockAdminUser,
              userRoles: [{ role: { name: 'admin' } }],
            }),
          },
          project: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
          projectStatusHistory: { create: vi.fn() },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(service.createProject(inputWithAdmin, actorId)).rejects.toThrow(
        ProjectValidationError
      );
    });

    it('営業担当者が存在しない場合はエラーを返す', async () => {
      // Arrange
      const actorId = 'actor-123';

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue(null),
          },
          project: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
          projectStatusHistory: { create: vi.fn() },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(service.createProject(validInput, actorId)).rejects.toThrow(
        ProjectValidationError
      );
    });

    it('工事担当者がadminの場合はエラーを返す', async () => {
      // Arrange
      const actorId = 'actor-123';
      const inputWithAdminConstruction: CreateProjectInput = {
        ...validInput,
        constructionPersonId: 'admin-id',
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi
              .fn()
              .mockResolvedValueOnce({ ...mockUser, userRoles: [] }) // salesPerson
              .mockResolvedValueOnce({
                ...mockAdminUser,
                userRoles: [{ role: { name: 'admin' } }],
              }), // constructionPerson is admin
          },
          project: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
          projectStatusHistory: { create: vi.fn() },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(service.createProject(inputWithAdminConstruction, actorId)).rejects.toThrow(
        ProjectValidationError
      );
    });

    it('工事担当者が存在しない場合はエラーを返す', async () => {
      // Arrange
      const actorId = 'actor-123';
      const inputWithInvalidConstruction: CreateProjectInput = {
        ...validInput,
        constructionPersonId: 'invalid-user-id',
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi
              .fn()
              .mockResolvedValueOnce({ ...mockUser, userRoles: [] }) // salesPerson exists
              .mockResolvedValueOnce(null), // constructionPerson does not exist
          },
          project: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
          projectStatusHistory: { create: vi.fn() },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(service.createProject(inputWithInvalidConstruction, actorId)).rejects.toThrow(
        ProjectValidationError
      );
    });

    it('工事担当者がnullの場合は正常に作成される', async () => {
      // Arrange
      const actorId = 'actor-123';
      const inputWithoutConstruction: CreateProjectInput = {
        ...validInput,
        constructionPersonId: undefined,
      };
      const createdProject = {
        ...mockProject,
        constructionPersonId: null,
        constructionPerson: null,
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          project: {
            findFirst: vi.fn().mockResolvedValue(null), // プロジェクト名重複なし
            create: vi.fn().mockResolvedValue(createdProject),
          },
          projectStatusHistory: {
            create: vi.fn().mockResolvedValue({ id: 'history-1' }),
          },
        };
        return fn(tx);
      });

      // Act
      const result = await service.createProject(inputWithoutConstruction, actorId);

      // Assert
      expect(result).toBeDefined();
      expect(result.constructionPerson).toBeUndefined();
    });
  });

  describe('getProjects', () => {
    it('閲覧範囲の絞り込み条件を検索の OR と混ぜず AND で結ぶ（user-authentication タスク52.3）', async () => {
      const scopeWhere = { OR: [{ salesPersonId: 'user-1' }, { createdById: 'user-1' }] };
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(0);

      await service.getProjects(
        { search: 'テスト' },
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' },
        scopeWhere
      );

      const expectedWhere = expect.objectContaining({
        deletedAt: null,
        AND: [scopeWhere],
        OR: expect.arrayContaining([{ name: { contains: 'テスト', mode: 'insensitive' } }]),
      });
      expect(mockPrisma.project.count).toHaveBeenCalledWith({ where: expectedWhere });
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expectedWhere })
      );
    });

    it('絞り込み条件を与えないときは AND を付けない', async () => {
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(0);

      await service.getProjects({}, { page: 1, limit: 20 }, { sort: 'updatedAt', order: 'desc' });

      expect(mockPrisma.project.count).toHaveBeenCalledWith({ where: { deletedAt: null } });
    });

    /**
     * 検索対象拡張のテスト（Requirements: 4.1a, 4.1b）
     *
     * 検索対象:
     * - プロジェクト名
     * - 顧客名（取引先名）
     * - 顧客名フリガナ（取引先フリガナ）
     * - 営業担当者の表示名 (4.1a)
     * - 工事担当者の表示名 (4.1b)
     */
    describe('検索対象拡張 (4.1a, 4.1b)', () => {
      it('営業担当者名で検索できる', async () => {
        // Arrange
        mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
        mockPrisma.project.count = vi.fn().mockResolvedValue(1);

        // Act
        await service.getProjects(
          { search: 'テストユーザー' },
          { page: 1, limit: 20 },
          { sort: 'updatedAt', order: 'desc' }
        );

        // Assert
        expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              deletedAt: null,
              OR: expect.arrayContaining([
                {
                  salesPerson: { displayName: { contains: 'テストユーザー', mode: 'insensitive' } },
                },
              ]),
            }),
          })
        );
      });

      it('工事担当者名で検索できる', async () => {
        // Arrange
        const projectWithConstruction = {
          ...mockProject,
          constructionPersonId: 'user-456',
          constructionPerson: { id: 'user-456', displayName: '工事担当者' },
        };
        mockPrisma.project.findMany = vi.fn().mockResolvedValue([projectWithConstruction]);
        mockPrisma.project.count = vi.fn().mockResolvedValue(1);

        // Act
        await service.getProjects(
          { search: '工事担当者' },
          { page: 1, limit: 20 },
          { sort: 'updatedAt', order: 'desc' }
        );

        // Assert
        expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              deletedAt: null,
              OR: expect.arrayContaining([
                {
                  constructionPerson: {
                    displayName: { contains: '工事担当者', mode: 'insensitive' },
                  },
                },
              ]),
            }),
          })
        );
      });

      it('検索キーワードがプロジェクト名、顧客名、営業担当者、工事担当者のいずれかにマッチする（かな変換含む）', async () => {
        // Arrange
        mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
        mockPrisma.project.count = vi.fn().mockResolvedValue(1);

        // Act: 漢字検索（かな変換しても同じ文字列）
        await service.getProjects(
          { search: '検索キーワード' },
          { page: 1, limit: 20 },
          { sort: 'updatedAt', order: 'desc' }
        );

        // Assert: かな変換後も漢字はそのまま（変換対象外）
        // Requirements: 16.3, 22.5 - ひらがな・カタカナ両対応検索が適用される
        expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              deletedAt: null,
              OR: [
                // プロジェクト名（元のキーワード）
                { name: { contains: '検索キーワード', mode: 'insensitive' } },
                // 取引先名（カタカナ変換後 = 漢字なのでそのまま）
                { tradingPartner: { name: { contains: '検索キーワード', mode: 'insensitive' } } },
                // 取引先名（ひらがな変換後 = 漢字なのでそのまま）
                { tradingPartner: { name: { contains: '検索きーわーど', mode: 'insensitive' } } },
                // 取引先フリガナ（カタカナ変換後 = 漢字なのでそのまま）
                {
                  tradingPartner: { nameKana: { contains: '検索キーワード', mode: 'insensitive' } },
                },
                // 営業担当者（元のキーワード）
                {
                  salesPerson: { displayName: { contains: '検索キーワード', mode: 'insensitive' } },
                },
                // 工事担当者（元のキーワード）
                {
                  constructionPerson: {
                    displayName: { contains: '検索キーワード', mode: 'insensitive' },
                  },
                },
              ],
            }),
          })
        );
      });
    });

    it('ページネーション付きでプロジェクト一覧を取得する', async () => {
      // Arrange
      const projects = [mockProject];
      mockPrisma.project.findMany = vi.fn().mockResolvedValue(projects);
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);

      // Act
      const result = await service.getProjects(
        {},
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert
      expect(result.data).toHaveLength(1);
      expect(result.pagination.page).toBe(1);
      expect(result.pagination.limit).toBe(20);
      expect(result.pagination.total).toBe(1);
      expect(result.pagination.totalPages).toBe(1);
    });

    it('検索キーワードでフィルタリングする', async () => {
      // Arrange
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);

      // Act
      const result = await service.getProjects(
        { search: 'テスト' },
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert
      expect(result.data).toHaveLength(1);
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            deletedAt: null,
            OR: expect.arrayContaining([
              { name: { contains: 'テスト', mode: 'insensitive' } },
              { tradingPartner: { name: { contains: 'テスト', mode: 'insensitive' } } },
              { tradingPartner: { nameKana: { contains: 'テスト', mode: 'insensitive' } } },
              { salesPerson: { displayName: { contains: 'テスト', mode: 'insensitive' } } },
              { constructionPerson: { displayName: { contains: 'テスト', mode: 'insensitive' } } },
            ]),
          }),
        })
      );
    });

    it('ステータスでフィルタリングする', async () => {
      // Arrange
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);

      // Act
      const result = await service.getProjects(
        { status: ['PREPARING', 'SURVEYING'] },
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert
      expect(result.data).toHaveLength(1);
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { in: ['PREPARING', 'SURVEYING'] },
          }),
        })
      );
    });

    it('作成日範囲でフィルタリングする', async () => {
      // Arrange
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);

      // Act
      const result = await service.getProjects(
        { createdFrom: '2024-01-01', createdTo: '2024-12-31' },
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert
      expect(result.data).toHaveLength(1);
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            createdAt: {
              gte: expect.any(Date),
              lte: expect.any(Date),
            },
          }),
        })
      );
    });

    it('ソート順序を適用する', async () => {
      // Arrange
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);

      // Act
      await service.getProjects({}, { page: 1, limit: 20 }, { sort: 'name', order: 'asc' });

      // Assert
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        })
      );
    });

    /**
     * ソートロジック拡張のテスト（Task 21.5, Requirements: 6.5）
     *
     * リレーションフィールドでのソート対応:
     * - customerName -> tradingPartner.name
     * - salesPersonName -> salesPerson.displayName
     * - constructionPersonName -> constructionPerson.displayName
     */
    describe('ソートロジック拡張 (Task 21.5, 6.5)', () => {
      it('customerNameでソートする場合はtradingPartner.nameでソートする', async () => {
        // Arrange
        mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
        mockPrisma.project.count = vi.fn().mockResolvedValue(1);

        // Act
        await service.getProjects(
          {},
          { page: 1, limit: 20 },
          { sort: 'customerName', order: 'asc' }
        );

        // Assert
        expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            orderBy: [{ tradingPartner: { name: 'asc' } }, { id: 'asc' }],
          })
        );
      });

      it('customerNameで降順ソートする', async () => {
        // Arrange
        mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
        mockPrisma.project.count = vi.fn().mockResolvedValue(1);

        // Act
        await service.getProjects(
          {},
          { page: 1, limit: 20 },
          { sort: 'customerName', order: 'desc' }
        );

        // Assert
        expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            orderBy: [{ tradingPartner: { name: 'desc' } }, { id: 'asc' }],
          })
        );
      });

      it('salesPersonNameでソートする場合はsalesPerson.displayNameでソートする', async () => {
        // Arrange
        mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
        mockPrisma.project.count = vi.fn().mockResolvedValue(1);

        // Act
        await service.getProjects(
          {},
          { page: 1, limit: 20 },
          { sort: 'salesPersonName', order: 'asc' }
        );

        // Assert
        expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            orderBy: [{ salesPerson: { displayName: 'asc' } }, { id: 'asc' }],
          })
        );
      });

      it('salesPersonNameで降順ソートする', async () => {
        // Arrange
        mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
        mockPrisma.project.count = vi.fn().mockResolvedValue(1);

        // Act
        await service.getProjects(
          {},
          { page: 1, limit: 20 },
          { sort: 'salesPersonName', order: 'desc' }
        );

        // Assert
        expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            orderBy: [{ salesPerson: { displayName: 'desc' } }, { id: 'asc' }],
          })
        );
      });

      it('constructionPersonNameでソートする場合はconstructionPerson.displayNameでソートする', async () => {
        // Arrange
        mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
        mockPrisma.project.count = vi.fn().mockResolvedValue(1);

        // Act
        await service.getProjects(
          {},
          { page: 1, limit: 20 },
          { sort: 'constructionPersonName', order: 'asc' }
        );

        // Assert
        expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            orderBy: [{ constructionPerson: { displayName: 'asc' } }, { id: 'asc' }],
          })
        );
      });

      it('constructionPersonNameで降順ソートする', async () => {
        // Arrange
        mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
        mockPrisma.project.count = vi.fn().mockResolvedValue(1);

        // Act
        await service.getProjects(
          {},
          { page: 1, limit: 20 },
          { sort: 'constructionPersonName', order: 'desc' }
        );

        // Assert
        expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            orderBy: [{ constructionPerson: { displayName: 'desc' } }, { id: 'asc' }],
          })
        );
      });

      it('statusでソートする場合は従来通りstatusフィールドでソートする', async () => {
        // Arrange
        mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
        mockPrisma.project.count = vi.fn().mockResolvedValue(1);

        // Act
        await service.getProjects({}, { page: 1, limit: 20 }, { sort: 'status', order: 'asc' });

        // Assert
        expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            orderBy: [{ status: 'asc' }, { id: 'asc' }],
          })
        );
      });

      it('createdAtでソートする場合は従来通りcreatedAtフィールドでソートする', async () => {
        // Arrange
        mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
        mockPrisma.project.count = vi.fn().mockResolvedValue(1);

        // Act
        await service.getProjects({}, { page: 1, limit: 20 }, { sort: 'createdAt', order: 'desc' });

        // Assert
        expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          })
        );
      });

      it('updatedAtでソートする場合は従来通りupdatedAtフィールドでソートする', async () => {
        // Arrange
        mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
        mockPrisma.project.count = vi.fn().mockResolvedValue(1);

        // Act
        await service.getProjects({}, { page: 1, limit: 20 }, { sort: 'updatedAt', order: 'asc' });

        // Assert
        expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
          })
        );
      });
    });

    /**
     * @requirement project-management/REQ-9.7: The ArchiTrackシステム shall 削除されたプロジェクトは一覧に表示しない
     *
     * 本検証は当該条文を機構として観測する。一覧の取得
     * （`ProjectService.getProjects`）が Prisma へ渡す WHERE 条件に `deletedAt: null` が
     * 含まれることを主張しており、論理削除済みの行が一覧の母集団から外れることが
     * 主張そのものである。観測の対象は本番モジュール
     * backend/src/services/project.service.ts の `getProjects` が組み立てる
     * `Prisma.ProjectWhereInput` であり、当該サービスは
     * backend/src/routes/projects.routes.ts が取り込むため本番の経路に乗る。
     *
     * 空振りでないことの実測: `getProjects` の WHERE 初期値から `deletedAt: null` を外すと、
     * 本検証を含む 86件中7件が落ちる（2026-09-07 実測。採取は
     * `npm --prefix backend run test -- src/__tests__/unit/services/project.service.test.ts`。
     * 変異は復元済み）。
     *
     * 従前この条文を名乗っていたのは
     * backend/src/__tests__/unit/models/project.model.test.ts の前書きだけで、同ファイルは
     * 本番モジュールを一つも取り込まないため
     * `npm run check:req-coverage` は「到達しない被覆源のみの受入基準」へ分類していた。
     */
    it('論理削除されたプロジェクトを除外する', async () => {
      // Arrange
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(0);

      // Act
      await service.getProjects({}, { page: 1, limit: 20 }, { sort: 'updatedAt', order: 'desc' });

      // Assert
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            deletedAt: null,
          }),
        })
      );
    });

    it('ページ2を正しく取得する', async () => {
      // Arrange
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(30);

      // Act
      const result = await service.getProjects(
        {},
        { page: 2, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 20,
          take: 20,
        })
      );
      expect(result.pagination.totalPages).toBe(2);
    });
  });

  describe('getProject', () => {
    it('プロジェクト詳細を取得する', async () => {
      // Arrange
      mockPrisma.project.findUnique = vi.fn().mockResolvedValue(mockProject);

      // Act
      const result = await service.getProject('project-123');

      // Assert
      expect(result).toBeDefined();
      expect(result.id).toBe('project-123');
      expect(result.name).toBe('テストプロジェクト');
    });

    it('存在しないプロジェクトの場合はエラーを返す', async () => {
      // Arrange
      mockPrisma.project.findUnique = vi.fn().mockResolvedValue(null);

      // Act & Assert
      await expect(service.getProject('non-existent-id')).rejects.toThrow(ProjectNotFoundError);
    });

    it('論理削除されたプロジェクトの場合はエラーを返す', async () => {
      // Arrange
      mockPrisma.project.findUnique = vi.fn().mockResolvedValue({
        ...mockProject,
        deletedAt: new Date(),
      });

      // Act & Assert
      await expect(service.getProject('project-123')).rejects.toThrow(ProjectNotFoundError);
    });
  });

  describe('updateProject', () => {
    const updateInput: UpdateProjectInput = {
      name: '更新後プロジェクト名',
      tradingPartnerId: 'trading-partner-456',
    };
    const expectedUpdatedAt = new Date('2024-01-02');

    it('正常にプロジェクトを更新する', async () => {
      // Arrange
      const actorId = 'actor-123';
      const updatedProject = {
        ...mockProject,
        ...updateInput,
        updatedAt: new Date('2024-01-03'),
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            findFirst: vi.fn().mockResolvedValue(null), // プロジェクト名重複なし
            update: vi.fn().mockResolvedValue(updatedProject),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
        };
        return fn(tx);
      });

      // Act
      const result = await service.updateProject(
        'project-123',
        updateInput,
        actorId,
        expectedUpdatedAt
      );

      // Assert
      expect(result).toBeDefined();
      expect(result.name).toBe('更新後プロジェクト名');
      expect(mockAuditLogService.createLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PROJECT_UPDATED',
          actorId,
          targetType: 'Project',
          targetId: 'project-123',
        })
      );
    });

    it('楽観的排他制御エラーの場合は競合エラーを返す', async () => {
      // Arrange
      const actorId = 'actor-123';
      const olderUpdatedAt = new Date('2024-01-01');
      const projectWithNewerUpdate = {
        ...mockProject,
        updatedAt: new Date('2024-01-03'), // より新しい更新日時
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(projectWithNewerUpdate),
            update: vi.fn(),
          },
          user: {
            findUnique: vi.fn(),
          },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(
        service.updateProject('project-123', updateInput, actorId, olderUpdatedAt)
      ).rejects.toThrow(ProjectConflictError);
    });

    it('存在しないプロジェクトの場合はエラーを返す', async () => {
      // Arrange
      const actorId = 'actor-123';

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
          },
          user: {
            findUnique: vi.fn(),
          },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(
        service.updateProject('non-existent-id', updateInput, actorId, expectedUpdatedAt)
      ).rejects.toThrow(ProjectNotFoundError);
    });

    it('論理削除されたプロジェクトの場合はエラーを返す', async () => {
      // Arrange
      const actorId = 'actor-123';

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue({
              ...mockProject,
              deletedAt: new Date(),
            }),
            update: vi.fn(),
          },
          user: {
            findUnique: vi.fn(),
          },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(
        service.updateProject('project-123', updateInput, actorId, expectedUpdatedAt)
      ).rejects.toThrow(ProjectNotFoundError);
    });

    it('営業担当者を更新する場合、admin以外であることを検証する', async () => {
      // Arrange
      const actorId = 'actor-123';
      const inputWithSalesPerson: UpdateProjectInput = {
        salesPersonId: 'new-sales-person-id',
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            update: vi.fn(),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({
              ...mockAdminUser,
              userRoles: [{ role: { name: 'admin' } }],
            }),
          },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(
        service.updateProject('project-123', inputWithSalesPerson, actorId, expectedUpdatedAt)
      ).rejects.toThrow(ProjectValidationError);
    });
  });

  describe('deleteProject', () => {
    it('正常にプロジェクトを論理削除する', async () => {
      // Arrange
      const actorId = 'actor-123';
      const deletedProject = {
        ...mockProject,
        deletedAt: new Date(),
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            update: vi.fn().mockResolvedValue(deletedProject),
          },
        };
        return fn(tx);
      });

      // Act
      await service.deleteProject('project-123', actorId);

      // Assert
      expect(mockAuditLogService.createLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PROJECT_DELETED',
          actorId,
          targetType: 'Project',
          targetId: 'project-123',
        })
      );
    });

    it('存在しないプロジェクトの場合はエラーを返す', async () => {
      // Arrange
      const actorId = 'actor-123';

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
          },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(service.deleteProject('non-existent-id', actorId)).rejects.toThrow(
        ProjectNotFoundError
      );
    });

    it('既に論理削除されたプロジェクトの場合はエラーを返す', async () => {
      // Arrange
      const actorId = 'actor-123';

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue({
              ...mockProject,
              deletedAt: new Date(),
            }),
            update: vi.fn(),
          },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(service.deleteProject('project-123', actorId)).rejects.toThrow(
        ProjectNotFoundError
      );
    });
  });

  describe('getRelatedCounts', () => {
    it('関連データが無いときは全種類の件数が0になる', async () => {
      // Arrange
      mockPrisma.project.findUnique = vi.fn().mockResolvedValue(mockProject);

      // Act
      const result = await service.getRelatedCounts('project-123');

      // Assert
      expect(result).toEqual({
        siteSurveys: 0,
        quantityTables: 0,
        itemizedStatements: 0,
        estimateRequests: 0,
        receivedQuotations: 0,
        estimates: 0,
        contracts: 0,
        schedules: 0,
        executionBudgets: 0,
        constructionPhotos: 0,
      });
    });

    it('関連データの種類ごとの件数を返す（9.5）', async () => {
      // Arrange
      mockPrisma.project.findUnique = vi.fn().mockResolvedValue(mockProject);
      vi.mocked(mockPrisma.siteSurvey.count).mockResolvedValue(1);
      vi.mocked(mockPrisma.quantityTable.count).mockResolvedValue(2);
      vi.mocked(mockPrisma.itemizedStatement.count).mockResolvedValue(3);
      vi.mocked(mockPrisma.estimateRequest.count).mockResolvedValue(4);
      vi.mocked(mockPrisma.receivedQuotation.count).mockResolvedValue(5);
      vi.mocked(mockPrisma.estimate.count).mockResolvedValue(6);
      vi.mocked(mockPrisma.contract.count).mockResolvedValue(7);
      vi.mocked(mockPrisma.constructionSchedule.count).mockResolvedValue(8);
      vi.mocked(mockPrisma.executionBudget.count).mockResolvedValue(1);
      vi.mocked(mockPrisma.constructionPhoto.count).mockResolvedValue(10);

      // Act
      const result = await service.getRelatedCounts('project-123');

      // Assert
      expect(result).toEqual({
        siteSurveys: 1,
        quantityTables: 2,
        itemizedStatements: 3,
        estimateRequests: 4,
        receivedQuotations: 5,
        estimates: 6,
        contracts: 7,
        schedules: 8,
        executionBudgets: 1,
        constructionPhotos: 10,
      });
    });

    it('論理削除された関連データを数えない条件で数える（9.5）', async () => {
      // Arrange
      mockPrisma.project.findUnique = vi.fn().mockResolvedValue(mockProject);
      const live = { where: { projectId: 'project-123', deletedAt: null } };

      // Act
      await service.getRelatedCounts('project-123');

      // Assert: 各種類はプロジェクトの論理削除されていないものだけを数える
      expect(mockPrisma.siteSurvey.count).toHaveBeenCalledWith(live);
      expect(mockPrisma.quantityTable.count).toHaveBeenCalledWith(live);
      expect(mockPrisma.itemizedStatement.count).toHaveBeenCalledWith(live);
      expect(mockPrisma.estimateRequest.count).toHaveBeenCalledWith(live);
      expect(mockPrisma.estimate.count).toHaveBeenCalledWith(live);
      expect(mockPrisma.contract.count).toHaveBeenCalledWith(live);
      expect(mockPrisma.constructionSchedule.count).toHaveBeenCalledWith(live);
      expect(mockPrisma.executionBudget.count).toHaveBeenCalledWith(live);
      // 受領見積書は一覧（include: 'all'）と同じ条件。論理削除された見積依頼に紐づくものも除く
      expect(mockPrisma.receivedQuotation.count).toHaveBeenCalledWith({
        where: {
          projectId: 'project-123',
          deletedAt: null,
          OR: [{ estimateRequestId: null }, { estimateRequest: { is: { deletedAt: null } } }],
        },
      });
      // 工事写真は論理削除されていないアルバムのもの
      expect(mockPrisma.constructionPhoto.count).toHaveBeenCalledWith({
        where: { album: { projectId: 'project-123', deletedAt: null } },
      });
    });

    it('存在しないプロジェクトの場合はエラーを返す', async () => {
      // Arrange
      mockPrisma.project.findUnique = vi.fn().mockResolvedValue(null);

      // Act & Assert
      await expect(service.getRelatedCounts('non-existent-id')).rejects.toThrow(
        ProjectNotFoundError
      );
    });
  });

  describe('validateAssignableUser', () => {
    it('admin以外の有効なユーザーは検証を通過する', async () => {
      // 内部メソッドのテストはcreateProjectのテストで間接的に実施
      // Arrange
      const actorId = 'actor-123';
      const createdProject = {
        ...mockProject,
        salesPerson: mockUser,
        constructionPerson: null,
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({
              ...mockUser,
              userRoles: [{ role: { name: 'user' } }],
            }),
          },
          project: {
            findFirst: vi.fn().mockResolvedValue(null), // プロジェクト名重複なし
            create: vi.fn().mockResolvedValue(createdProject),
          },
          projectStatusHistory: {
            create: vi.fn().mockResolvedValue({ id: 'history-1' }),
          },
        };
        return fn(tx);
      });

      const input: CreateProjectInput = {
        name: 'テストプロジェクト',
        tradingPartnerId: 'trading-partner-123',
        salesPersonId: 'user-123',
      };

      // Act
      const result = await service.createProject(input, actorId);

      // Assert
      expect(result).toBeDefined();
    });
  });

  describe('createProject - 初期ステータス履歴の詳細検証', () => {
    it('初期ステータス履歴でtransitionType=initialとfromStatus=nullを記録する', async () => {
      // Arrange
      const actorId = 'actor-123';
      const validInput: CreateProjectInput = {
        name: 'テストプロジェクト',
        tradingPartnerId: 'trading-partner-123',
        salesPersonId: 'user-123',
      };
      const createdProject = {
        ...mockProject,
        salesPerson: mockUser,
        constructionPerson: null,
      };

      let capturedHistoryData: unknown = null;

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          project: {
            findFirst: vi.fn().mockResolvedValue(null), // プロジェクト名重複なし
            create: vi.fn().mockResolvedValue(createdProject),
          },
          projectStatusHistory: {
            create: vi.fn().mockImplementation((args) => {
              capturedHistoryData = args.data;
              return Promise.resolve({ id: 'history-1' });
            }),
          },
        };
        return fn(tx);
      });

      // Act
      await service.createProject(validInput, actorId);

      // Assert
      expect(capturedHistoryData).toEqual(
        expect.objectContaining({
          fromStatus: null,
          toStatus: 'PREPARING',
          transitionType: 'initial',
          reason: null,
          changedById: actorId,
        })
      );
    });

    it('監査ログにプロジェクト作成時のafter状態が記録される', async () => {
      // Arrange
      const actorId = 'actor-123';
      const validInput: CreateProjectInput = {
        name: '新規プロジェクト',
        tradingPartnerId: 'trading-partner-new',
        salesPersonId: 'user-123',
        siteAddress: '東京都新宿区',
        description: '詳細説明',
      };
      const createdProject = {
        id: 'new-project-id',
        name: '新規プロジェクト',
        tradingPartnerId: 'trading-partner-new',
        tradingPartner: {
          id: 'trading-partner-new',
          name: '新規取引先',
          nameKana: 'シンキトリヒキサキ',
        },
        salesPersonId: 'user-123',
        constructionPersonId: null,
        siteAddress: '東京都新宿区',
        description: '詳細説明',
        status: 'PREPARING',
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
        createdById: actorId,
        salesPerson: mockUser,
        constructionPerson: null,
        createdBy: mockUser,
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          project: {
            findFirst: vi.fn().mockResolvedValue(null), // プロジェクト名重複なし
            create: vi.fn().mockResolvedValue(createdProject),
          },
          projectStatusHistory: {
            create: vi.fn().mockResolvedValue({ id: 'history-1' }),
          },
        };
        return fn(tx);
      });

      // Act
      await service.createProject(validInput, actorId);

      // Assert
      expect(mockAuditLogService.createLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PROJECT_CREATED',
          before: null,
          after: expect.objectContaining({
            name: '新規プロジェクト',
            tradingPartnerId: 'trading-partner-new',
            status: 'PREPARING',
          }),
        })
      );
    });
  });

  describe('getProjects - 追加テスト', () => {
    it('プロジェクトが0件の場合は空配列とtotalPages=0を返す', async () => {
      // Arrange
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(0);

      // Act
      const result = await service.getProjects(
        {},
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert
      expect(result.data).toHaveLength(0);
      expect(result.pagination.total).toBe(0);
      expect(result.pagination.totalPages).toBe(0);
    });

    it('createdFromのみ指定した場合は開始日以降でフィルタリングする', async () => {
      // Arrange
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);

      // Act
      await service.getProjects(
        { createdFrom: '2024-01-01' },
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            createdAt: {
              gte: expect.any(Date),
            },
          }),
        })
      );
    });

    it('createdToのみ指定した場合は終了日以前でフィルタリングする', async () => {
      // Arrange
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);

      // Act
      await service.getProjects(
        { createdTo: '2024-12-31' },
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            createdAt: {
              lte: expect.any(Date),
            },
          }),
        })
      );
    });

    it('空のステータス配列の場合はステータスフィルタを適用しない', async () => {
      // Arrange
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);

      // Act
      await service.getProjects(
        { status: [] },
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.not.objectContaining({
            status: expect.anything(),
          }),
        })
      );
    });

    it('複数のフィルタを組み合わせて適用する', async () => {
      // Arrange
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);

      // Act
      await service.getProjects(
        {
          search: 'テスト',
          status: ['PREPARING'],
          createdFrom: '2024-01-01',
          createdTo: '2024-12-31',
        },
        { page: 1, limit: 20 },
        { sort: 'createdAt', order: 'asc' }
      );

      // Assert
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            deletedAt: null,
            OR: expect.any(Array),
            status: { in: ['PREPARING'] },
            createdAt: {
              gte: expect.any(Date),
              lte: expect.any(Date),
            },
          }),
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })
      );
    });

    it('工事担当者がいるプロジェクトの情報を正しく変換する', async () => {
      // Arrange
      const projectWithConstruction = {
        ...mockProject,
        constructionPersonId: 'user-456',
        constructionPerson: { id: 'user-456', displayName: '工事担当者' },
      };
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([projectWithConstruction]);
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);

      // Act
      const result = await service.getProjects(
        {},
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert
      expect(result.data[0]).toBeDefined();
      expect(result.data[0]!.constructionPerson).toBeDefined();
      expect(result.data[0]!.constructionPerson?.displayName).toBe('工事担当者');
    });
  });

  describe('getProject - 追加テスト', () => {
    it('工事担当者がいるプロジェクトの詳細を正しく取得する', async () => {
      // Arrange
      const projectWithConstruction = {
        ...mockProject,
        constructionPersonId: 'user-456',
        constructionPerson: { id: 'user-456', displayName: '工事担当者' },
      };
      mockPrisma.project.findUnique = vi.fn().mockResolvedValue(projectWithConstruction);

      // Act
      const result = await service.getProject('project-123');

      // Assert
      expect(result.constructionPerson).toBeDefined();
      expect(result.constructionPerson?.displayName).toBe('工事担当者');
    });

    it('オプショナルフィールドがnullの場合は結果に含まれない', async () => {
      // Arrange
      const projectWithNulls = {
        ...mockProject,
        siteAddress: null,
        description: null,
        constructionPersonId: null,
        constructionPerson: null,
      };
      mockPrisma.project.findUnique = vi.fn().mockResolvedValue(projectWithNulls);

      // Act
      const result = await service.getProject('project-123');

      // Assert
      expect(result.siteAddress).toBeUndefined();
      expect(result.description).toBeUndefined();
      expect(result.constructionPerson).toBeUndefined();
    });

    it('createdByの情報が正しく取得される', async () => {
      // Arrange
      mockPrisma.project.findUnique = vi.fn().mockResolvedValue(mockProject);

      // Act
      const result = await service.getProject('project-123');

      // Assert
      expect(result.createdBy).toBeDefined();
      expect(result.createdBy.displayName).toBe('テストユーザー');
    });

    it('ステータスラベルが正しく設定される', async () => {
      // Arrange
      mockPrisma.project.findUnique = vi.fn().mockResolvedValue(mockProject);

      // Act
      const result = await service.getProject('project-123');

      // Assert
      expect(result.status).toBe('PREPARING');
      expect(result.statusLabel).toBe('準備中');
    });
  });

  describe('updateProject - 追加テスト', () => {
    const expectedUpdatedAt = new Date('2024-01-02');

    it('constructionPersonIdをnullに設定して工事担当者を削除する', async () => {
      // Arrange
      const actorId = 'actor-123';
      const projectWithConstruction = {
        ...mockProject,
        constructionPersonId: 'user-456',
        constructionPerson: { id: 'user-456', displayName: '工事担当者' },
      };
      const updatedProject = {
        ...projectWithConstruction,
        constructionPersonId: null,
        constructionPerson: null,
        updatedAt: new Date('2024-01-03'),
      };

      let capturedUpdateData: unknown = null;

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(projectWithConstruction),
            update: vi.fn().mockImplementation((args) => {
              capturedUpdateData = args.data;
              return Promise.resolve(updatedProject);
            }),
          },
          user: {
            findUnique: vi.fn(),
          },
        };
        return fn(tx);
      });

      // Act
      const result = await service.updateProject(
        'project-123',
        { constructionPersonId: null },
        actorId,
        expectedUpdatedAt
      );

      // Assert
      expect(result.constructionPerson).toBeUndefined();
      expect(capturedUpdateData).toEqual(
        expect.objectContaining({
          constructionPerson: { disconnect: true },
        })
      );
    });

    it('工事担当者をadminユーザーに更新しようとした場合はエラーを返す', async () => {
      // Arrange
      const actorId = 'actor-123';
      const inputWithAdminConstruction: UpdateProjectInput = {
        constructionPersonId: 'admin-id',
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            update: vi.fn(),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({
              ...mockAdminUser,
              userRoles: [{ role: { name: 'admin' } }],
            }),
          },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(
        service.updateProject('project-123', inputWithAdminConstruction, actorId, expectedUpdatedAt)
      ).rejects.toThrow(ProjectValidationError);
    });

    it('各フィールドを個別に更新できる', async () => {
      // Arrange
      const actorId = 'actor-123';
      const updatedProject = {
        ...mockProject,
        siteAddress: '更新後住所',
        updatedAt: new Date('2024-01-03'),
      };

      let capturedUpdateData: unknown = null;

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            update: vi.fn().mockImplementation((args) => {
              capturedUpdateData = args.data;
              return Promise.resolve(updatedProject);
            }),
          },
          user: {
            findUnique: vi.fn(),
          },
        };
        return fn(tx);
      });

      // Act
      await service.updateProject(
        'project-123',
        { siteAddress: '更新後住所' },
        actorId,
        expectedUpdatedAt
      );

      // Assert
      expect(capturedUpdateData).toEqual({ siteAddress: '更新後住所' });
    });

    it('監査ログにbefore/after状態が正しく記録される', async () => {
      // Arrange
      const actorId = 'actor-123';
      const updatedProject = {
        ...mockProject,
        name: '更新後名前',
        updatedAt: new Date('2024-01-03'),
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            findFirst: vi.fn().mockResolvedValue(null), // プロジェクト名重複なし
            update: vi.fn().mockResolvedValue(updatedProject),
          },
          user: {
            findUnique: vi.fn(),
          },
        };
        return fn(tx);
      });

      // Act
      await service.updateProject(
        'project-123',
        { name: '更新後名前' },
        actorId,
        expectedUpdatedAt
      );

      // Assert
      expect(mockAuditLogService.createLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PROJECT_UPDATED',
          before: expect.objectContaining({
            name: 'テストプロジェクト',
          }),
          after: expect.objectContaining({
            name: '更新後名前',
          }),
        })
      );
    });
  });

  describe('deleteProject - 追加テスト', () => {
    it('監査ログにbefore状態が記録されafter状態がnullになる', async () => {
      // Arrange
      const actorId = 'actor-123';
      const deletedProject = {
        ...mockProject,
        deletedAt: new Date(),
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            update: vi.fn().mockResolvedValue(deletedProject),
          },
        };
        return fn(tx);
      });

      // Act
      await service.deleteProject('project-123', actorId);

      // Assert
      expect(mockAuditLogService.createLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PROJECT_DELETED',
          before: expect.objectContaining({
            name: 'テストプロジェクト',
            tradingPartnerId: 'trading-partner-123',
            status: 'PREPARING',
          }),
          after: null,
        })
      );
    });
  });

  describe('getRelatedCounts - 追加テスト', () => {
    it('論理削除されたプロジェクトの場合はエラーを返す', async () => {
      // Arrange
      mockPrisma.project.findUnique = vi.fn().mockResolvedValue({
        ...mockProject,
        deletedAt: new Date(),
      });

      // Act & Assert
      await expect(service.getRelatedCounts('project-123')).rejects.toThrow(ProjectNotFoundError);
    });
  });

  /**
   * プロジェクト名一意性チェックのテスト
   *
   * Requirements:
   * - 1.15: プロジェクト作成時にプロジェクト名の重複チェックを実行
   * - 1.16: プロジェクト名の一意性チェックを作成時に実行
   * - 8.7: プロジェクト更新時に重複プロジェクト名でエラー表示
   * - 8.8: プロジェクト名の一意性チェックを更新時に実行（自身を除外）
   */
  describe('createProject - プロジェクト名一意性チェック (1.15, 1.16)', () => {
    const validInput: CreateProjectInput = {
      name: '新規プロジェクト',
      tradingPartnerId: 'trading-partner-123',
      salesPersonId: 'user-123',
    };

    it('同一プロジェクト名が既に存在する場合はDuplicateProjectNameErrorを返す', async () => {
      // Arrange
      const actorId = 'actor-123';
      const existingProject = {
        id: 'existing-project-id',
        name: '新規プロジェクト',
        deletedAt: null,
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          project: {
            findFirst: vi.fn().mockResolvedValue(existingProject),
            create: vi.fn(),
          },
          projectStatusHistory: {
            create: vi.fn(),
          },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(service.createProject(validInput, actorId)).rejects.toThrow(
        DuplicateProjectNameError
      );
    });

    it('同一プロジェクト名が存在しない場合は正常に作成される', async () => {
      // Arrange
      const actorId = 'actor-123';
      const createdProject = {
        ...mockProject,
        name: '新規プロジェクト',
        salesPerson: mockUser,
        constructionPerson: null,
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          project: {
            findFirst: vi.fn().mockResolvedValue(null), // 重複なし
            create: vi.fn().mockResolvedValue(createdProject),
          },
          projectStatusHistory: {
            create: vi.fn().mockResolvedValue({ id: 'history-1' }),
          },
        };
        return fn(tx);
      });

      // Act
      const result = await service.createProject(validInput, actorId);

      // Assert
      expect(result).toBeDefined();
      expect(result.name).toBe('新規プロジェクト');
    });

    it('論理削除されたプロジェクトと同名の場合は正常に作成される', async () => {
      // Arrange
      const actorId = 'actor-123';
      const createdProject = {
        ...mockProject,
        name: '新規プロジェクト',
        salesPerson: mockUser,
        constructionPerson: null,
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          project: {
            // findFirstは論理削除されていないプロジェクトのみ検索するため、nullを返す
            findFirst: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue(createdProject),
          },
          projectStatusHistory: {
            create: vi.fn().mockResolvedValue({ id: 'history-1' }),
          },
        };
        return fn(tx);
      });

      // Act
      const result = await service.createProject(validInput, actorId);

      // Assert
      expect(result).toBeDefined();
      expect(result.name).toBe('新規プロジェクト');
    });
  });

  describe('updateProject - プロジェクト名一意性チェック (8.7, 8.8)', () => {
    const expectedUpdatedAt = new Date('2024-01-02');

    it('別のプロジェクトと重複するプロジェクト名に変更しようとした場合はDuplicateProjectNameErrorを返す', async () => {
      // Arrange
      const actorId = 'actor-123';
      const updateInput: UpdateProjectInput = {
        name: '既存のプロジェクト名',
      };
      const existingProject = {
        id: 'another-project-id',
        name: '既存のプロジェクト名',
        deletedAt: null,
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject), // 更新対象のプロジェクト
            findFirst: vi.fn().mockResolvedValue(existingProject), // 重複チェック：他のプロジェクトが存在
            update: vi.fn(),
          },
        };
        return fn(tx);
      });

      // Act & Assert
      await expect(
        service.updateProject('project-123', updateInput, actorId, expectedUpdatedAt)
      ).rejects.toThrow(DuplicateProjectNameError);
    });

    it('同名でも自身のプロジェクトの場合はエラーなしで更新される', async () => {
      // Arrange
      const actorId = 'actor-123';
      const updateInput: UpdateProjectInput = {
        name: 'テストプロジェクト', // 現在の名前と同じ
      };
      const updatedProject = {
        ...mockProject,
        name: 'テストプロジェクト',
        updatedAt: new Date('2024-01-03'),
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            // findFirst は呼ばれない（名前が変更されていないため）
            findFirst: vi.fn(),
            update: vi.fn().mockResolvedValue(updatedProject),
          },
        };
        return fn(tx);
      });

      // Act
      const result = await service.updateProject(
        'project-123',
        updateInput,
        actorId,
        expectedUpdatedAt
      );

      // Assert
      expect(result).toBeDefined();
      expect(result.name).toBe('テストプロジェクト');
    });

    it('プロジェクト名を変更して重複がない場合は正常に更新される', async () => {
      // Arrange
      const actorId = 'actor-123';
      const updateInput: UpdateProjectInput = {
        name: '新しいプロジェクト名',
      };
      const updatedProject = {
        ...mockProject,
        name: '新しいプロジェクト名',
        updatedAt: new Date('2024-01-03'),
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            findFirst: vi.fn().mockResolvedValue(null), // 重複なし
            update: vi.fn().mockResolvedValue(updatedProject),
          },
        };
        return fn(tx);
      });

      // Act
      const result = await service.updateProject(
        'project-123',
        updateInput,
        actorId,
        expectedUpdatedAt
      );

      // Assert
      expect(result).toBeDefined();
      expect(result.name).toBe('新しいプロジェクト名');
    });

    it('論理削除されたプロジェクトと同名への変更は許可される', async () => {
      // Arrange
      const actorId = 'actor-123';
      const updateInput: UpdateProjectInput = {
        name: '削除済みプロジェクト名',
      };
      const updatedProject = {
        ...mockProject,
        name: '削除済みプロジェクト名',
        updatedAt: new Date('2024-01-03'),
      };

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            // findFirst は deletedAt: null の条件で検索するため、論理削除されたプロジェクトは返さない
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn().mockResolvedValue(updatedProject),
          },
        };
        return fn(tx);
      });

      // Act
      const result = await service.updateProject(
        'project-123',
        updateInput,
        actorId,
        expectedUpdatedAt
      );

      // Assert
      expect(result).toBeDefined();
      expect(result.name).toBe('削除済みプロジェクト名');
    });

    it('名前以外のフィールドのみ更新する場合は重複チェックをスキップする', async () => {
      // Arrange
      const actorId = 'actor-123';
      const updateInput: UpdateProjectInput = {
        description: '新しい説明文',
      };
      const updatedProject = {
        ...mockProject,
        description: '新しい説明文',
        updatedAt: new Date('2024-01-03'),
      };

      let findFirstCalled = false;

      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue({ id: 'trading-partner-123', deletedAt: null }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            findFirst: vi.fn().mockImplementation(() => {
              findFirstCalled = true;
              return Promise.resolve(null);
            }),
            update: vi.fn().mockResolvedValue(updatedProject),
          },
        };
        return fn(tx);
      });

      // Act
      const result = await service.updateProject(
        'project-123',
        updateInput,
        actorId,
        expectedUpdatedAt
      );

      // Assert
      expect(result).toBeDefined();
      expect(result.description).toBe('新しい説明文');
      // 名前が変更されていないので findFirst は呼ばれない
      expect(findFirstCalled).toBe(false);
    });
  });

  /**
   * ひらがな・カタカナ両対応検索テスト
   *
   * Requirements:
   * - 16.3, 22.5: フリガナ検索でひらがな・カタカナどちらの入力でも検索可能
   * - Task 28.1: プロジェクト検索でのひらがな・カタカナ両対応
   *
   * 取引先管理機能（trading-partner.service.ts）と同一パターンを採用
   */
  describe('getProjects - ひらがな・カタカナ両対応検索 (16.3, 22.5)', () => {
    it('ひらがな入力で取引先（カタカナフリガナ）が検索される', async () => {
      // Arrange: ひらがなで検索するケース
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);

      // Act: ひらがな「やまだ」で検索
      await service.getProjects(
        { search: 'やまだ' },
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert: カタカナ変換とひらがなの両方で検索される
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([
              // プロジェクト名は元の検索キーワード
              { name: { contains: 'やまだ', mode: 'insensitive' } },
              // 取引先名はカタカナ変換後
              { tradingPartner: { name: { contains: 'ヤマダ', mode: 'insensitive' } } },
              // 取引先名はひらがなでも検索
              { tradingPartner: { name: { contains: 'やまだ', mode: 'insensitive' } } },
              // フリガナはカタカナ変換後
              { tradingPartner: { nameKana: { contains: 'ヤマダ', mode: 'insensitive' } } },
            ]),
          }),
        })
      );
    });

    it('カタカナ入力で取引先（ひらがな名）が検索される', async () => {
      // Arrange: カタカナで検索するケース
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);

      // Act: カタカナ「ヤマダ」で検索
      await service.getProjects(
        { search: 'ヤマダ' },
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert: ひらがな変換後とカタカナの両方で検索される
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([
              // プロジェクト名は元の検索キーワード
              { name: { contains: 'ヤマダ', mode: 'insensitive' } },
              // 取引先名はカタカナ（変換不要）
              { tradingPartner: { name: { contains: 'ヤマダ', mode: 'insensitive' } } },
              // 取引先名はひらがな変換後
              { tradingPartner: { name: { contains: 'やまだ', mode: 'insensitive' } } },
              // フリガナはカタカナ（変換不要）
              { tradingPartner: { nameKana: { contains: 'ヤマダ', mode: 'insensitive' } } },
            ]),
          }),
        })
      );
    });

    it('混合かな入力（ひらがな＋カタカナ）でも検索される', async () => {
      // Arrange: 混合かな入力のケース
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);

      // Act: 混合「やまダ」で検索（ひらがな＋カタカナ混合）
      await service.getProjects(
        { search: 'やまダ' },
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert: カタカナ変換後「ヤマダ」とひらがな変換後「やまだ」で検索される
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([
              // プロジェクト名は元の検索キーワード
              { name: { contains: 'やまダ', mode: 'insensitive' } },
              // 取引先名はカタカナ変換後
              { tradingPartner: { name: { contains: 'ヤマダ', mode: 'insensitive' } } },
              // 取引先名はひらがな変換後
              { tradingPartner: { name: { contains: 'やまだ', mode: 'insensitive' } } },
              // フリガナはカタカナ変換後
              { tradingPartner: { nameKana: { contains: 'ヤマダ', mode: 'insensitive' } } },
            ]),
          }),
        })
      );
    });

    it('漢字入力では変換なしでそのまま検索される', async () => {
      // Arrange: 漢字で検索するケース（変換対象外）
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);

      // Act: 漢字「山田」で検索
      await service.getProjects(
        { search: '山田' },
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert: 漢字は変換されないのでそのまま
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([
              // プロジェクト名は元の検索キーワード
              { name: { contains: '山田', mode: 'insensitive' } },
              // 取引先名も変換なし（漢字はそのまま）
              { tradingPartner: { name: { contains: '山田', mode: 'insensitive' } } },
              { tradingPartner: { name: { contains: '山田', mode: 'insensitive' } } },
              // フリガナも変換なし
              { tradingPartner: { nameKana: { contains: '山田', mode: 'insensitive' } } },
            ]),
          }),
        })
      );
    });

    it('営業担当者・工事担当者の検索はかな変換なしで行われる', async () => {
      // Arrange: 担当者名の検索（かな変換対象外）
      mockPrisma.project.count = vi.fn().mockResolvedValue(1);
      mockPrisma.project.findMany = vi.fn().mockResolvedValue([mockProject]);

      // Act: ひらがなで検索
      await service.getProjects(
        { search: 'たなか' },
        { page: 1, limit: 20 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert: 担当者検索は元のキーワードのまま
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([
              // 営業担当者は元のキーワード
              { salesPerson: { displayName: { contains: 'たなか', mode: 'insensitive' } } },
              // 工事担当者も元のキーワード
              { constructionPerson: { displayName: { contains: 'たなか', mode: 'insensitive' } } },
            ]),
          }),
        })
      );
    });
  });

  // ==========================================================================
  // Task 39.1: getStatusCounts - ステータス別プロジェクト件数集計
  // Requirements: 23.2, 23.3, 23.4, 23.5, 23.6
  // ==========================================================================
  describe('getStatusCounts', () => {
    it('全12ステータスの件数が正しく集計されること (23.4)', async () => {
      // Arrange: groupByの結果をモック
      const groupByResult = [
        { status: 'PREPARING', _count: { _all: 5 } },
        { status: 'SURVEYING', _count: { _all: 3 } },
        { status: 'ESTIMATING', _count: { _all: 2 } },
        { status: 'COMPLETED', _count: { _all: 10 } },
      ];
      (mockPrisma.project as unknown as Record<string, ReturnType<typeof vi.fn>>).groupBy = vi
        .fn()
        .mockResolvedValue(groupByResult);

      // Act
      const result = await service.getStatusCounts();

      // Assert: 全12ステータスが返却される
      expect(result.counts.PREPARING).toBe(5);
      expect(result.counts.SURVEYING).toBe(3);
      expect(result.counts.ESTIMATING).toBe(2);
      expect(result.counts.COMPLETED).toBe(10);
      // 0件のステータスも0として返却される (23.5)
      expect(result.counts.APPROVING).toBe(0);
      expect(result.counts.CONTRACTING).toBe(0);
      expect(result.counts.CONSTRUCTING).toBe(0);
      expect(result.counts.DELIVERING).toBe(0);
      expect(result.counts.BILLING).toBe(0);
      expect(result.counts.AWAITING).toBe(0);
      expect(result.counts.CANCELLED).toBe(0);
      expect(result.counts.LOST).toBe(0);
    });

    it('合計件数が正しく算出されること (23.6)', async () => {
      // Arrange
      const groupByResult = [
        { status: 'PREPARING', _count: { _all: 5 } },
        { status: 'SURVEYING', _count: { _all: 3 } },
        { status: 'COMPLETED', _count: { _all: 10 } },
      ];
      (mockPrisma.project as unknown as Record<string, ReturnType<typeof vi.fn>>).groupBy = vi
        .fn()
        .mockResolvedValue(groupByResult);

      // Act
      const result = await service.getStatusCounts();

      // Assert
      expect(result.total).toBe(18);
    });

    it('閲覧範囲の絞り込み条件を与えると、論理削除の除外と AND で結んで数える（user-authentication タスク52.3）', async () => {
      const scopeWhere = { OR: [{ salesPersonId: 'user-1' }, { createdById: 'user-1' }] };
      (mockPrisma.project as unknown as Record<string, ReturnType<typeof vi.fn>>).groupBy = vi
        .fn()
        .mockResolvedValue([]);

      await service.getStatusCounts(scopeWhere);

      expect(
        (mockPrisma.project as unknown as Record<string, ReturnType<typeof vi.fn>>).groupBy
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { deletedAt: null, AND: [scopeWhere] },
        })
      );
    });

    it('論理削除されたプロジェクトがカウント対象外であること (23.2)', async () => {
      // Arrange
      (mockPrisma.project as unknown as Record<string, ReturnType<typeof vi.fn>>).groupBy = vi
        .fn()
        .mockResolvedValue([]);

      // Act
      await service.getStatusCounts();

      // Assert: deletedAt: null でフィルタされている
      expect(
        (mockPrisma.project as unknown as Record<string, ReturnType<typeof vi.fn>>).groupBy
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { deletedAt: null },
        })
      );
    });

    it('検索条件・フィルタ条件は適用されないこと (23.3)', async () => {
      // Arrange
      (mockPrisma.project as unknown as Record<string, ReturnType<typeof vi.fn>>).groupBy = vi
        .fn()
        .mockResolvedValue([]);

      // Act
      await service.getStatusCounts();

      // Assert: where条件はdeletedAt: nullのみ
      expect(
        (mockPrisma.project as unknown as Record<string, ReturnType<typeof vi.fn>>).groupBy
      ).toHaveBeenCalledWith({
        by: ['status'],
        _count: { _all: true },
        where: { deletedAt: null },
      });
    });

    it('0件のステータスも0として返却されること (23.5)', async () => {
      // Arrange: groupByの結果が空（プロジェクトなし）
      (mockPrisma.project as unknown as Record<string, ReturnType<typeof vi.fn>>).groupBy = vi
        .fn()
        .mockResolvedValue([]);

      // Act
      const result = await service.getStatusCounts();

      // Assert: 全ステータスが0
      expect(result.counts.PREPARING).toBe(0);
      expect(result.counts.SURVEYING).toBe(0);
      expect(result.counts.ESTIMATING).toBe(0);
      expect(result.counts.APPROVING).toBe(0);
      expect(result.counts.CONTRACTING).toBe(0);
      expect(result.counts.CONSTRUCTING).toBe(0);
      expect(result.counts.DELIVERING).toBe(0);
      expect(result.counts.BILLING).toBe(0);
      expect(result.counts.AWAITING).toBe(0);
      expect(result.counts.COMPLETED).toBe(0);
      expect(result.counts.CANCELLED).toBe(0);
      expect(result.counts.LOST).toBe(0);
      expect(result.total).toBe(0);
    });
  });

  // ==========================================================================
  // Task 40.2: excludeTerminalStatuses動作
  // Requirements: 2.7, 2.8
  // ==========================================================================
  describe('getProjects - excludeTerminalStatuses', () => {
    beforeEach(() => {
      (mockPrisma.project.count as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(0);
      (mockPrisma.project.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    });

    it('excludeTerminalStatuses=trueで終端ステータスのプロジェクトが除外されること (2.7)', async () => {
      // Act
      await service.getProjects(
        { excludeTerminalStatuses: true },
        { page: 1, limit: 100 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert: status notIn で COMPLETED, CANCELLED, LOST が除外される
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { notIn: ['COMPLETED', 'CANCELLED', 'LOST'] },
          }),
        })
      );
    });

    it('ステータスフィルタとexcludeTerminalStatusesの両方が指定された場合、ステータスフィルタが優先されること (2.8)', async () => {
      // Act
      await service.getProjects(
        { status: ['COMPLETED'], excludeTerminalStatuses: true },
        { page: 1, limit: 100 },
        { sort: 'updatedAt', order: 'desc' }
      );

      // Assert: ステータスフィルタが優先される（excludeTerminalStatusesは無視）
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { in: ['COMPLETED'] },
          }),
        })
      );
    });

    it('excludeTerminalStatuses未指定時は全ステータスのプロジェクトが返却されること', async () => {
      // Act
      await service.getProjects({}, { page: 1, limit: 100 }, { sort: 'updatedAt', order: 'desc' });

      // Assert: ステータスフィルタなし（where.statusが設定されない）
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            deletedAt: null,
          }),
        })
      );
      // status属性が含まれないことを確認
      const findManyMock = mockPrisma.project.findMany as unknown as ReturnType<typeof vi.fn>;
      const callArgs = findManyMock.mock.calls[0]?.[0] as { where: { status?: unknown } };
      expect(callArgs?.where?.status).toBeUndefined();
    });
  });

  /**
   * 取引先IDの実在検証
   *
   * @requirement project-management/REQ-13.3
   *
   * 条文（project-management 要件13 の 3）は「取引先が指定された場合、取引先IDが有効な
   * 取引先マスタのIDであることを検証する」と定める。外部キー制約だけでは条文を満たさない
   * ことをタスク 115.311 が実測した（実在しない取引先IDは作成経路で 400 の汎用
   * 「Database Error」、更新経路では 404 になり、論理削除済みの取引先IDは両経路とも
   * 素通りして書き込まれた）。よってサービス層で実在と有効性を検証する。
   */
  describe('取引先IDの実在検証 (project-management/REQ-13.3)', () => {
    const actorId = 'actor-123';

    function buildCreateTx(tradingPartnerLookup: unknown) {
      return {
        user: {
          findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
        },
        tradingPartner: {
          findUnique: vi.fn().mockResolvedValue(tradingPartnerLookup),
        },
        project: {
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({
            ...mockProject,
            salesPerson: mockUser,
            constructionPerson: null,
            createdBy: mockUser,
          }),
        },
        projectStatusHistory: {
          create: vi.fn().mockResolvedValue({ id: 'history-1' }),
        },
      };
    }

    const createInput: CreateProjectInput = {
      name: 'テストプロジェクト',
      tradingPartnerId: 'trading-partner-123',
      salesPersonId: 'user-123',
    };

    it('作成時: 取引先が存在しない場合は ProjectValidationError を投げる', async () => {
      let tx: ReturnType<typeof buildCreateTx> | undefined;
      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        tx = buildCreateTx(null);
        return fn(tx);
      });

      await expect(service.createProject(createInput, actorId)).rejects.toThrow(
        ProjectValidationError
      );
      expect(tx?.project.create).not.toHaveBeenCalled();
    });

    it('作成時: 取引先が論理削除済みの場合は ProjectValidationError を投げる', async () => {
      let tx: ReturnType<typeof buildCreateTx> | undefined;
      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        tx = buildCreateTx({ id: 'trading-partner-123', deletedAt: new Date('2024-01-01') });
        return fn(tx);
      });

      await expect(service.createProject(createInput, actorId)).rejects.toThrow(
        ProjectValidationError
      );
      expect(tx?.project.create).not.toHaveBeenCalled();
    });

    it('作成時: エラーの validationErrors は tradingPartnerId を名指しする', async () => {
      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => fn(buildCreateTx(null)));

      await expect(service.createProject(createInput, actorId)).rejects.toMatchObject({
        validationErrors: { tradingPartnerId: expect.any(String) },
      });
    });

    it('作成時: 有効な取引先の場合は作成が進む', async () => {
      let tx: ReturnType<typeof buildCreateTx> | undefined;
      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        tx = buildCreateTx({ id: 'trading-partner-123', deletedAt: null });
        return fn(tx);
      });

      await expect(service.createProject(createInput, actorId)).resolves.toBeDefined();
      expect(tx?.tradingPartner.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'trading-partner-123' } })
      );
    });

    it('作成時: 取引先が未指定なら照会そのものを行わない', async () => {
      let tx: ReturnType<typeof buildCreateTx> | undefined;
      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        tx = buildCreateTx(null);
        return fn(tx);
      });

      await expect(
        service.createProject({ name: 'テストプロジェクト', salesPersonId: 'user-123' }, actorId)
      ).resolves.toBeDefined();
      expect(tx?.tradingPartner.findUnique).not.toHaveBeenCalled();
    });

    it('更新時: 取引先が存在しない場合は ProjectValidationError を投げる', async () => {
      let updateFn: ReturnType<typeof vi.fn> | undefined;
      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        updateFn = vi.fn();
        const tx = {
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            findFirst: vi.fn().mockResolvedValue(null),
            update: updateFn,
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          tradingPartner: {
            findUnique: vi.fn().mockResolvedValue(null),
          },
        };
        return fn(tx);
      });

      await expect(
        service.updateProject(
          'project-123',
          { tradingPartnerId: 'trading-partner-999' },
          actorId,
          new Date('2024-01-02')
        )
      ).rejects.toThrow(ProjectValidationError);
      expect(updateFn).not.toHaveBeenCalled();
    });

    it('更新時: 取引先が論理削除済みの場合は ProjectValidationError を投げる', async () => {
      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        const tx = {
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          tradingPartner: {
            findUnique: vi
              .fn()
              .mockResolvedValue({ id: 'trading-partner-456', deletedAt: new Date('2024-01-01') }),
          },
        };
        return fn(tx);
      });

      await expect(
        service.updateProject(
          'project-123',
          { tradingPartnerId: 'trading-partner-456' },
          actorId,
          new Date('2024-01-02')
        )
      ).rejects.toThrow(ProjectValidationError);
    });

    it('更新時: 取引先の解除（null）では照会を行わない', async () => {
      let lookup: ReturnType<typeof vi.fn> | undefined;
      mockPrisma.$transaction = vi.fn().mockImplementation(async (fn) => {
        lookup = vi.fn().mockResolvedValue(null);
        const tx = {
          project: {
            findUnique: vi.fn().mockResolvedValue(mockProject),
            findFirst: vi.fn().mockResolvedValue(null),
            update: vi.fn().mockResolvedValue({
              ...mockProject,
              tradingPartnerId: null,
              tradingPartner: null,
              updatedAt: new Date('2024-01-03'),
            }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({ ...mockUser, userRoles: [] }),
          },
          tradingPartner: { findUnique: lookup },
        };
        return fn(tx);
      });

      await expect(
        service.updateProject(
          'project-123',
          { tradingPartnerId: null },
          actorId,
          new Date('2024-01-02')
        )
      ).resolves.toBeDefined();
      expect(lookup).not.toHaveBeenCalled();
    });
  });
});
