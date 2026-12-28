/**
 * @fileoverview ReceivedQuotationService ユニットテスト（改訂版: Task 20.2）
 *
 * TDD: RED phase - テストを先に書く
 *
 * Requirements:
 * - 11.1: 受領見積書登録ボタン
 * - 11.2: 受領見積書登録フォーム
 * - 11.3: 受領見積書名（必須）
 * - 11.4: 提出日（必須）
 * - 11.6, 11.8: ファイルアップロード
 * - 11.9, 11.10: バリデーションエラー
 * - 11.11: 複数の受領見積書を許可
 * - 11.14: ファイルプレビュー
 * - 11.15, 11.16, 11.17: 編集・削除
 * - 11.22: ファイルまたは明細行データのいずれかが必須
 *
 * Task 12.1: ReceivedQuotationServiceの実装
 * Task 20.2: contentType/textContent廃止、ファイル+明細行共存モデルへ移行
 *
 * @module tests/unit/services/received-quotation.service
 */

import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import type { ProjectScopeService } from '../../../services/project-scope.service.js';
import {
  ReceivedQuotationService,
  RECEIVED_QUOTATION_SIGNED_URL_EXPIRES_IN,
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE,
  computeOriginalFingerprint,
} from '../../../services/received-quotation.service.js';
import type { PrismaClient } from '../../../generated/prisma/client.js';
import type { StorageProvider } from '../../../storage/storage-provider.interface.js';
import type { IAuditLogService } from '../../../types/audit-log.types.js';
import {
  ReceivedQuotationNotFoundError,
  ReceivedQuotationConflictError,
  InvalidContentTypeError,
  InvalidFileTypeError,
  FileSizeLimitExceededError,
  DuplicateOriginalError,
  DUPLICATE_ORIGINAL_MESSAGE,
  ReadingConfirmedAtInvalidError,
} from '../../../errors/receivedQuotationError.js';
import { EstimateRequestNotFoundError } from '../../../errors/estimateRequestError.js';
import { ProjectNotFoundError } from '../../../errors/projectError.js';
import { ValidationError } from '../../../errors/apiError.js';
import logger from '../../../utils/logger.js';

// PrismaClientモック
const createMockPrisma = () => {
  return {
    receivedQuotation: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    estimateRequest: {
      findUnique: vi.fn(),
    },
    $transaction: vi.fn((fn) =>
      fn({
        receivedQuotation: {
          create: vi.fn(),
          findUnique: vi.fn(),
          findMany: vi.fn(),
          update: vi.fn(),
          count: vi.fn(),
        },
        estimateRequest: {
          findUnique: vi.fn(),
        },
      })
    ),
  } as unknown as PrismaClient;
};

// StorageProviderモック
const createMockStorageProvider = (): StorageProvider => ({
  type: 'local' as const,
  upload: vi.fn().mockResolvedValue({ key: 'test-key', size: 1000, etag: 'test-etag' }),
  get: vi.fn().mockResolvedValue(Buffer.from('test')),
  delete: vi.fn().mockResolvedValue(undefined),
  copy: vi.fn().mockResolvedValue(undefined),
  exists: vi.fn().mockResolvedValue(true),
  getSignedUrl: vi.fn().mockResolvedValue('https://example.com/signed-url'),
  getPublicUrl: vi.fn().mockReturnValue(null),
  testConnection: vi.fn().mockResolvedValue(true),
  disconnect: vi.fn().mockResolvedValue(undefined),
});

/** 操作した利用者（監査ログの実行者。estimate-request の Requirement 14.7、タスク111.1） */
const ACTOR_ID = 'user-actor-001';

/**
 * 画面の入口（design の Service Interface の `QuotationOrigin`。タスク123.2）。入口を主題にしない検証の
 * 作成の入力は、画面の登録として渡す
 */
const SCREEN_ORIGIN = { kind: 'screen' } as const;

/**
 * 見積依頼の文脈（design の Service Interface の `QuotationContext`。タスク113.1）。
 * 既存の検証は入力に見積依頼の ID を置いていたため、その値から文脈を作って渡す
 */
const requestContextOf = (input: {
  estimateRequestId: string;
}): { kind: 'estimateRequest'; estimateRequestId: string } => ({
  kind: 'estimateRequest',
  estimateRequestId: input.estimateRequestId,
});

describe('ReceivedQuotationService', () => {
  let service: ReceivedQuotationService;
  let mockPrisma: PrismaClient;
  let mockStorageProvider: StorageProvider;
  /** 署名付きURLの発行の判定（タスク103.1）。既定は範囲内 */
  let mockProjectScope: { canAccessProject: Mock<ProjectScopeService['canAccessProject']> };
  /** 監査ログの記録（タスク111.1） */
  let mockAuditLogService: {
    createLog: Mock<IAuditLogService['createLog']>;
    getLogs: Mock<IAuditLogService['getLogs']>;
    exportLogs: Mock<IAuditLogService['exportLogs']>;
  };

  beforeEach(() => {
    mockPrisma = createMockPrisma();
    // 一覧は見積依頼が生きていることを確かめる（14.11）。作成などの検査は各テストで置き換える
    vi.mocked(mockPrisma.estimateRequest.findUnique).mockResolvedValue({
      deletedAt: null,
    } as never);
    mockStorageProvider = createMockStorageProvider();
    mockProjectScope = {
      canAccessProject: vi.fn<ProjectScopeService['canAccessProject']>().mockResolvedValue(true),
    };
    mockAuditLogService = {
      createLog: vi.fn<IAuditLogService['createLog']>(),
      getLogs: vi.fn<IAuditLogService['getLogs']>(),
      exportLogs: vi.fn<IAuditLogService['exportLogs']>(),
    };
    service = new ReceivedQuotationService({
      prisma: mockPrisma,
      storageProvider: mockStorageProvider,
      auditLogService: mockAuditLogService,
      projectScopeService: mockProjectScope,
    });
  });

  describe('create', () => {
    /**
     * @requirement estimate-request/REQ-14.1: The システム shall 受領見積書を見積依頼に紐づけて保存する
     *
     * 本検証は当該条文を機構として観測する。`ReceivedQuotationService.create` が
     * トランザクション内で `receivedQuotation.create` へ渡す `data` に、入力の
     * `estimateRequestId` がそのまま載ることを主張する。紐づけは外部キーの値として
     * 書き込みへ現れるため、これが「見積依頼に紐づけて保存する」の観測点である。
     * 観測の対象は本番モジュール backend/src/services/received-quotation.service.ts の
     * `create` であり、当該サービスは
     * backend/src/routes/received-quotation.routes.ts が取り込むため本番の経路に乗る。
     *
     * **この主張は本タスク（115.315）で足した。** 従前この検証は返り値の id・名称・
     * ファイル名しか見ておらず、書き込みの写しから `estimateRequestId` を落としても
     * 緑のままだった。条文を名乗っていたのは
     * backend/src/__tests__/unit/models/received-quotation-revised.model.test.ts の
     * 前書きだけで、同ファイルは生成された Prisma クライアントのみを取り込むため
     * `npm run check:req-coverage` は「到達しない被覆源のみの受入基準」へ分類していた。
     * 観測が無いまま名乗りだけを移すことは禁じられているため、先に観測を足した。
     *
     * 空振りでないことの実測（2026-09-07。採取は
     * `npm --prefix backend run test -- src/__tests__/unit/services/received-quotation.service.test.ts`。
     * 変異は復元済み）: `create` の書き込みの写しから `estimateRequestId` を外すと
     * 53件中1件（本検証）が落ちる。同じ変異を、本ファイルを HEAD（主張を足す前）の版へ
     * 戻して掛けると 53件すべてが緑のままだった。
     */
    it('ファイルなしで受領見積書を作成する（Requirements: 11.3, 11.4）', async () => {
      // Arrange: ファイルなしだが明細行ありで作成（Requirements: 11.22 - ファイルまたは明細行のいずれかが必須）
      const lineItems = [
        { name: '工事A', sortOrder: 0, quantity: 1, unitPrice: 10000, amount: 10000 },
      ];
      const input = {
        origin: SCREEN_ORIGIN,
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        lineItems,
      };

      const mockEstimateRequest = {
        id: 'er-001',
        deletedAt: null,
        projectId: 'project-001',
        tradingPartnerId: 'tp-001',
        tradingPartner: { name: '協力業者A' },
      };

      const mockCreatedQuotation = {
        id: 'rq-001',
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        createdAt: new Date('2026-01-23T00:00:00Z'),
        updatedAt: new Date('2026-01-23T00:00:00Z'),
        deletedAt: null,
        lineItems: [{ id: 'li-001', receivedQuotationId: 'rq-001', ...lineItems[0] }],
      };

      // 書き込みの写しを検証するため、二重を変数へ束ねる
      const createQuotation = vi.fn().mockResolvedValue(mockCreatedQuotation);

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          estimateRequest: {
            findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
          },
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            create: createQuotation,
          },
          receivedQuotationLineItem: {
            createMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      // Act
      const { quotation: result } = await service.create(requestContextOf(input), input, ACTOR_ID);

      // Assert
      expect(result.id).toBe('rq-001');
      expect(result.name).toBe('テスト受領見積書');
      expect(result.fileName).toBeNull();

      // 見積依頼への紐づけが書き込みへ載ること（上の JSDoc の @requirement の観測点）
      expect(createQuotation).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            estimateRequestId: 'er-001',
          }),
        })
      );
    });

    it('ファイル付きで受領見積書を作成する（Requirements: 11.6, 11.8）', async () => {
      // Arrange
      const input = {
        origin: SCREEN_ORIGIN,
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書（PDF）',
        submittedAt: new Date('2026-01-23'),
        file: {
          buffer: Buffer.from('PDF content'),
          originalName: '見積書.pdf',
          mimeType: 'application/pdf',
          size: 10000,
        },
      };

      const mockEstimateRequest = {
        id: 'er-001',
        deletedAt: null,
        projectId: 'project-001',
        tradingPartnerId: 'tp-001',
        tradingPartner: { name: '協力業者A' },
      };

      const mockCreatedQuotation = {
        id: 'rq-002',
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書（PDF）',
        submittedAt: new Date('2026-01-23'),
        filePath: 'quotations/er-001/rq-002/見積書.pdf',
        fileName: '見積書.pdf',
        fileMimeType: 'application/pdf',
        fileSize: 10000,
        createdAt: new Date('2026-01-23T00:00:00Z'),
        updatedAt: new Date('2026-01-23T00:00:00Z'),
        deletedAt: null,
      };

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          estimateRequest: {
            findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
          },
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue(mockCreatedQuotation),
            update: vi.fn().mockResolvedValue(mockCreatedQuotation),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      // Act
      const { quotation: result } = await service.create(requestContextOf(input), input, ACTOR_ID);

      // Assert
      expect(result.id).toBe('rq-002');
      expect(result.fileName).toBe('見積書.pdf');
      expect(result.fileMimeType).toBe('application/pdf');
      expect(mockStorageProvider.upload).toHaveBeenCalled();
    });

    it('見積依頼が存在しない場合、エラーを発生させる', async () => {
      // Arrange: 明細行ありでバリデーションを通過させるが、見積依頼が存在しない
      const input = {
        origin: SCREEN_ORIGIN,
        estimateRequestId: 'er-nonexistent',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        lineItems: [{ name: '工事A', sortOrder: 0, quantity: 1, unitPrice: 10000, amount: 10000 }],
      };

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          estimateRequest: {
            findUnique: vi.fn().mockResolvedValue(null),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      // Act & Assert
      await expect(service.create(requestContextOf(input), input, ACTOR_ID)).rejects.toThrow(
        EstimateRequestNotFoundError
      );
    });

    it('許可されていないファイル形式の場合、エラーを発生させる（Requirements: 11.8）', async () => {
      // Arrange
      const input = {
        origin: SCREEN_ORIGIN,
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        file: {
          buffer: Buffer.from('invalid content'),
          originalName: 'test.exe',
          mimeType: 'application/x-msdownload',
          size: 1000,
        },
      };

      // Act & Assert
      await expect(service.create(requestContextOf(input), input, ACTOR_ID)).rejects.toThrow(
        InvalidFileTypeError
      );
    });

    it('ファイルサイズが10MBを超える場合、エラーを発生させる（Requirements: 11.9）', async () => {
      // Arrange
      const input = {
        origin: SCREEN_ORIGIN,
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        file: {
          buffer: Buffer.from('large content'),
          originalName: 'large.pdf',
          mimeType: 'application/pdf',
          size: 11 * 1024 * 1024, // 11MB
        },
      };

      // Act & Assert
      await expect(service.create(requestContextOf(input), input, ACTOR_ID)).rejects.toThrow(
        FileSizeLimitExceededError
      );
    });

    it('Excelファイルで受領見積書を作成する', async () => {
      // Arrange
      const input = {
        origin: SCREEN_ORIGIN,
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書（Excel）',
        submittedAt: new Date('2026-01-23'),
        file: {
          buffer: Buffer.from('Excel content'),
          originalName: '見積書.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          size: 5000,
        },
      };

      const mockEstimateRequest = {
        id: 'er-001',
        deletedAt: null,
        projectId: 'project-001',
        tradingPartnerId: 'tp-001',
        tradingPartner: { name: '協力業者A' },
      };

      const mockCreatedQuotation = {
        id: 'rq-003',
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書（Excel）',
        submittedAt: new Date('2026-01-23'),
        filePath: 'quotations/er-001/rq-003/見積書.xlsx',
        fileName: '見積書.xlsx',
        fileMimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileSize: 5000,
        createdAt: new Date('2026-01-23T00:00:00Z'),
        updatedAt: new Date('2026-01-23T00:00:00Z'),
        deletedAt: null,
      };

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          estimateRequest: {
            findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
          },
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue(mockCreatedQuotation),
            update: vi.fn().mockResolvedValue(mockCreatedQuotation),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      // Act
      const { quotation: result } = await service.create(requestContextOf(input), input, ACTOR_ID);

      // Assert
      expect(result.fileMimeType).toBe(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
    });

    it('画像ファイルで受領見積書を作成する', async () => {
      // Arrange
      const input = {
        origin: SCREEN_ORIGIN,
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書（画像）',
        submittedAt: new Date('2026-01-23'),
        file: {
          buffer: Buffer.from('Image content'),
          originalName: '見積書.jpg',
          mimeType: 'image/jpeg',
          size: 2000,
        },
      };

      const mockEstimateRequest = {
        id: 'er-001',
        deletedAt: null,
        projectId: 'project-001',
        tradingPartnerId: 'tp-001',
        tradingPartner: { name: '協力業者A' },
      };

      const mockCreatedQuotation = {
        id: 'rq-004',
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書（画像）',
        submittedAt: new Date('2026-01-23'),
        filePath: 'quotations/er-001/rq-004/見積書.jpg',
        fileName: '見積書.jpg',
        fileMimeType: 'image/jpeg',
        fileSize: 2000,
        createdAt: new Date('2026-01-23T00:00:00Z'),
        updatedAt: new Date('2026-01-23T00:00:00Z'),
        deletedAt: null,
      };

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          estimateRequest: {
            findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
          },
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue(mockCreatedQuotation),
            update: vi.fn().mockResolvedValue(mockCreatedQuotation),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      // Act
      const { quotation: result } = await service.create(requestContextOf(input), input, ACTOR_ID);

      // Assert
      expect(result.fileMimeType).toBe('image/jpeg');
    });
  });

  describe('findById', () => {
    it('受領見積書詳細を取得する', async () => {
      // Arrange
      const quotationId = 'rq-001';
      const mockQuotation = {
        id: 'rq-001',
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        createdAt: new Date('2026-01-23T00:00:00Z'),
        updatedAt: new Date('2026-01-23T00:00:00Z'),
        deletedAt: null,
      };

      vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(mockQuotation as never);

      // Act
      const result = await service.findById(quotationId);

      // Assert
      expect(result).not.toBeNull();
      expect(result!.id).toBe('rq-001');
      expect(result!.name).toBe('テスト受領見積書');
    });

    it('存在しない受領見積書の場合、nullを返す', async () => {
      // Arrange
      vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(null);

      // Act
      const result = await service.findById('rq-nonexistent');

      // Assert
      expect(result).toBeNull();
    });

    describe('論理削除された見積依頼の配下（Requirement 14.9）', () => {
      const row = (estimateRequest: { deletedAt: Date | null } | null) => ({
        id: 'rq-001',
        estimateRequestId: estimateRequest === null ? null : 'er-001',
        projectId: 'project-001',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        createdAt: new Date('2026-01-23T00:00:00Z'),
        updatedAt: new Date('2026-01-23T00:00:00Z'),
        deletedAt: null,
        lineItems: [],
        estimateRequest,
      });

      it('見積依頼が論理削除されていれば、nullを返す', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          row({ deletedAt: new Date('2026-11-30T00:00:00Z') }) as never
        );

        expect(await service.findById('rq-001')).toBeNull();
        // 親の論理削除を読むために、見積依頼の削除日時を同じ読み出しで取る
        expect(mockPrisma.receivedQuotation.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({
            include: expect.objectContaining({
              estimateRequest: { select: { deletedAt: true } },
            }),
          })
        );
      });

      it('見積依頼が論理削除されていなければ返し、応答に見積依頼の中身を含めない', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          row({ deletedAt: null }) as never
        );

        const result = await service.findById('rq-001');

        expect(result?.id).toBe('rq-001');
        expect(result).not.toHaveProperty('estimateRequest');
      });

      it('見積依頼の無い受領見積書は返す', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(row(null) as never);

        const result = await service.findById('rq-001');

        expect(result?.id).toBe('rq-001');
        expect(result?.estimateRequestId).toBeNull();
      });
    });

    it('論理削除された受領見積書の場合、nullを返す', async () => {
      // Arrange
      const mockQuotation = {
        id: 'rq-001',
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: new Date(), // 論理削除済み
      };

      vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(mockQuotation as never);

      // Act
      const result = await service.findById('rq-001');

      // Assert
      expect(result).toBeNull();
    });
  });

  describe('論理削除された見積依頼の配下の更新・削除・プレビュー・一覧（Requirements 14.10, 14.11）', () => {
    const deletedAt = new Date('2026-12-27T00:00:00Z');
    const underDeleted = {
      id: 'rq-001',
      estimateRequestId: 'er-001',
      projectId: 'project-001',
      filePath: 'quotations/er-001/rq-001/a.pdf',
      fileName: 'a.pdf',
      updatedAt: new Date('2026-01-23T00:00:00Z'),
      deletedAt: null,
      estimateRequest: { deletedAt },
    };

    function transactionWith(update: ReturnType<typeof vi.fn>): void {
      vi.mocked(mockPrisma.$transaction).mockImplementation((async (
        fn: (tx: unknown) => Promise<unknown>
      ) =>
        fn({
          receivedQuotation: {
            findUnique: vi.fn().mockResolvedValue(underDeleted),
            update,
          },
        })) as never);
    }

    it('update は不在とし、書き込まない（古い基準時刻でも競合にしない）', async () => {
      const write = vi.fn();
      transactionWith(write);

      await expect(
        service.update('rq-001', { name: '変更' }, new Date(0), 'user-001')
      ).rejects.toBeInstanceOf(ReceivedQuotationNotFoundError);
      expect(write).not.toHaveBeenCalled();
    });

    it('delete は不在とし、書き込まない', async () => {
      const write = vi.fn();
      transactionWith(write);

      await expect(
        service.delete('rq-001', underDeleted.updatedAt, 'user-001')
      ).rejects.toBeInstanceOf(ReceivedQuotationNotFoundError);
      expect(write).not.toHaveBeenCalled();
      expect(mockStorageProvider.delete).not.toHaveBeenCalled();
    });

    it('getFilePreviewUrl は不在とし、署名付き URL を発行しない', async () => {
      vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(underDeleted as never);

      await expect(service.getFilePreviewUrl('rq-001', 'user-001')).rejects.toBeInstanceOf(
        ReceivedQuotationNotFoundError
      );
      expect(mockStorageProvider.getSignedUrl).not.toHaveBeenCalled();
    });

    it.each([
      ['論理削除された', { deletedAt }],
      ['存在しない', null],
    ])('findByEstimateRequestId は%s見積依頼を不在とする', async (_label, estimateRequest) => {
      vi.mocked(mockPrisma.estimateRequest.findUnique).mockResolvedValue(estimateRequest as never);

      await expect(service.findByEstimateRequestId('er-001')).rejects.toBeInstanceOf(
        EstimateRequestNotFoundError
      );
      expect(mockPrisma.receivedQuotation.findMany).not.toHaveBeenCalled();
    });
  });

  describe('findByEstimateRequestId', () => {
    it('見積依頼に紐付く受領見積書一覧を取得する（Requirements: 11.11）', async () => {
      // Arrange
      const estimateRequestId = 'er-001';
      const mockQuotations = [
        {
          id: 'rq-001',
          estimateRequestId: 'er-001',
          name: '受領見積書1',
          submittedAt: new Date('2026-01-23'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          createdAt: new Date('2026-01-23T00:00:00Z'),
          updatedAt: new Date('2026-01-23T00:00:00Z'),
          deletedAt: null,
        },
        {
          id: 'rq-002',
          estimateRequestId: 'er-001',
          name: '受領見積書2',
          submittedAt: new Date('2026-01-22'),
          filePath: 'quotations/er-001/rq-002/見積書.pdf',
          fileName: '見積書.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 10000,
          createdAt: new Date('2026-01-22T00:00:00Z'),
          updatedAt: new Date('2026-01-22T00:00:00Z'),
          deletedAt: null,
        },
      ];

      vi.mocked(mockPrisma.receivedQuotation.findMany).mockResolvedValue(mockQuotations as never);

      // Act
      const result = await service.findByEstimateRequestId(estimateRequestId);

      // Assert
      expect(result).toHaveLength(2);
      expect(result[0]!.name).toBe('受領見積書1');
      expect(result[1]!.name).toBe('受領見積書2');
    });

    it('論理削除された受領見積書は除外する', async () => {
      // Arrange
      vi.mocked(mockPrisma.receivedQuotation.findMany).mockResolvedValue([]);

      // Act
      const result = await service.findByEstimateRequestId('er-001');

      // Assert
      expect(result).toHaveLength(0);
      expect(mockPrisma.receivedQuotation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            deletedAt: null,
          }),
        })
      );
    });
  });

  describe('update', () => {
    it('受領見積書を更新する（Requirements: 11.15）', async () => {
      // Arrange
      const quotationId = 'rq-001';
      const expectedUpdatedAt = new Date('2026-01-23T00:00:00Z');
      const input = {
        name: '更新後の受領見積書名',
        submittedAt: new Date('2026-01-24'),
      };

      const mockQuotation = {
        id: 'rq-001',
        estimateRequestId: 'er-001',
        name: '元の受領見積書名',
        submittedAt: new Date('2026-01-23'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        createdAt: new Date('2026-01-22T00:00:00Z'),
        updatedAt: expectedUpdatedAt,
        deletedAt: null,
      };

      const mockUpdatedQuotation = {
        ...mockQuotation,
        name: '更新後の受領見積書名',
        submittedAt: new Date('2026-01-24'),
        updatedAt: new Date('2026-01-23T01:00:00Z'),
      };

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn().mockResolvedValue(mockQuotation),
            update: vi.fn().mockResolvedValue(mockUpdatedQuotation),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      // Act
      const { quotation: result } = await service.update(
        quotationId,
        input,
        expectedUpdatedAt,
        ACTOR_ID
      );

      // Assert
      expect(result.name).toBe('更新後の受領見積書名');
    });

    it('楽観的排他制御エラー時はConflictErrorを発生させる', async () => {
      // Arrange
      const actualUpdatedAt = new Date('2026-01-23T01:00:00Z');
      const expectedUpdatedAt = new Date('2026-01-23T00:00:00Z'); // 異なる日時

      const mockQuotation = {
        id: 'rq-001',
        estimateRequestId: 'er-001',
        name: '受領見積書',
        submittedAt: new Date('2026-01-23'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        createdAt: new Date(),
        updatedAt: actualUpdatedAt,
        deletedAt: null,
      };

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn().mockResolvedValue(mockQuotation),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      // Act & Assert
      await expect(
        service.update('rq-001', { name: '新しい名前' }, expectedUpdatedAt, ACTOR_ID)
      ).rejects.toThrow(ReceivedQuotationConflictError);
    });

    it('ファイル変更時に旧ファイルを削除する', async () => {
      // Arrange
      const quotationId = 'rq-001';
      const expectedUpdatedAt = new Date('2026-01-23T00:00:00Z');
      const input = {
        file: {
          buffer: Buffer.from('New PDF content'),
          originalName: '新しい見積書.pdf',
          mimeType: 'application/pdf',
          size: 15000,
        },
      };

      const mockQuotation = {
        id: 'rq-001',
        estimateRequestId: 'er-001',
        name: '受領見積書',
        submittedAt: new Date('2026-01-23'),
        filePath: 'quotations/er-001/rq-001/旧見積書.pdf', // 旧ファイル
        fileName: '旧見積書.pdf',
        fileMimeType: 'application/pdf',
        fileSize: 10000,
        createdAt: new Date('2026-01-22T00:00:00Z'),
        updatedAt: expectedUpdatedAt,
        deletedAt: null,
      };

      const mockUpdatedQuotation = {
        ...mockQuotation,
        filePath: 'quotations/er-001/rq-001/新しい見積書.pdf',
        fileName: '新しい見積書.pdf',
        fileSize: 15000,
        updatedAt: new Date('2026-01-23T01:00:00Z'),
      };

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn().mockResolvedValue(mockQuotation),
            update: vi.fn().mockResolvedValue(mockUpdatedQuotation),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      // Act
      await service.update(quotationId, input, expectedUpdatedAt, ACTOR_ID);

      // Assert
      expect(mockStorageProvider.upload).toHaveBeenCalled();
      expect(mockStorageProvider.delete).toHaveBeenCalledWith(
        'quotations/er-001/rq-001/旧見積書.pdf'
      );
    });

    describe('同じファイル名での差し替え（2026-11-21 の不具合の是正）', () => {
      const expectedUpdatedAt = new Date('2026-01-23T00:00:00Z');
      const OLD_PATH = 'quotations/er-001/rq-001/見積書.pdf';
      const sameNameFile = {
        buffer: Buffer.from('差し替えた PDF の中身'),
        originalName: '見積書.pdf',
        mimeType: 'application/pdf',
        size: 15000,
      };
      const current = {
        id: 'rq-001',
        estimateRequestId: 'er-001',
        projectId: 'project-001',
        name: '受領見積書',
        submittedAt: new Date('2026-01-23'),
        filePath: OLD_PATH,
        fileName: '見積書.pdf',
        fileMimeType: 'application/pdf',
        fileSize: 10000,
        createdAt: new Date('2026-01-22T00:00:00Z'),
        updatedAt: expectedUpdatedAt,
        deletedAt: null,
      };

      const setupTx = (options: { failOnCommit: boolean }) => {
        const update = vi.fn().mockImplementation(({ data }: { data: { filePath?: string } }) =>
          Promise.resolve({
            ...current,
            ...data,
            fileName: '見積書.pdf',
            updatedAt: new Date('2026-01-23T01:00:00Z'),
          })
        );
        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              findUnique: vi.fn().mockResolvedValue(current),
              update,
            },
          };
          const result = await fn(txClient as unknown as PrismaClient);
          if (options.failOnCommit) {
            throw new Error('確定の失敗');
          }
          return result;
        });
        return update;
      };

      it('差し替えのファイルを今の格納先とは別の格納先へ送り、新しいファイルを取り除かず、旧ファイルだけを取り除く', async () => {
        const update = setupTx({ failOnCommit: false });

        await service.update('rq-001', { file: sameNameFile }, expectedUpdatedAt, ACTOR_ID);

        expect(mockStorageProvider.upload).toHaveBeenCalledTimes(1);
        const uploadedPath = vi.mocked(mockStorageProvider.upload).mock.calls[0]![0];
        expect(uploadedPath).not.toBe(OLD_PATH);
        expect(uploadedPath.startsWith('quotations/er-001/rq-001/')).toBe(true);
        expect(uploadedPath.endsWith('/見積書.pdf')).toBe(true);
        expect(update.mock.calls[0]![0].data.filePath).toBe(uploadedPath);
        expect(mockStorageProvider.delete).toHaveBeenCalledTimes(1);
        expect(mockStorageProvider.delete).toHaveBeenCalledWith(OLD_PATH);
      });

      it('同じファイル名で 2 度続けて差し替えても、毎回いまの格納先と違う格納先へ送る', async () => {
        setupTx({ failOnCommit: false });
        await service.update('rq-001', { file: sameNameFile }, expectedUpdatedAt, ACTOR_ID);
        const firstPath = vi.mocked(mockStorageProvider.upload).mock.calls[0]![0];

        current.filePath = firstPath;
        try {
          vi.mocked(mockStorageProvider.upload).mockClear();
          vi.mocked(mockStorageProvider.delete).mockClear();
          setupTx({ failOnCommit: false });
          await service.update('rq-001', { file: sameNameFile }, expectedUpdatedAt, ACTOR_ID);
        } finally {
          current.filePath = OLD_PATH;
        }

        const secondPath = vi.mocked(mockStorageProvider.upload).mock.calls[0]![0];
        expect(secondPath).not.toBe(firstPath);
        expect(mockStorageProvider.delete).toHaveBeenCalledWith(firstPath);
        expect(mockStorageProvider.delete).not.toHaveBeenCalledWith(secondPath);
      });

      it('トランザクションの確定に失敗したら、旧ファイルを取り除かない', async () => {
        setupTx({ failOnCommit: true });

        await expect(
          service.update('rq-001', { file: sameNameFile }, expectedUpdatedAt, ACTOR_ID)
        ).rejects.toThrow('確定の失敗');

        expect(mockStorageProvider.delete).not.toHaveBeenCalledWith(OLD_PATH);
      });
    });
  });

  describe('delete', () => {
    it('受領見積書を論理削除し、ファイルを物理削除する（Requirements: 11.16, 11.17）', async () => {
      // Arrange
      const quotationId = 'rq-001';
      const expectedUpdatedAt = new Date('2026-01-23T00:00:00Z');

      const mockQuotation = {
        id: 'rq-001',
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        filePath: 'quotations/er-001/rq-001/見積書.pdf',
        fileName: '見積書.pdf',
        fileMimeType: 'application/pdf',
        fileSize: 10000,
        createdAt: new Date(),
        updatedAt: expectedUpdatedAt,
        deletedAt: null,
      };

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn().mockResolvedValue(mockQuotation),
            update: vi.fn().mockResolvedValue({ ...mockQuotation, deletedAt: new Date() }),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      // Act
      await service.delete(quotationId, expectedUpdatedAt, ACTOR_ID);

      // Assert
      expect(mockStorageProvider.delete).toHaveBeenCalledWith(
        'quotations/er-001/rq-001/見積書.pdf'
      );
    });

    it('ファイルなしの受領見積書の場合、ファイル削除は行わない', async () => {
      // Arrange
      const quotationId = 'rq-001';
      const expectedUpdatedAt = new Date('2026-01-23T00:00:00Z');

      const mockQuotation = {
        id: 'rq-001',
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        createdAt: new Date(),
        updatedAt: expectedUpdatedAt,
        deletedAt: null,
      };

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn().mockResolvedValue(mockQuotation),
            update: vi.fn().mockResolvedValue({ ...mockQuotation, deletedAt: new Date() }),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      // Act
      await service.delete(quotationId, expectedUpdatedAt, ACTOR_ID);

      // Assert
      expect(mockStorageProvider.delete).not.toHaveBeenCalled();
    });

    it('レコードを物理削除せず deletedAt を設定して論理削除する（Req 14.5）', async () => {
      // Arrange
      const quotationId = 'rq-001';
      const expectedUpdatedAt = new Date('2026-01-23T00:00:00Z');

      const mockQuotation = {
        id: 'rq-001',
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        createdAt: new Date(),
        updatedAt: expectedUpdatedAt,
        deletedAt: null,
      };

      const txUpdate = vi.fn().mockResolvedValue({ ...mockQuotation, deletedAt: new Date() });
      // 物理削除へ替わった場合も TypeError でなく主張で落ちるよう delete を用意する
      const txDelete = vi.fn().mockResolvedValue(mockQuotation);

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn().mockResolvedValue(mockQuotation),
            update: txUpdate,
            delete: txDelete,
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      // Act
      await service.delete(quotationId, expectedUpdatedAt, ACTOR_ID);

      // Assert
      expect(txUpdate).toHaveBeenCalledWith({
        where: { id: quotationId },
        data: expect.objectContaining({ deletedAt: expect.any(Date) }),
      });
      expect(txDelete).not.toHaveBeenCalled();
    });

    it('存在しない受領見積書の場合、エラーを発生させる', async () => {
      // Arrange
      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn().mockResolvedValue(null),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      // Act & Assert
      await expect(service.delete('rq-nonexistent', new Date(), ACTOR_ID)).rejects.toThrow(
        ReceivedQuotationNotFoundError
      );
    });
  });

  describe('getFilePreviewUrl', () => {
    it('署名付きURLを取得する（Requirements: 11.14）', async () => {
      // Arrange
      const quotationId = 'rq-001';
      const mockQuotation = {
        id: 'rq-001',
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        filePath: 'quotations/er-001/rq-001/見積書.pdf',
        fileName: '見積書.pdf',
        fileMimeType: 'application/pdf',
        fileSize: 10000,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
        projectId: 'project-001',
      };

      vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(mockQuotation as never);
      vi.mocked(mockStorageProvider.getSignedUrl).mockResolvedValue(
        'https://example.com/signed-url?token=xxx'
      );

      // Act
      const result = await service.getFilePreviewUrl(quotationId, 'user-001');

      // Assert
      expect(result).toBe('https://example.com/signed-url?token=xxx');
      expect(mockStorageProvider.getSignedUrl).toHaveBeenCalledWith(
        'quotations/er-001/rq-001/見積書.pdf',
        expect.any(Object)
      );
      // 受領見積書の案件の列で、閲覧者の範囲を判定する（タスク103.1。タスク113.1 で案件の列へ移した）
      expect(mockProjectScope.canAccessProject).toHaveBeenCalledWith('user-001', 'project-001');
    });

    /**
     * @requirement estimate-request/REQ-50.1
     */
    it('プレビュー用の署名付きURLは15分（900秒）の期限で発行し、インライン表示のファイル名を添える（タスク113.5）', async () => {
      // Arrange
      vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue({
        id: 'rq-001',
        estimateRequestId: null,
        filePath: 'quotations/project-001/rq-001/見積書.pdf',
        fileName: '見積書.pdf',
        deletedAt: null,
        projectId: 'project-001',
      } as never);
      vi.mocked(mockStorageProvider.getSignedUrl).mockResolvedValue('https://example.com/signed');

      // Act
      await service.getFilePreviewUrl('rq-001', 'user-001');

      // Assert
      expect(mockStorageProvider.getSignedUrl).toHaveBeenCalledWith(
        'quotations/project-001/rq-001/見積書.pdf',
        {
          expiresIn: 900,
          responseContentDisposition: 'inline; filename="見積書.pdf"',
        }
      );
      expect(RECEIVED_QUOTATION_SIGNED_URL_EXPIRES_IN).toBe(900);
    });

    it('閲覧範囲外の案件の受領見積書は、不在と同じエラーにして署名付きURLを発行しない（タスク103.1）', async () => {
      // Arrange
      vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue({
        id: 'rq-001',
        estimateRequestId: 'er-001',
        filePath: 'quotations/er-001/rq-001/見積書.pdf',
        fileName: '見積書.pdf',
        deletedAt: null,
        projectId: 'project-out-of-scope',
      } as never);
      mockProjectScope.canAccessProject.mockResolvedValue(false);

      // Act & Assert
      await expect(service.getFilePreviewUrl('rq-001', 'user-001')).rejects.toThrow(
        ReceivedQuotationNotFoundError
      );
      expect(mockProjectScope.canAccessProject).toHaveBeenCalledWith(
        'user-001',
        'project-out-of-scope'
      );
      expect(mockStorageProvider.getSignedUrl).not.toHaveBeenCalled();
    });

    it('ファイルなしの受領見積書の場合、エラーを発生させる', async () => {
      // Arrange
      const quotationId = 'rq-001';
      const mockQuotation = {
        id: 'rq-001',
        estimateRequestId: 'er-001',
        name: 'テスト受領見積書',
        submittedAt: new Date('2026-01-23'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
        projectId: 'project-001',
      };

      vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(mockQuotation as never);

      // Act & Assert
      await expect(service.getFilePreviewUrl(quotationId, 'user-001')).rejects.toThrow(
        InvalidContentTypeError
      );
    });

    it('存在しない受領見積書の場合、エラーを発生させる', async () => {
      // Arrange
      vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(null);

      // Act & Assert
      await expect(service.getFilePreviewUrl('rq-nonexistent', 'user-001')).rejects.toThrow(
        ReceivedQuotationNotFoundError
      );
    });
  });

  /**
   * 受領見積書の文脈（見積依頼・案件）と案件の列での一覧・範囲・格納先（タスク113.1）
   *
   * design の Requirements 43-50 の章の D1（案件の列を全員に持たせる）・D2（一覧の既定を変えない）・
   * D3（案件の文脈の格納先）と、Service Interface の `QuotationContext` を観測する
   */
  describe('受領見積書の文脈と案件の列（タスク113.1）', () => {
    const projectRow = { id: 'project-ctx', deletedAt: null };

    const createdRow = (overrides: Record<string, unknown> = {}) => ({
      id: 'rq-ctx',
      estimateRequestId: null,
      projectId: 'project-ctx',
      vendorName: '自前の協力業者',
      tradingPartnerId: null,
      name: '見積依頼の無い受領見積書',
      submittedAt: new Date('2026-11-01'),
      filePath: null,
      fileName: null,
      fileMimeType: null,
      fileSize: null,
      netAmount: null,
      createdAt: new Date('2026-11-01T00:00:00Z'),
      updatedAt: new Date('2026-11-01T00:00:00Z'),
      deletedAt: null,
      lineItems: [],
      ...overrides,
    });

    const setupTx = (options: {
      project?: unknown;
      estimateRequest?: unknown;
      created?: Record<string, unknown>;
    }) => {
      const txClient = {
        $executeRaw: vi.fn().mockResolvedValue(1),
        project: { findUnique: vi.fn().mockResolvedValue(options.project ?? null) },
        estimateRequest: {
          findUnique: vi.fn().mockResolvedValue(options.estimateRequest ?? null),
        },
        // 業者名の照合（タスク113.2）。一致する協力業者が無い既定とし、業者名だけを保持する
        tradingPartner: {
          findUnique: vi.fn().mockResolvedValue(null),
          findMany: vi.fn().mockResolvedValue([]),
        },
        receivedQuotation: {
          findMany: vi.fn().mockResolvedValue([]),
          create: vi.fn().mockResolvedValue(options.created ?? createdRow()),
          update: vi.fn().mockResolvedValue(options.created ?? createdRow()),
        },
        receivedQuotationLineItem: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      };
      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) =>
        fn(txClient as unknown as PrismaClient)
      );
      return txClient;
    };

    const baseInput = {
      origin: SCREEN_ORIGIN,
      name: '  見積依頼の無い受領見積書  ',
      submittedAt: new Date('2026-11-01'),
      lineItems: [{ name: '工事A', sortOrder: 0, quantity: 1, unitPrice: 1000, amount: 1000 }],
    };

    /**
     * @requirement estimate-request/REQ-43.7
     * @requirement estimate-request/REQ-14.1
     */
    it('案件の文脈では、見積依頼を持たずに案件に属する受領見積書を作り、見積依頼を引かない', async () => {
      const txClient = setupTx({ project: projectRow });

      const { quotation: result } = await service.create(
        { kind: 'project', projectId: 'project-ctx' },
        { ...baseInput, vendorName: '  自前の協力業者  ' },
        ACTOR_ID
      );

      expect(txClient.project.findUnique).toHaveBeenCalledWith({
        where: { id: 'project-ctx' },
        select: { id: true, deletedAt: true },
      });
      expect(txClient.estimateRequest.findUnique).not.toHaveBeenCalled();
      expect(txClient.receivedQuotation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            estimateRequestId: null,
            projectId: 'project-ctx',
            vendorName: '自前の協力業者',
            tradingPartnerId: null,
            name: '見積依頼の無い受領見積書',
          }),
        })
      );
      expect(result.estimateRequestId).toBeNull();
    });

    /**
     * @requirement estimate-request/REQ-14.1
     */
    it('見積依頼の文脈では、見積依頼の案件と宛先の取引先を写し、入力の業者名を使わない', async () => {
      const txClient = setupTx({
        estimateRequest: {
          id: 'er-ctx',
          deletedAt: null,
          projectId: 'project-of-request',
          tradingPartnerId: 'tp-request',
          tradingPartner: { name: '宛先の協力業者' },
        },
        created: createdRow({ estimateRequestId: 'er-ctx', projectId: 'project-of-request' }),
      });

      const { quotation: result } = await service.create(
        { kind: 'estimateRequest', estimateRequestId: 'er-ctx' },
        { ...baseInput, vendorName: '入力の業者名' },
        ACTOR_ID
      );

      expect(txClient.project.findUnique).not.toHaveBeenCalled();
      expect(txClient.receivedQuotation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            estimateRequestId: 'er-ctx',
            projectId: 'project-of-request',
            vendorName: '宛先の協力業者',
            tradingPartnerId: 'tp-request',
          }),
        })
      );
      expect(result.estimateRequestId).toBe('er-ctx');
    });

    it('案件の文脈で案件が無いか論理削除済みなら、作らずに案件の不在のエラーにする', async () => {
      for (const project of [null, { id: 'project-ctx', deletedAt: new Date() }]) {
        const txClient = setupTx({ project });
        await expect(
          service.create(
            { kind: 'project', projectId: 'project-ctx' },
            { ...baseInput, vendorName: '自前の協力業者' },
            ACTOR_ID
          )
        ).rejects.toThrow(ProjectNotFoundError);
        expect(txClient.receivedQuotation.create).not.toHaveBeenCalled();
      }
      expect(mockAuditLogService.createLog).not.toHaveBeenCalled();
    });

    it('案件の文脈で業者名が空なら、43.8 の文言で拒み作らない', async () => {
      for (const vendorName of [undefined, '   ']) {
        const txClient = setupTx({ project: projectRow });
        const promise = service.create(
          { kind: 'project', projectId: 'project-ctx' },
          { ...baseInput, vendorName },
          ACTOR_ID
        );
        await expect(promise).rejects.toThrow(ValidationError);
        await expect(promise).rejects.toThrow('業者名を入力してください');
        expect(txClient.receivedQuotation.create).not.toHaveBeenCalled();
      }
    });

    it('案件の文脈のファイルは quotations/projects/{案件}/{受領見積書}/{ファイル名} に格納する（D3）', async () => {
      const txClient = setupTx({ project: projectRow });

      await service.create(
        { kind: 'project', projectId: 'project-ctx' },
        {
          ...baseInput,
          vendorName: '自前の協力業者',
          file: {
            buffer: Buffer.from('PDF'),
            originalName: '見積書.pdf',
            mimeType: 'application/pdf',
            size: 3,
          },
        },
        ACTOR_ID
      );

      expect(mockStorageProvider.upload).toHaveBeenCalledWith(
        'quotations/projects/project-ctx/rq-ctx/見積書.pdf',
        expect.any(Buffer),
        { contentType: 'application/pdf' }
      );
      expect(txClient.receivedQuotation.update).toHaveBeenCalledWith({
        where: { id: 'rq-ctx' },
        data: { filePath: 'quotations/projects/project-ctx/rq-ctx/見積書.pdf' },
      });
    });

    // 格納先の書き込みで更新日時が進むため、応答はその後の値を返す（続けて編集すると楽観的排他で競合しないように。タスク114.1）
    it('ファイルを添えた作成は、格納先を書き込んだ後の更新日時を返す', async () => {
      const txClient = setupTx({ project: projectRow });
      const later = new Date('2026-11-01T00:00:01.234Z');
      txClient.receivedQuotation.update.mockResolvedValue(
        createdRow({
          filePath: 'quotations/projects/project-ctx/rq-ctx/見積書.pdf',
          updatedAt: later,
        })
      );

      const { quotation } = await service.create(
        { kind: 'project', projectId: 'project-ctx' },
        {
          ...baseInput,
          vendorName: '自前の協力業者',
          file: {
            buffer: Buffer.from('PDF'),
            originalName: '見積書.pdf',
            mimeType: 'application/pdf',
            size: 3,
          },
        },
        ACTOR_ID
      );

      expect(quotation.updatedAt).toEqual(later);
    });

    it('見積依頼の文脈のファイルは従来の quotations/{見積依頼}/{受領見積書}/{ファイル名} に格納する（D3）', async () => {
      setupTx({
        estimateRequest: {
          id: 'er-ctx',
          deletedAt: null,
          projectId: 'project-of-request',
          tradingPartnerId: 'tp-request',
          tradingPartner: { name: '宛先の協力業者' },
        },
        created: createdRow({ estimateRequestId: 'er-ctx', projectId: 'project-of-request' }),
      });

      await service.create(
        { kind: 'estimateRequest', estimateRequestId: 'er-ctx' },
        {
          ...baseInput,
          file: {
            buffer: Buffer.from('PDF'),
            originalName: '見積書.pdf',
            mimeType: 'application/pdf',
            size: 3,
          },
        },
        ACTOR_ID
      );

      expect(mockStorageProvider.upload).toHaveBeenCalledWith(
        'quotations/er-ctx/rq-ctx/見積書.pdf',
        expect.any(Buffer),
        { contentType: 'application/pdf' }
      );
    });

    describe('update', () => {
      const expectedUpdatedAt = new Date('2026-11-01T00:00:00Z');
      const replacement = {
        buffer: Buffer.from('New PDF'),
        originalName: '差し替え.pdf',
        mimeType: 'application/pdf',
        size: 7,
      };

      const setupUpdateTx = (existing: Record<string, unknown>) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn().mockResolvedValue(existing),
            update: vi.fn().mockResolvedValue({ ...existing, lineItems: [] }),
          },
          receivedQuotationLineItem: {
            deleteMany: vi.fn(),
            createMany: vi.fn(),
          },
        };
        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) =>
          fn(txClient as unknown as PrismaClient)
        );
        return txClient;
      };

      /**
       * @requirement estimate-request/REQ-43.10
       */
      it('案件の文脈の受領見積書のファイルの差し替えは案件の格納先へ送り、文脈の列を書き換えない（43.10）', async () => {
        const txClient = setupUpdateTx(createdRow({ updatedAt: expectedUpdatedAt }));

        await service.update(
          'rq-ctx',
          { name: '改名', file: replacement },
          expectedUpdatedAt,
          ACTOR_ID
        );

        expect(mockStorageProvider.upload).toHaveBeenCalledWith(
          'quotations/projects/project-ctx/rq-ctx/差し替え.pdf',
          expect.any(Buffer),
          { contentType: 'application/pdf' }
        );
        const data = txClient.receivedQuotation.update.mock.calls[0]![0].data as Record<
          string,
          unknown
        >;
        expect(data).not.toHaveProperty('estimateRequestId');
        expect(data).not.toHaveProperty('projectId');
      });

      /**
       * @requirement estimate-request/REQ-43.14
       */
      it('案件の無い受領見積書の更新は不在のエラーにし、ファイルを送らず書き換えない', async () => {
        const txClient = setupUpdateTx(
          createdRow({ projectId: null, estimateRequestId: null, updatedAt: expectedUpdatedAt })
        );

        await expect(
          service.update('rq-ctx', { file: replacement }, expectedUpdatedAt, ACTOR_ID)
        ).rejects.toThrow(ReceivedQuotationNotFoundError);
        expect(mockStorageProvider.upload).not.toHaveBeenCalled();
        expect(txClient.receivedQuotation.update).not.toHaveBeenCalled();
        expect(mockAuditLogService.createLog).not.toHaveBeenCalled();
      });
    });

    describe('getFilePreviewUrl', () => {
      /**
       * @requirement estimate-request/REQ-43.12
       */
      it('見積依頼の無い受領見積書は、受領見積書の案件の列で範囲を判定して発行する', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          createdRow({
            filePath: 'quotations/projects/project-ctx/rq-ctx/見積書.pdf',
            fileName: '見積書.pdf',
          }) as never
        );

        await service.getFilePreviewUrl('rq-ctx', 'user-001');

        expect(mockPrisma.receivedQuotation.findUnique).toHaveBeenCalledWith({
          where: { id: 'rq-ctx' },
          include: { estimateRequest: { select: { deletedAt: true } } },
        });
        expect(mockProjectScope.canAccessProject).toHaveBeenCalledWith('user-001', 'project-ctx');
        expect(mockStorageProvider.getSignedUrl).toHaveBeenCalledWith(
          'quotations/projects/project-ctx/rq-ctx/見積書.pdf',
          expect.any(Object)
        );
      });

      /**
       * @requirement estimate-request/REQ-43.14
       */
      it('案件の無い受領見積書は不在のエラーにし、範囲を判定せず署名付きURLを発行しない', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          createdRow({
            projectId: null,
            filePath: 'cards/rq-ctx/見積書.pdf',
            fileName: '見積書.pdf',
          }) as never
        );

        await expect(service.getFilePreviewUrl('rq-ctx', 'user-001')).rejects.toThrow(
          ReceivedQuotationNotFoundError
        );
        expect(mockProjectScope.canAccessProject).not.toHaveBeenCalled();
        expect(mockStorageProvider.getSignedUrl).not.toHaveBeenCalled();
      });
    });

    describe('findByProjectId', () => {
      const listedRow = (overrides: Record<string, unknown> = {}) => ({
        ...createdRow(),
        lineItems: [],
        ...overrides,
      });

      it('既定（requested）は案件の列で絞り、見積依頼に紐づく（論理削除されていない見積依頼の）ものだけを返す（D2）', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findMany).mockResolvedValue([
          listedRow({ id: 'rq-req', estimateRequestId: 'er-1', vendorName: '宛先の協力業者' }),
        ] as never);

        const result = await service.findByProjectId('project-ctx', { include: 'requested' });

        expect(mockPrisma.receivedQuotation.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              projectId: 'project-ctx',
              deletedAt: null,
              estimateRequestId: { not: null },
              estimateRequest: { is: { deletedAt: null } },
            },
            orderBy: { createdAt: 'desc' },
          })
        );
        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({
          id: 'rq-req',
          vendorName: '宛先の協力業者',
          tradingPartnerName: '宛先の協力業者',
        });
      });

      /**
       * @requirement estimate-request/REQ-43.1
       */
      it('include: all は、見積依頼に紐づかないものも含めて案件の論理削除されていない受領見積書を返す', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findMany).mockResolvedValue([
          listedRow({ id: 'rq-own', estimateRequestId: null, vendorName: '自前の協力業者' }),
          listedRow({ id: 'rq-req', estimateRequestId: 'er-1', vendorName: '宛先の協力業者' }),
        ] as never);

        const result = await service.findByProjectId('project-ctx', { include: 'all' });

        expect(mockPrisma.receivedQuotation.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              projectId: 'project-ctx',
              deletedAt: null,
              OR: [{ estimateRequestId: null }, { estimateRequest: { is: { deletedAt: null } } }],
            },
          })
        );
        expect(
          result.map((q) => [q.id, q.estimateRequestId, q.vendorName, q.tradingPartnerName])
        ).toEqual([
          ['rq-own', null, '自前の協力業者', '自前の協力業者'],
          ['rq-req', 'er-1', '宛先の協力業者', '宛先の協力業者'],
        ]);
      });

      it('一覧の各行に見積依頼の名前を添え、見積依頼の無いものは null にする（D2 の追記、タスク118.1）', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findMany).mockResolvedValue([
          listedRow({ id: 'rq-own', estimateRequestId: null, estimateRequest: null }),
          listedRow({
            id: 'rq-req',
            estimateRequestId: 'er-1',
            estimateRequest: { name: '内装の見積依頼' },
          }),
        ] as never);

        const all = await service.findByProjectId('project-ctx', { include: 'all' });

        expect(mockPrisma.receivedQuotation.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            include: expect.objectContaining({
              estimateRequest: { select: { name: true } },
            }),
          })
        );
        expect(all.map((q) => [q.id, q.estimateRequestName])).toEqual([
          ['rq-own', null],
          ['rq-req', '内装の見積依頼'],
        ]);
        // 応答に関連の生の値を残さない
        expect(all[1]).not.toHaveProperty('estimateRequest');

        // 既定（requested）の応答にも同じ欄が入る
        vi.mocked(mockPrisma.receivedQuotation.findMany).mockResolvedValue([
          listedRow({
            id: 'rq-req',
            estimateRequestId: 'er-1',
            estimateRequest: { name: '内装の見積依頼' },
          }),
        ] as never);
        const requested = await service.findByProjectId('project-ctx', { include: 'requested' });
        expect(requested[0]?.estimateRequestName).toBe('内装の見積依頼');
      });
    });
  });

  /**
   * 業者名の写しと取引先の照合（タスク113.2）
   *
   * design の Requirements 43-50 の章の D4 を観測する。見積依頼の文脈は宛先の取引先を写し、案件の文脈は
   * 選んだ取引先（論理削除されていない協力業者）か、業者名と名前が完全に一致する協力業者がちょうど 1 件の
   * ときに紐づける。照合の条件（論理削除・種別）は照会の where で主張し、実際の DB での絞り込みは統合で確かめる
   */
  describe('業者名と取引先の照合（タスク113.2）', () => {
    const projectRow = { id: 'project-vn', deletedAt: null };
    const SUBCONTRACTOR_ONLY = {
      name: '協力の山田工務店',
      deletedAt: null,
      types: [{ type: 'SUBCONTRACTOR' }],
    };

    const quotationRow = (overrides: Record<string, unknown> = {}) => ({
      id: 'rq-vn',
      estimateRequestId: null,
      projectId: 'project-vn',
      vendorName: '協力の山田工務店',
      tradingPartnerId: null,
      name: '受領見積書',
      submittedAt: new Date('2026-11-01'),
      filePath: null,
      fileName: null,
      fileMimeType: null,
      fileSize: null,
      netAmount: null,
      createdAt: new Date('2026-11-01T00:00:00Z'),
      updatedAt: new Date('2026-11-01T00:00:00Z'),
      deletedAt: null,
      lineItems: [],
      ...overrides,
    });

    const setupTx = (options: {
      project?: unknown;
      estimateRequest?: unknown;
      partnerById?: unknown;
      partnersByName?: unknown[];
      existing?: Record<string, unknown>;
    }) => {
      const txClient = {
        $executeRaw: vi.fn().mockResolvedValue(1),
        project: { findUnique: vi.fn().mockResolvedValue(options.project ?? projectRow) },
        estimateRequest: {
          findUnique: vi.fn().mockResolvedValue(options.estimateRequest ?? null),
        },
        tradingPartner: {
          findUnique: vi.fn().mockResolvedValue(options.partnerById ?? null),
          findMany: vi.fn().mockResolvedValue(options.partnersByName ?? []),
        },
        receivedQuotation: {
          findMany: vi.fn().mockResolvedValue([]),
          create: vi.fn().mockResolvedValue(quotationRow()),
          findUnique: vi.fn().mockResolvedValue(options.existing ?? null),
          update: vi
            .fn()
            .mockResolvedValue({ ...(options.existing ?? quotationRow()), lineItems: [] }),
        },
        receivedQuotationLineItem: {
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
          deleteMany: vi.fn(),
        },
      };
      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) =>
        fn(txClient as unknown as PrismaClient)
      );
      return txClient;
    };

    const baseInput = {
      origin: SCREEN_ORIGIN,
      name: '受領見積書',
      submittedAt: new Date('2026-11-01'),
      lineItems: [{ name: '工事A', sortOrder: 0, quantity: 1, unitPrice: 1000, amount: 1000 }],
    };
    const projectContext = { kind: 'project', projectId: 'project-vn' } as const;

    const createdData = (txClient: ReturnType<typeof setupTx>) =>
      txClient.receivedQuotation.create.mock.calls[0]![0].data as Record<string, unknown>;

    /** 名前の照合の照会（論理削除されていない協力業者で名前が完全に一致するもの） */
    const nameMatchQuery = (name: string) => ({
      where: { name, deletedAt: null, types: { some: { type: 'SUBCONTRACTOR' } } },
      select: { id: true },
      take: 2,
    });

    describe('見積依頼の文脈', () => {
      /**
       * @requirement estimate-request/REQ-44.2
       * @requirement estimate-request/REQ-44.3
       */
      it('宛先の取引先の名前と ID を写し、入力の業者名と取引先の ID を使わず、照合もしない', async () => {
        const txClient = setupTx({
          estimateRequest: {
            id: 'er-vn',
            deletedAt: null,
            projectId: 'project-of-request',
            tradingPartnerId: 'tp-destination',
            tradingPartner: { name: '宛先の協力業者' },
          },
        });

        await service.create(
          { kind: 'estimateRequest', estimateRequestId: 'er-vn' },
          { ...baseInput, vendorName: '別の業者名', tradingPartnerId: 'tp-other' },
          ACTOR_ID
        );

        expect(createdData(txClient)).toEqual(
          expect.objectContaining({
            vendorName: '宛先の協力業者',
            tradingPartnerId: 'tp-destination',
          })
        );
        expect(txClient.tradingPartner.findUnique).not.toHaveBeenCalled();
        expect(txClient.tradingPartner.findMany).not.toHaveBeenCalled();
      });
    });

    describe('案件の文脈で取引先を選んだとき', () => {
      /**
       * @requirement estimate-request/REQ-44.5
       */
      it('選んだ協力業者の取引先に紐づけ、業者名に取引先の名前を入れる（入力の業者名より優先）', async () => {
        const txClient = setupTx({ partnerById: { id: 'tp-picked', ...SUBCONTRACTOR_ONLY } });

        await service.create(
          projectContext,
          { ...baseInput, vendorName: '山田', tradingPartnerId: 'tp-picked' },
          ACTOR_ID
        );

        expect(txClient.tradingPartner.findUnique).toHaveBeenCalledWith({
          where: { id: 'tp-picked' },
          select: { id: true, name: true, deletedAt: true, types: { select: { type: true } } },
        });
        expect(createdData(txClient)).toEqual(
          expect.objectContaining({ vendorName: '協力の山田工務店', tradingPartnerId: 'tp-picked' })
        );
        expect(txClient.tradingPartner.findMany).not.toHaveBeenCalled();
      });

      it('顧客と協力業者の両方の種別を持つ取引先も選べる', async () => {
        const txClient = setupTx({
          partnerById: {
            id: 'tp-both',
            name: '両方の取引先',
            deletedAt: null,
            types: [{ type: 'CUSTOMER' }, { type: 'SUBCONTRACTOR' }],
          },
        });

        await service.create(
          projectContext,
          { ...baseInput, vendorName: '両方の取引先', tradingPartnerId: 'tp-both' },
          ACTOR_ID
        );

        expect(createdData(txClient)).toEqual(
          expect.objectContaining({ vendorName: '両方の取引先', tradingPartnerId: 'tp-both' })
        );
      });

      it.each([
        ['存在しない', null],
        [
          '論理削除済みの',
          { id: 'tp-x', ...SUBCONTRACTOR_ONLY, deletedAt: new Date('2026-10-01') },
        ],
        [
          '顧客だけの',
          { id: 'tp-x', name: '顧客の会社', deletedAt: null, types: [{ type: 'CUSTOMER' }] },
        ],
      ])(
        '%s取引先の ID は検証の誤りで拒み、名前の照合へ切り替えず保存しない',
        async (_label, partner) => {
          const txClient = setupTx({
            partnerById: partner,
            partnersByName: [{ id: 'tp-same-name' }],
          });

          const promise = service.create(
            projectContext,
            { ...baseInput, vendorName: '協力の山田工務店', tradingPartnerId: 'tp-x' },
            ACTOR_ID
          );

          await expect(promise).rejects.toThrow(ValidationError);
          await expect(promise).rejects.toThrow(
            '選んだ取引先が見つからないか、協力業者として登録されていません'
          );
          expect(txClient.tradingPartner.findMany).not.toHaveBeenCalled();
          expect(txClient.receivedQuotation.create).not.toHaveBeenCalled();
          expect(mockAuditLogService.createLog).not.toHaveBeenCalled();
        }
      );
    });

    describe('案件の文脈で取引先を選ばずに業者名だけを入れたとき', () => {
      /**
       * @requirement estimate-request/REQ-44.6
       */
      it('前後の空白を除いた名前が一致する協力業者がちょうど 1 件なら、その取引先に紐づける', async () => {
        const txClient = setupTx({ partnersByName: [{ id: 'tp-only' }] });

        await service.create(
          projectContext,
          { ...baseInput, vendorName: '  協力の山田工務店  ' },
          ACTOR_ID
        );

        expect(txClient.tradingPartner.findMany).toHaveBeenCalledWith(
          nameMatchQuery('協力の山田工務店')
        );
        expect(createdData(txClient)).toEqual(
          expect.objectContaining({ vendorName: '協力の山田工務店', tradingPartnerId: 'tp-only' })
        );
      });

      it('取引先の ID が null のときも名前で照合する', async () => {
        const txClient = setupTx({ partnersByName: [{ id: 'tp-only' }] });

        await service.create(
          projectContext,
          { ...baseInput, vendorName: '協力の山田工務店', tradingPartnerId: null },
          ACTOR_ID
        );

        expect(txClient.tradingPartner.findUnique).not.toHaveBeenCalled();
        expect(createdData(txClient)).toEqual(
          expect.objectContaining({ tradingPartnerId: 'tp-only' })
        );
      });

      /**
       * @requirement estimate-request/REQ-44.7
       */
      it.each([
        ['一致する協力業者が無い', []],
        ['一致する協力業者が複数ある', [{ id: 'tp-a' }, { id: 'tp-b' }]],
      ])('%sときは紐づけずに業者名だけを保持する', async (_label, partners) => {
        const txClient = setupTx({ partnersByName: partners });

        await service.create(
          projectContext,
          { ...baseInput, vendorName: '協力の山田工務店' },
          ACTOR_ID
        );

        expect(createdData(txClient)).toEqual(
          expect.objectContaining({ vendorName: '協力の山田工務店', tradingPartnerId: null })
        );
      });

      it('照合は論理削除されていない協力業者だけを対象にする（論理削除済み・顧客だけの取引先は数えない）', async () => {
        const txClient = setupTx({ partnersByName: [] });

        await service.create(projectContext, { ...baseInput, vendorName: '顧客の会社' }, ACTOR_ID);

        const query = txClient.tradingPartner.findMany.mock.calls[0]![0] as {
          where: Record<string, unknown>;
        };
        expect(query.where.deletedAt).toBeNull();
        expect(query.where.types).toEqual({ some: { type: 'SUBCONTRACTOR' } });
        expect(query.where.name).toBe('顧客の会社');
      });
    });

    describe('更新', () => {
      const expectedUpdatedAt = new Date('2026-11-01T00:00:00Z');

      const updatedData = (txClient: ReturnType<typeof setupTx>) =>
        txClient.receivedQuotation.update.mock.calls[0]![0].data as Record<string, unknown>;

      /**
       * @requirement estimate-request/REQ-44.3
       */
      it('見積依頼に紐づく受領見積書は、入力の業者名と取引先の ID を無視して写しを保つ', async () => {
        const txClient = setupTx({
          existing: quotationRow({
            estimateRequestId: 'er-vn',
            vendorName: '宛先の協力業者',
            tradingPartnerId: 'tp-destination',
            updatedAt: expectedUpdatedAt,
          }),
        });

        await service.update(
          'rq-vn',
          { name: '改名', vendorName: '書き換え', tradingPartnerId: 'tp-other' },
          expectedUpdatedAt,
          ACTOR_ID
        );

        const data = updatedData(txClient);
        expect(data).not.toHaveProperty('vendorName');
        expect(data).not.toHaveProperty('tradingPartnerId');
        expect(txClient.tradingPartner.findUnique).not.toHaveBeenCalled();
        expect(txClient.tradingPartner.findMany).not.toHaveBeenCalled();
      });

      /**
       * @requirement estimate-request/REQ-44.5
       */
      it('案件の文脈で別の取引先を選んだら、その取引先に紐づけて名前を入れる', async () => {
        const txClient = setupTx({
          existing: quotationRow({ updatedAt: expectedUpdatedAt }),
          partnerById: { id: 'tp-new', ...SUBCONTRACTOR_ONLY, name: '新しい協力業者' },
        });

        await service.update(
          'rq-vn',
          { vendorName: '新しい', tradingPartnerId: 'tp-new' },
          expectedUpdatedAt,
          ACTOR_ID
        );

        expect(updatedData(txClient)).toEqual(
          expect.objectContaining({ vendorName: '新しい協力業者', tradingPartnerId: 'tp-new' })
        );
      });

      /**
       * @requirement estimate-request/REQ-44.6
       * @requirement estimate-request/REQ-44.7
       */
      it('案件の文脈で業者名を打ち直したら名前で照合し直す（1 件なら紐づけ、無ければ紐づけを外す）', async () => {
        const matched = setupTx({
          existing: quotationRow({ updatedAt: expectedUpdatedAt, tradingPartnerId: 'tp-old' }),
          partnersByName: [{ id: 'tp-match' }],
        });
        await service.update(
          'rq-vn',
          { vendorName: ' 別の協力業者 ' },
          expectedUpdatedAt,
          ACTOR_ID
        );
        expect(matched.tradingPartner.findMany).toHaveBeenCalledWith(
          nameMatchQuery('別の協力業者')
        );
        expect(updatedData(matched)).toEqual(
          expect.objectContaining({ vendorName: '別の協力業者', tradingPartnerId: 'tp-match' })
        );

        const unmatched = setupTx({
          existing: quotationRow({ updatedAt: expectedUpdatedAt, tradingPartnerId: 'tp-old' }),
          partnersByName: [],
        });
        await service.update('rq-vn', { vendorName: '未登録の業者' }, expectedUpdatedAt, ACTOR_ID);
        expect(updatedData(unmatched)).toEqual(
          expect.objectContaining({ vendorName: '未登録の業者', tradingPartnerId: null })
        );
      });

      /**
       * @requirement estimate-request/REQ-44.8
       */
      it('同じ取引先と同じ業者名を送り直しても、取引先の今の名前で業者名を書き換えない', async () => {
        const txClient = setupTx({
          existing: quotationRow({
            updatedAt: expectedUpdatedAt,
            vendorName: '改名前の名前',
            tradingPartnerId: 'tp-renamed',
          }),
          partnerById: { id: 'tp-renamed', ...SUBCONTRACTOR_ONLY, name: '改名後の名前' },
        });

        await service.update(
          'rq-vn',
          { vendorName: '改名前の名前', tradingPartnerId: 'tp-renamed' },
          expectedUpdatedAt,
          ACTOR_ID
        );

        const data = updatedData(txClient);
        expect(data).not.toHaveProperty('vendorName');
        expect(data).not.toHaveProperty('tradingPartnerId');
      });

      it('案件の文脈で業者名を空にしたら 43.8 の文言で拒み書き換えない', async () => {
        const txClient = setupTx({ existing: quotationRow({ updatedAt: expectedUpdatedAt }) });

        const promise = service.update('rq-vn', { vendorName: '  ' }, expectedUpdatedAt, ACTOR_ID);

        await expect(promise).rejects.toThrow('業者名を入力してください');
        expect(txClient.receivedQuotation.update).not.toHaveBeenCalled();
      });

      it('業者名も取引先の ID も送らない更新は、業者名と紐づけに触れない', async () => {
        const txClient = setupTx({ existing: quotationRow({ updatedAt: expectedUpdatedAt }) });

        await service.update('rq-vn', { name: '改名だけ' }, expectedUpdatedAt, ACTOR_ID);

        const data = updatedData(txClient);
        expect(data).not.toHaveProperty('vendorName');
        expect(data).not.toHaveProperty('tradingPartnerId');
        expect(txClient.tradingPartner.findMany).not.toHaveBeenCalled();
      });
    });
  });

  /**
   * Task 21.1: ReceivedQuotationServiceの明細行管理追加テスト
   *
   * Requirements:
   * - 11.9: 構造化データ入力エリア
   * - 11.10: 明細行データのバリデーション
   * - 11.11: 受領見積書取得時に明細行データを含めて返却
   * - 11.12: 金額の自動計算
   * - 11.13: 合計金額算出
   * - 11.22: ファイルまたは明細行データのいずれかが必須
   * - 11.24: ファイルも明細行もない場合のエラー
   * - 14.1: 受領見積書を見積依頼に紐づけて保存
   * - 14.2: 明細行データをDBに永続化
   * - 14.3: ファイルをストレージに保存
   * - 14.4: 作成日時と更新日時を記録
   * - 14.5: 論理削除
   * - 14.6: 楽観的排他制御
   */
  describe('明細行管理（Task 21.1）', () => {
    describe('create - 明細行対応', () => {
      it('明細行データを含む受領見積書を作成する（Requirements: 11.9, 14.2）', async () => {
        // Arrange
        const lineItems = [
          {
            name: '工事A',
            sortOrder: 0,
            specification: '規格A',
            unit: '式',
            quantity: 1,
            unitPrice: 50000,
            amount: 50000,
            remarks: '備考A',
          },
          {
            name: '工事B',
            sortOrder: 1,
            specification: null,
            unit: '個',
            quantity: 10,
            unitPrice: 1000,
            amount: 10000,
            remarks: null,
          },
        ];

        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: 'テスト受領見積書（明細行付き）',
          submittedAt: new Date('2026-01-23'),
          lineItems,
        };

        const mockEstimateRequest = {
          id: 'er-001',
          deletedAt: null,
          projectId: 'project-001',
          tradingPartnerId: 'tp-001',
          tradingPartner: { name: '協力業者A' },
        };
        const mockCreatedQuotation = {
          id: 'rq-010',
          estimateRequestId: 'er-001',
          name: 'テスト受領見積書（明細行付き）',
          submittedAt: new Date('2026-01-23'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          createdAt: new Date('2026-01-23T00:00:00Z'),
          updatedAt: new Date('2026-01-23T00:00:00Z'),
          deletedAt: null,
          lineItems: [
            { id: 'li-001', receivedQuotationId: 'rq-010', ...lineItems[0] },
            { id: 'li-002', receivedQuotationId: 'rq-010', ...lineItems[1] },
          ],
        };

        const mockCreateMany = vi.fn().mockResolvedValue({ count: 2 });

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            estimateRequest: {
              findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
            },
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              create: vi.fn().mockResolvedValue(mockCreatedQuotation),
            },
            receivedQuotationLineItem: {
              createMany: mockCreateMany,
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // Act
        const { quotation: result } = await service.create(
          requestContextOf(input),
          input,
          ACTOR_ID
        );

        // Assert
        expect(result.id).toBe('rq-010');
        expect(result.lineItems).toHaveLength(2);
        expect(result.lineItems[0]!.name).toBe('工事A');
        expect(result.lineItems[1]!.name).toBe('工事B');
        expect(result.totalAmount).toBe(60000);
      });

      it('ファイルと明細行の両方を含む受領見積書を作成する', async () => {
        // Arrange
        const lineItems = [
          { name: '項目1', sortOrder: 0, quantity: 5, unitPrice: 2000, amount: 10000 },
        ];

        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: 'テスト受領見積書（ファイル+明細行）',
          submittedAt: new Date('2026-01-23'),
          file: {
            buffer: Buffer.from('PDF content'),
            originalName: '見積書.pdf',
            mimeType: 'application/pdf',
            size: 5000,
          },
          lineItems,
        };

        const mockEstimateRequest = {
          id: 'er-001',
          deletedAt: null,
          projectId: 'project-001',
          tradingPartnerId: 'tp-001',
          tradingPartner: { name: '協力業者A' },
        };
        const mockCreatedQuotation = {
          id: 'rq-011',
          estimateRequestId: 'er-001',
          name: 'テスト受領見積書（ファイル+明細行）',
          submittedAt: new Date('2026-01-23'),
          filePath: 'quotations/er-001/rq-011/見積書.pdf',
          fileName: '見積書.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 5000,
          createdAt: new Date('2026-01-23T00:00:00Z'),
          updatedAt: new Date('2026-01-23T00:00:00Z'),
          deletedAt: null,
          lineItems: [{ id: 'li-001', receivedQuotationId: 'rq-011', ...lineItems[0] }],
        };

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            estimateRequest: {
              findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
            },
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              create: vi.fn().mockResolvedValue(mockCreatedQuotation),
              update: vi.fn().mockResolvedValue(mockCreatedQuotation),
            },
            receivedQuotationLineItem: {
              createMany: vi.fn().mockResolvedValue({ count: 1 }),
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // Act
        const { quotation: result } = await service.create(
          requestContextOf(input),
          input,
          ACTOR_ID
        );

        // Assert
        expect(result.fileName).toBe('見積書.pdf');
        expect(result.lineItems).toHaveLength(1);
        expect(result.totalAmount).toBe(10000);
        expect(mockStorageProvider.upload).toHaveBeenCalled();
      });

      it('ファイルも明細行もない場合にエラーを発生させる（Requirements: 11.22, 11.24）', async () => {
        // Arrange
        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: 'テスト受領見積書',
          submittedAt: new Date('2026-01-23'),
          // ファイルも明細行もなし
        };

        // Act & Assert
        await expect(service.create(requestContextOf(input), input, ACTOR_ID)).rejects.toThrow(
          'ファイルのアップロードまたは明細行データの入力が必要です'
        );
      });

      it('サーバーサイド金額検証: 金額が null で数量と単価があれば、数量×単価を小数第1位で四捨五入して求める（D5。タスク113.3 で書き換え）（Requirements: 11.12）', async () => {
        // Arrange: 金額が無い（null）。数量×単価 = 10 × 1000.04 = 10000.4 → 10000
        const lineItems = [
          { name: '工事A', sortOrder: 0, quantity: 10, unitPrice: 1000.04, amount: null },
        ];

        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: 'テスト受領見積書',
          submittedAt: new Date('2026-01-23'),
          lineItems,
        };

        const mockEstimateRequest = {
          id: 'er-001',
          deletedAt: null,
          projectId: 'project-001',
          tradingPartnerId: 'tp-001',
          tradingPartner: { name: '協力業者A' },
        };
        const correctedLineItems = [
          {
            id: 'li-001',
            receivedQuotationId: 'rq-012',
            name: '工事A',
            sortOrder: 0,
            specification: null,
            unit: null,
            quantity: 10,
            unitPrice: 1000,
            amount: 10000,
            remarks: null,
          },
        ];
        const mockCreatedQuotation = {
          id: 'rq-012',
          estimateRequestId: 'er-001',
          name: 'テスト受領見積書',
          submittedAt: new Date('2026-01-23'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          createdAt: new Date('2026-01-23T00:00:00Z'),
          updatedAt: new Date('2026-01-23T00:00:00Z'),
          deletedAt: null,
          lineItems: correctedLineItems,
        };

        const createMany = vi.fn().mockResolvedValue({ count: 1 });
        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            estimateRequest: {
              findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
            },
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              create: vi.fn().mockResolvedValue(mockCreatedQuotation),
            },
            receivedQuotationLineItem: {
              createMany,
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // Act
        const { quotation: result } = await service.create(
          requestContextOf(input),
          input,
          ACTOR_ID
        );

        // Assert: サーバーサイドで求めた金額を保存して返す
        expect(createMany.mock.calls[0]![0].data[0].amount).toBe(10000);
        expect(result.lineItems[0]!.amount).toBe(10000);
        expect(result.totalAmount).toBe(10000);
      });
    });

    describe('findById - 明細行対応', () => {
      it('受領見積書取得時に明細行データと合計金額を含めて返却する（Requirements: 11.11, 11.13）', async () => {
        // Arrange
        const mockQuotation = {
          id: 'rq-001',
          estimateRequestId: 'er-001',
          name: 'テスト受領見積書',
          submittedAt: new Date('2026-01-23'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          createdAt: new Date('2026-01-23T00:00:00Z'),
          updatedAt: new Date('2026-01-23T00:00:00Z'),
          deletedAt: null,
          lineItems: [
            {
              id: 'li-001',
              receivedQuotationId: 'rq-001',
              sortOrder: 0,
              name: '工事A',
              specification: null,
              unit: '式',
              quantity: 1,
              unitPrice: 50000,
              amount: 50000,
              remarks: null,
            },
            {
              id: 'li-002',
              receivedQuotationId: 'rq-001',
              sortOrder: 1,
              name: '工事B',
              specification: null,
              unit: '個',
              quantity: 10,
              unitPrice: 1000,
              amount: 10000,
              remarks: null,
            },
          ],
        };

        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          mockQuotation as never
        );

        // Act
        const result = await service.findById('rq-001');

        // Assert
        expect(result).not.toBeNull();
        expect(result!.lineItems).toHaveLength(2);
        expect(result!.totalAmount).toBe(60000);
      });

      it('明細行がない受領見積書の場合、空配列とnullの合計金額を返す', async () => {
        // Arrange
        const mockQuotation = {
          id: 'rq-001',
          estimateRequestId: 'er-001',
          name: 'テスト受領見積書',
          submittedAt: new Date('2026-01-23'),
          filePath: 'quotations/er-001/rq-001/見積書.pdf',
          fileName: '見積書.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 10000,
          createdAt: new Date('2026-01-23T00:00:00Z'),
          updatedAt: new Date('2026-01-23T00:00:00Z'),
          deletedAt: null,
          lineItems: [],
        };

        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          mockQuotation as never
        );

        // Act
        const result = await service.findById('rq-001');

        // Assert
        expect(result!.lineItems).toHaveLength(0);
        expect(result!.totalAmount).toBeNull();
      });
    });

    describe('findByEstimateRequestId - 明細行対応', () => {
      it('受領見積書一覧に明細行データと合計金額を含めて返却する', async () => {
        // Arrange
        const mockQuotations = [
          {
            id: 'rq-001',
            estimateRequestId: 'er-001',
            name: '受領見積書1',
            submittedAt: new Date('2026-01-23'),
            filePath: null,
            fileName: null,
            fileMimeType: null,
            fileSize: null,
            createdAt: new Date('2026-01-23T00:00:00Z'),
            updatedAt: new Date('2026-01-23T00:00:00Z'),
            deletedAt: null,
            lineItems: [
              {
                id: 'li-001',
                receivedQuotationId: 'rq-001',
                sortOrder: 0,
                name: '工事A',
                specification: null,
                unit: null,
                quantity: 1,
                unitPrice: 100000,
                amount: 100000,
                remarks: null,
              },
            ],
          },
        ];

        vi.mocked(mockPrisma.receivedQuotation.findMany).mockResolvedValue(mockQuotations as never);

        // Act
        const result = await service.findByEstimateRequestId('er-001');

        // Assert
        expect(result[0]!.lineItems).toHaveLength(1);
        expect(result[0]!.totalAmount).toBe(100000);
      });
    });

    describe('update - 明細行全量置換', () => {
      it('明細行の全量置換（DELETE + INSERT）をinteractive transaction内で実行する（Requirements: 14.2）', async () => {
        // Arrange
        const quotationId = 'rq-001';
        const expectedUpdatedAt = new Date('2026-01-23T00:00:00Z');
        const newLineItems = [
          { name: '新工事A', sortOrder: 0, quantity: 2, unitPrice: 30000, amount: 60000 },
          { name: '新工事B', sortOrder: 1, quantity: 5, unitPrice: 5000, amount: 25000 },
        ];

        const mockQuotation = {
          id: 'rq-001',
          estimateRequestId: 'er-001',
          name: '受領見積書',
          submittedAt: new Date('2026-01-23'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          createdAt: new Date('2026-01-22T00:00:00Z'),
          updatedAt: expectedUpdatedAt,
          deletedAt: null,
        };

        const mockUpdatedQuotation = {
          ...mockQuotation,
          updatedAt: new Date('2026-01-23T01:00:00Z'),
          lineItems: [
            { id: 'li-new-001', receivedQuotationId: 'rq-001', ...newLineItems[0] },
            { id: 'li-new-002', receivedQuotationId: 'rq-001', ...newLineItems[1] },
          ],
        };

        const mockDeleteMany = vi.fn().mockResolvedValue({ count: 1 });
        const mockCreateMany = vi.fn().mockResolvedValue({ count: 2 });

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              findUnique: vi.fn().mockResolvedValue(mockQuotation),
              update: vi.fn().mockResolvedValue(mockUpdatedQuotation),
            },
            receivedQuotationLineItem: {
              deleteMany: mockDeleteMany,
              createMany: mockCreateMany,
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // Act
        const { quotation: result } = await service.update(
          quotationId,
          { lineItems: newLineItems },
          expectedUpdatedAt,
          ACTOR_ID
        );

        // Assert
        expect(mockDeleteMany).toHaveBeenCalledWith({
          where: { receivedQuotationId: quotationId },
        });
        expect(mockCreateMany).toHaveBeenCalled();
        expect(result.lineItems).toHaveLength(2);
        expect(result.totalAmount).toBe(85000);
      });
    });

    describe('ファイル削除時のリカバリスコープ', () => {
      it('ファイル削除失敗時にログ記録を行い、処理を続行する', async () => {
        // Arrange
        const quotationId = 'rq-001';
        const expectedUpdatedAt = new Date('2026-01-23T00:00:00Z');

        const mockQuotation = {
          id: 'rq-001',
          estimateRequestId: 'er-001',
          name: 'テスト受領見積書',
          submittedAt: new Date('2026-01-23'),
          filePath: 'quotations/er-001/rq-001/見積書.pdf',
          fileName: '見積書.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 10000,
          createdAt: new Date(),
          updatedAt: expectedUpdatedAt,
          deletedAt: null,
        };

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              findUnique: vi.fn().mockResolvedValue(mockQuotation),
              update: vi.fn().mockResolvedValue({ ...mockQuotation, deletedAt: new Date() }),
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // ファイル削除を失敗させる
        vi.mocked(mockStorageProvider.delete).mockRejectedValue(new Error('Storage delete failed'));

        // Act - エラーがスローされないことを確認
        await expect(
          service.delete(quotationId, expectedUpdatedAt, ACTOR_ID)
        ).resolves.toBeUndefined();

        // Assert: ファイル削除が試みられたが、エラーは伝播されない
        expect(mockStorageProvider.delete).toHaveBeenCalledWith(
          'quotations/er-001/rq-001/見積書.pdf'
        );
      });
    });
  });

  /**
   * Task 27.1: ReceivedQuotationServiceの明細行管理テスト追加
   *
   * Requirements:
   * - 11.9: 構造化データ入力エリア
   * - 11.10: 金額フィールドを入力不可とし自動計算する
   * - 11.11: 数量または単価変更時に金額を自動再計算する
   * - 11.12: 全明細行の金額合計を自動計算して表示する
   * - 11.13: フォーム初期表示時に1行の空の明細行を表示する（フロントエンド）
   * - 11.22: ファイルまたは明細行データのいずれかが必須
   * - 11.24: ファイルも明細行もない場合のバリデーションエラー
   * - 14.2: 明細行データをDBに永続化
   */
  describe('明細行管理テスト - Task 27.1', () => {
    describe('create - 明細行を含む受領見積書の作成', () => {
      it('明細行を含む受領見積書を正常に作成する（Requirements: 11.9, 14.2）', async () => {
        // Arrange
        const lineItems = [
          {
            name: '外壁塗装工事',
            sortOrder: 0,
            specification: 'シリコン系',
            unit: 'm2',
            quantity: 150,
            unitPrice: 3500,
            amount: 525000,
            remarks: '足場込み',
          },
          {
            name: '防水工事',
            sortOrder: 1,
            specification: 'ウレタン防水',
            unit: 'm2',
            quantity: 50,
            unitPrice: 8000,
            amount: 400000,
            remarks: null,
          },
        ];

        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: '外壁改修見積書',
          submittedAt: new Date('2026-02-01'),
          lineItems,
        };

        const mockEstimateRequest = {
          id: 'er-001',
          deletedAt: null,
          projectId: 'project-001',
          tradingPartnerId: 'tp-001',
          tradingPartner: { name: '協力業者A' },
        };
        const mockCreatedQuotation = {
          id: 'rq-new-001',
          estimateRequestId: 'er-001',
          name: '外壁改修見積書',
          submittedAt: new Date('2026-02-01'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          createdAt: new Date('2026-02-01T00:00:00Z'),
          updatedAt: new Date('2026-02-01T00:00:00Z'),
          deletedAt: null,
          lineItems: lineItems.map((li, idx) => ({
            id: `li-${idx}`,
            receivedQuotationId: 'rq-new-001',
            ...li,
          })),
        };

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            estimateRequest: {
              findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
            },
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              create: vi.fn().mockResolvedValue(mockCreatedQuotation),
            },
            receivedQuotationLineItem: {
              createMany: vi.fn().mockResolvedValue({ count: 2 }),
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // Act
        const { quotation: result } = await service.create(
          requestContextOf(input),
          input,
          ACTOR_ID
        );

        // Assert
        expect(result.id).toBe('rq-new-001');
        expect(result.lineItems).toHaveLength(2);
        expect(result.lineItems[0]!.name).toBe('外壁塗装工事');
        expect(result.lineItems[1]!.name).toBe('防水工事');
        expect(result.totalAmount).toBe(925000);
      });

      it('ファイルと明細行の共存登録テスト', async () => {
        // Arrange: ファイルと明細行の両方を含む入力
        const lineItems = [
          { name: '設備工事', sortOrder: 0, quantity: 3, unitPrice: 120000, amount: 360000 },
        ];

        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: '設備工事見積書',
          submittedAt: new Date('2026-02-01'),
          file: {
            buffer: Buffer.from('PDF content'),
            originalName: '設備見積.pdf',
            mimeType: 'application/pdf',
            size: 8000,
          },
          lineItems,
        };

        const mockEstimateRequest = {
          id: 'er-001',
          deletedAt: null,
          projectId: 'project-001',
          tradingPartnerId: 'tp-001',
          tradingPartner: { name: '協力業者A' },
        };
        const mockCreatedQuotation = {
          id: 'rq-new-002',
          estimateRequestId: 'er-001',
          name: '設備工事見積書',
          submittedAt: new Date('2026-02-01'),
          filePath: 'quotations/er-001/rq-new-002/設備見積.pdf',
          fileName: '設備見積.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 8000,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
          lineItems: [{ id: 'li-1', receivedQuotationId: 'rq-new-002', ...lineItems[0] }],
        };

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            estimateRequest: {
              findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
            },
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              create: vi.fn().mockResolvedValue(mockCreatedQuotation),
              update: vi.fn().mockResolvedValue(mockCreatedQuotation),
            },
            receivedQuotationLineItem: {
              createMany: vi.fn().mockResolvedValue({ count: 1 }),
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // Act
        const { quotation: result } = await service.create(
          requestContextOf(input),
          input,
          ACTOR_ID
        );

        // Assert: ファイルと明細行の両方が存在
        expect(result.fileName).toBe('設備見積.pdf');
        expect(result.lineItems).toHaveLength(1);
        expect(result.totalAmount).toBe(360000);
        expect(mockStorageProvider.upload).toHaveBeenCalled();
      });

      it('ファイルのみの登録テスト（明細行なし）', async () => {
        // Arrange: ファイルのみで明細行なし
        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: 'ファイルのみ見積書',
          submittedAt: new Date('2026-02-01'),
          file: {
            buffer: Buffer.from('Excel content'),
            originalName: '見積書.xlsx',
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            size: 6000,
          },
          // lineItemsは指定しない
        };

        const mockEstimateRequest = {
          id: 'er-001',
          deletedAt: null,
          projectId: 'project-001',
          tradingPartnerId: 'tp-001',
          tradingPartner: { name: '協力業者A' },
        };
        const mockCreatedQuotation = {
          id: 'rq-new-003',
          estimateRequestId: 'er-001',
          name: 'ファイルのみ見積書',
          submittedAt: new Date('2026-02-01'),
          filePath: 'quotations/er-001/rq-new-003/見積書.xlsx',
          fileName: '見積書.xlsx',
          fileMimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          fileSize: 6000,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
          lineItems: [],
        };

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            estimateRequest: {
              findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
            },
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              create: vi.fn().mockResolvedValue(mockCreatedQuotation),
              update: vi.fn().mockResolvedValue(mockCreatedQuotation),
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // Act
        const { quotation: result } = await service.create(
          requestContextOf(input),
          input,
          ACTOR_ID
        );

        // Assert: ファイルのみで明細行なし
        expect(result.fileName).toBe('見積書.xlsx');
        expect(result.lineItems).toHaveLength(0);
        expect(result.totalAmount).toBeNull();
      });

      it('明細行のみの登録テスト（ファイルなし）', async () => {
        // Arrange: 明細行のみでファイルなし
        const lineItems = [
          { name: '材料費', sortOrder: 0, quantity: 1, unitPrice: 250000, amount: 250000 },
          { name: '人件費', sortOrder: 1, quantity: 1, unitPrice: 150000, amount: 150000 },
        ];

        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: '明細のみ見積書',
          submittedAt: new Date('2026-02-01'),
          lineItems,
        };

        const mockEstimateRequest = {
          id: 'er-001',
          deletedAt: null,
          projectId: 'project-001',
          tradingPartnerId: 'tp-001',
          tradingPartner: { name: '協力業者A' },
        };
        const mockCreatedQuotation = {
          id: 'rq-new-004',
          estimateRequestId: 'er-001',
          name: '明細のみ見積書',
          submittedAt: new Date('2026-02-01'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
          lineItems: lineItems.map((li, idx) => ({
            id: `li-${idx}`,
            receivedQuotationId: 'rq-new-004',
            ...li,
          })),
        };

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            estimateRequest: {
              findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
            },
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              create: vi.fn().mockResolvedValue(mockCreatedQuotation),
            },
            receivedQuotationLineItem: {
              createMany: vi.fn().mockResolvedValue({ count: 2 }),
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // Act
        const { quotation: result } = await service.create(
          requestContextOf(input),
          input,
          ACTOR_ID
        );

        // Assert: 明細行のみでファイルなし
        expect(result.fileName).toBeNull();
        expect(result.lineItems).toHaveLength(2);
        expect(result.totalAmount).toBe(400000);
        expect(mockStorageProvider.upload).not.toHaveBeenCalled();
      });

      it('ファイルも明細行もない場合のバリデーションエラーテスト（Requirements: 11.22, 11.24）', async () => {
        // Arrange: ファイルも明細行もなし
        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: '空の見積書',
          submittedAt: new Date('2026-02-01'),
          // ファイルなし、明細行なし
        };

        // Act & Assert
        await expect(service.create(requestContextOf(input), input, ACTOR_ID)).rejects.toThrow(
          'ファイルのアップロードまたは明細行データの入力が必要です'
        );
      });

      it('空の明細行配列の場合もバリデーションエラーになる', async () => {
        // Arrange: 空の明細行配列
        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: '空配列見積書',
          submittedAt: new Date('2026-02-01'),
          lineItems: [],
        };

        // Act & Assert
        await expect(service.create(requestContextOf(input), input, ACTOR_ID)).rejects.toThrow(
          'ファイルのアップロードまたは明細行データの入力が必要です'
        );
      });
    });

    describe('create - 明細行データのサーバーサイド金額検証', () => {
      it('送られた金額が数量×単価と一致しなくても、サーバーは再計算せずに送られた金額を保持する（D5。タスク113.3 で書き換え）（Requirements: 11.10, 11.11）', async () => {
        // Arrange: 画面以外の経路から、数量×単価（100000）と違う金額を送信
        const lineItems = [
          {
            name: '工事A',
            sortOrder: 0,
            quantity: 5,
            unitPrice: 20000,
            amount: 99999, // 送られた金額（数量×単価は100000）
          },
        ];

        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: '金額検証テスト見積書',
          submittedAt: new Date('2026-02-01'),
          lineItems,
        };

        const mockEstimateRequest = {
          id: 'er-001',
          deletedAt: null,
          projectId: 'project-001',
          tradingPartnerId: 'tp-001',
          tradingPartner: { name: '協力業者A' },
        };

        // サーバー側で金額補正後の明細行データ
        const correctedLineItem = {
          id: 'li-corrected',
          receivedQuotationId: 'rq-corrected',
          name: '工事A',
          sortOrder: 0,
          specification: null,
          unit: null,
          quantity: 5,
          unitPrice: 20000,
          amount: 99999, // 送られた金額を保持
          remarks: null,
        };

        const mockCreatedQuotation = {
          id: 'rq-corrected',
          estimateRequestId: 'er-001',
          name: '金額検証テスト見積書',
          submittedAt: new Date('2026-02-01'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
          lineItems: [correctedLineItem],
        };

        const createMany = vi.fn().mockResolvedValue({ count: 1 });
        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            estimateRequest: {
              findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
            },
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              create: vi.fn().mockResolvedValue(mockCreatedQuotation),
            },
            receivedQuotationLineItem: {
              createMany,
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // Act
        const { quotation: result } = await service.create(
          requestContextOf(input),
          input,
          ACTOR_ID
        );

        // Assert: サーバーサイドの検証は送られた金額を書き換えない
        expect(createMany.mock.calls[0]![0].data[0].amount).toBe(99999);
        expect(result.lineItems[0]!.amount).toBe(99999);
        expect(result.totalAmount).toBe(99999);
      });

      it('数量または単価がnullの場合、金額はnullとなる', async () => {
        // Arrange: 数量または単価がnull
        const lineItems = [
          {
            name: '見積項目',
            sortOrder: 0,
            quantity: null, // 数量なし
            unitPrice: 10000,
            amount: null,
          },
        ];

        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: '数量null見積書',
          submittedAt: new Date('2026-02-01'),
          lineItems,
        };

        const mockEstimateRequest = {
          id: 'er-001',
          deletedAt: null,
          projectId: 'project-001',
          tradingPartnerId: 'tp-001',
          tradingPartner: { name: '協力業者A' },
        };
        const mockCreatedQuotation = {
          id: 'rq-null',
          estimateRequestId: 'er-001',
          name: '数量null見積書',
          submittedAt: new Date('2026-02-01'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
          lineItems: [
            {
              id: 'li-null',
              receivedQuotationId: 'rq-null',
              name: '見積項目',
              sortOrder: 0,
              specification: null,
              unit: null,
              quantity: null,
              unitPrice: 10000,
              amount: null,
              remarks: null,
            },
          ],
        };

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            estimateRequest: {
              findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
            },
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              create: vi.fn().mockResolvedValue(mockCreatedQuotation),
            },
            receivedQuotationLineItem: {
              createMany: vi.fn().mockResolvedValue({ count: 1 }),
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // Act
        const { quotation: result } = await service.create(
          requestContextOf(input),
          input,
          ACTOR_ID
        );

        // Assert: 金額はnull
        expect(result.lineItems[0]!.amount).toBeNull();
      });
    });

    describe('明細行の全量置換（更新）テスト', () => {
      /**
       * @requirement estimate-request/REQ-14.2: The システム shall 受領見積書の明細行データ（任意分類、工種、名称、規格、単位、数量、単価、金額、備考）をデータベースに永続化する
       *
       * 本検証は当該条文のうち**書き込みの実行**を機構として観測する。
       * `ReceivedQuotationService.update` がトランザクション内で
       * `receivedQuotationLineItem.deleteMany` に続けて `createMany` を呼び、渡す `data` が
       * 明細行ごとの値（名称と並び順）を持つことを主張している。観測の対象は本番モジュール
       * backend/src/services/received-quotation.service.ts の `update` の全量置換であり、
       * 当該サービスは backend/src/routes/received-quotation.routes.ts が取り込むため
       * 本番の経路に乗る。
       *
       * 条文が挙げる九つの欄の構成を固定しているのは本検証ではなく
       * backend/src/__tests__/unit/schemas/received-quotation.schema.test.ts の
       * `lineItemSchema` の群である（そちらにも同じ番号を付けた）。本検証が固定するのは
       * `createMany` の `data` のうち名称と並び順の二つで、残る七つの欄の写しは
       * どの単体検証も固定していない。
       *
       * 空振りでないことの実測: `update` の `createMany` の写しで `sortOrder: item.sortOrder`
       * を `sortOrder: 0` へ潰すと、本検証を含む 53件中1件が落ちる（2026-09-07 実測。採取は
       * `npm --prefix backend run test -- src/__tests__/unit/services/received-quotation.service.test.ts`。
       * 変異は復元済み）。
       */
      it('明細行の全量置換でDELETE + INSERTが実行される', async () => {
        // Arrange
        const quotationId = 'rq-update-001';
        const expectedUpdatedAt = new Date('2026-02-01T00:00:00Z');
        const newLineItems = [
          { name: '新工事A', sortOrder: 0, quantity: 3, unitPrice: 50000, amount: 150000 },
          { name: '新工事B', sortOrder: 1, quantity: 2, unitPrice: 75000, amount: 150000 },
        ];

        const mockQuotation = {
          id: quotationId,
          estimateRequestId: 'er-001',
          name: '更新前見積書',
          submittedAt: new Date('2026-02-01'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          createdAt: new Date('2026-01-30T00:00:00Z'),
          updatedAt: expectedUpdatedAt,
          deletedAt: null,
        };

        const mockUpdatedQuotation = {
          ...mockQuotation,
          name: '更新前見積書',
          updatedAt: new Date('2026-02-01T01:00:00Z'),
          lineItems: newLineItems.map((li, idx) => ({
            id: `li-new-${idx}`,
            receivedQuotationId: quotationId,
            ...li,
          })),
        };

        const mockDeleteMany = vi.fn().mockResolvedValue({ count: 3 });
        const mockCreateMany = vi.fn().mockResolvedValue({ count: 2 });

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              findUnique: vi.fn().mockResolvedValue(mockQuotation),
              update: vi.fn().mockResolvedValue(mockUpdatedQuotation),
            },
            receivedQuotationLineItem: {
              deleteMany: mockDeleteMany,
              createMany: mockCreateMany,
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // Act
        const { quotation: result } = await service.update(
          quotationId,
          { lineItems: newLineItems },
          expectedUpdatedAt,
          ACTOR_ID
        );

        // Assert
        expect(mockDeleteMany).toHaveBeenCalledWith({
          where: { receivedQuotationId: quotationId },
        });
        expect(mockCreateMany).toHaveBeenCalledWith({
          data: expect.arrayContaining([
            expect.objectContaining({ name: '新工事A', sortOrder: 0 }),
            expect.objectContaining({ name: '新工事B', sortOrder: 1 }),
          ]),
        });
        expect(result.lineItems).toHaveLength(2);
        expect(result.totalAmount).toBe(300000);
      });

      it('明細行を空配列で更新（全削除）', async () => {
        // Arrange
        const quotationId = 'rq-update-002';
        const expectedUpdatedAt = new Date('2026-02-01T00:00:00Z');

        const mockQuotation = {
          id: quotationId,
          estimateRequestId: 'er-001',
          name: '全削除テスト見積書',
          submittedAt: new Date('2026-02-01'),
          filePath: 'quotations/er-001/rq-update-002/file.pdf', // ファイルありなので明細なしでもOK
          fileName: 'file.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 5000,
          createdAt: new Date('2026-01-30T00:00:00Z'),
          updatedAt: expectedUpdatedAt,
          deletedAt: null,
        };

        const mockUpdatedQuotation = {
          ...mockQuotation,
          updatedAt: new Date('2026-02-01T01:00:00Z'),
          lineItems: [],
        };

        const mockDeleteMany = vi.fn().mockResolvedValue({ count: 5 });
        const mockCreateMany = vi.fn().mockResolvedValue({ count: 0 });

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              findUnique: vi.fn().mockResolvedValue(mockQuotation),
              update: vi.fn().mockResolvedValue(mockUpdatedQuotation),
            },
            receivedQuotationLineItem: {
              deleteMany: mockDeleteMany,
              createMany: mockCreateMany,
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        // Act
        const { quotation: result } = await service.update(
          quotationId,
          { lineItems: [] },
          expectedUpdatedAt,
          ACTOR_ID
        );

        // Assert: 全削除される
        expect(mockDeleteMany).toHaveBeenCalledWith({
          where: { receivedQuotationId: quotationId },
        });
        expect(result.lineItems).toHaveLength(0);
        expect(result.totalAmount).toBeNull();
      });
    });

    describe('合計金額算出テスト', () => {
      it('複数明細行の合計金額を正しく算出する（Requirements: 11.12）', async () => {
        // Arrange
        const mockQuotation = {
          id: 'rq-total',
          estimateRequestId: 'er-001',
          name: '合計テスト見積書',
          submittedAt: new Date('2026-02-01'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
          lineItems: [
            {
              id: 'li-1',
              receivedQuotationId: 'rq-total',
              sortOrder: 0,
              name: '項目1',
              specification: null,
              unit: null,
              quantity: 10,
              unitPrice: 1000,
              amount: 10000,
              remarks: null,
            },
            {
              id: 'li-2',
              receivedQuotationId: 'rq-total',
              sortOrder: 1,
              name: '項目2',
              specification: null,
              unit: null,
              quantity: 20,
              unitPrice: 500,
              amount: 10000,
              remarks: null,
            },
            {
              id: 'li-3',
              receivedQuotationId: 'rq-total',
              sortOrder: 2,
              name: '項目3',
              specification: null,
              unit: null,
              quantity: 5,
              unitPrice: 10000,
              amount: 50000,
              remarks: null,
            },
          ],
        };

        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          mockQuotation as never
        );

        // Act
        const result = await service.findById('rq-total');

        // Assert: 合計金額 = 10000 + 10000 + 50000 = 70000
        expect(result!.totalAmount).toBe(70000);
      });

      it('金額がnullの明細行は合計計算から除外される', async () => {
        // Arrange
        const mockQuotation = {
          id: 'rq-null-amount',
          estimateRequestId: 'er-001',
          name: 'null金額テスト見積書',
          submittedAt: new Date('2026-02-01'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
          lineItems: [
            {
              id: 'li-1',
              receivedQuotationId: 'rq-null-amount',
              sortOrder: 0,
              name: '項目1（金額あり）',
              specification: null,
              unit: null,
              quantity: 10,
              unitPrice: 1000,
              amount: 10000,
              remarks: null,
            },
            {
              id: 'li-2',
              receivedQuotationId: 'rq-null-amount',
              sortOrder: 1,
              name: '項目2（金額なし）',
              specification: null,
              unit: null,
              quantity: null, // 数量なしのため金額null
              unitPrice: 500,
              amount: null,
              remarks: null,
            },
            {
              id: 'li-3',
              receivedQuotationId: 'rq-null-amount',
              sortOrder: 2,
              name: '項目3（金額あり）',
              specification: null,
              unit: null,
              quantity: 5,
              unitPrice: 2000,
              amount: 10000,
              remarks: null,
            },
          ],
        };

        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          mockQuotation as never
        );

        // Act
        const result = await service.findById('rq-null-amount');

        // Assert: 合計金額 = 10000 + 10000 = 20000（null金額の行は除外）
        expect(result!.totalAmount).toBe(20000);
      });

      it('すべての明細行の金額がnullの場合、合計はnull', async () => {
        // Arrange
        const mockQuotation = {
          id: 'rq-all-null',
          estimateRequestId: 'er-001',
          name: '全null金額テスト見積書',
          submittedAt: new Date('2026-02-01'),
          filePath: 'quotations/er-001/rq-all-null/file.pdf',
          fileName: 'file.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 1000,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
          lineItems: [
            {
              id: 'li-1',
              receivedQuotationId: 'rq-all-null',
              sortOrder: 0,
              name: '項目1',
              specification: null,
              unit: null,
              quantity: null,
              unitPrice: null,
              amount: null,
              remarks: null,
            },
          ],
        };

        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          mockQuotation as never
        );

        // Act
        const result = await service.findById('rq-all-null');

        // Assert: 全金額nullなので合計もnull
        expect(result!.totalAmount).toBeNull();
      });
    });
  });

  // ==========================================================================
  // Task 36.4: 任意分類・工種フィールドテスト (Requirements: 11.10, 14.2)
  // ==========================================================================
  describe('任意分類・工種フィールドテスト (Task 36.4)', () => {
    describe('create - 任意分類・工種を含む明細行の作成', () => {
      it('customCategoryとworkTypeフィールドを含む明細行を正常に作成する', async () => {
        const lineItems = [
          {
            name: '鉄筋D10',
            sortOrder: 0,
            customCategory: '躯体工事',
            workType: '鉄筋工事',
            specification: 'SD295A',
            unit: 'kg',
            quantity: 1500,
            unitPrice: 120,
            amount: 180000,
          },
          {
            name: 'コンクリート',
            sortOrder: 1,
            customCategory: '躯体工事',
            workType: 'コンクリート工事',
            specification: '21-8-20',
            unit: 'm3',
            quantity: 50,
            unitPrice: 15000,
            amount: 750000,
          },
        ];

        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: '見積書（任意分類・工種あり）',
          submittedAt: new Date('2026-02-01'),
          lineItems,
        };

        const mockCreated = {
          id: 'rq-custom-1',
          estimateRequestId: 'er-001',
          name: '見積書（任意分類・工種あり）',
          submittedAt: new Date('2026-02-01'),
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          fileStorageKey: null,
          deletedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          lineItems: [
            {
              id: 'li-c1',
              receivedQuotationId: 'rq-custom-1',
              sortOrder: 0,
              customCategory: '躯体工事',
              workType: '鉄筋工事',
              name: '鉄筋D10',
              specification: 'SD295A',
              unit: 'kg',
              quantity: { toNumber: () => 1500 },
              unitPrice: { toNumber: () => 120 },
              amount: { toNumber: () => 180000 },
              remarks: null,
            },
            {
              id: 'li-c2',
              receivedQuotationId: 'rq-custom-1',
              sortOrder: 1,
              customCategory: '躯体工事',
              workType: 'コンクリート工事',
              name: 'コンクリート',
              specification: '21-8-20',
              unit: 'm3',
              quantity: { toNumber: () => 50 },
              unitPrice: { toNumber: () => 15000 },
              amount: { toNumber: () => 750000 },
              remarks: null,
            },
          ],
        };

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            estimateRequest: {
              findUnique: vi.fn().mockResolvedValue({
                id: 'er-001',
                deletedAt: null,
                projectId: 'project-001',
                tradingPartnerId: 'tp-001',
                tradingPartner: { name: '協力業者A' },
              }),
            },
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              create: vi.fn().mockResolvedValue(mockCreated),
            },
            receivedQuotationLineItem: {
              createMany: vi.fn().mockResolvedValue({ count: 2 }),
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        const { quotation: result } = await service.create(
          requestContextOf(input),
          input,
          ACTOR_ID
        );

        expect(result.lineItems).toHaveLength(2);
        expect(result.lineItems[0]?.customCategory).toBe('躯体工事');
        expect(result.lineItems[0]?.workType).toBe('鉄筋工事');
        expect(result.lineItems[1]?.customCategory).toBe('躯体工事');
        expect(result.lineItems[1]?.workType).toBe('コンクリート工事');
      });

      it('customCategoryとworkTypeがnull/undefinedの場合もエラーにならない', async () => {
        const lineItems = [
          {
            name: '工事A',
            sortOrder: 0,
            quantity: 1,
            unitPrice: 10000,
            amount: 10000,
            // customCategoryとworkTypeを指定しない
          },
        ];

        const input = {
          origin: SCREEN_ORIGIN,
          estimateRequestId: 'er-001',
          name: '見積書（任意分類・工種なし）',
          submittedAt: new Date('2026-02-01'),
          lineItems,
        };

        const mockCreated = {
          id: 'rq-custom-2',
          estimateRequestId: 'er-001',
          name: '見積書（任意分類・工種なし）',
          submittedAt: new Date('2026-02-01'),
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          fileStorageKey: null,
          deletedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          lineItems: [
            {
              id: 'li-c3',
              receivedQuotationId: 'rq-custom-2',
              sortOrder: 0,
              customCategory: null,
              workType: null,
              name: '工事A',
              specification: null,
              unit: null,
              quantity: { toNumber: () => 1 },
              unitPrice: { toNumber: () => 10000 },
              amount: { toNumber: () => 10000 },
              remarks: null,
            },
          ],
        };

        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
          const txClient = {
            $executeRaw: vi.fn().mockResolvedValue(1),
            estimateRequest: {
              findUnique: vi.fn().mockResolvedValue({
                id: 'er-001',
                deletedAt: null,
                projectId: 'project-001',
                tradingPartnerId: 'tp-001',
                tradingPartner: { name: '協力業者A' },
              }),
            },
            receivedQuotation: {
              findMany: vi.fn().mockResolvedValue([]),
              create: vi.fn().mockResolvedValue(mockCreated),
            },
            receivedQuotationLineItem: {
              createMany: vi.fn().mockResolvedValue({ count: 1 }),
            },
          };
          return fn(txClient as unknown as PrismaClient);
        });

        const { quotation: result } = await service.create(
          requestContextOf(input),
          input,
          ACTOR_ID
        );

        expect(result.lineItems).toHaveLength(1);
        expect(result.lineItems[0]?.customCategory).toBeNull();
        expect(result.lineItems[0]?.workType).toBeNull();
      });
    });

    describe('findById - 任意分類・工種を含む取得', () => {
      it('取得レスポンスにcustomCategoryとworkTypeが含まれる', async () => {
        const mockQuotation = {
          id: 'rq-custom-3',
          estimateRequestId: 'er-001',
          name: '見積書テスト',
          submittedAt: new Date('2026-02-01'),
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          fileStorageKey: null,
          deletedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          lineItems: [
            {
              id: 'li-c4',
              receivedQuotationId: 'rq-custom-3',
              sortOrder: 0,
              customCategory: '仕上工事',
              workType: '塗装工事',
              name: '塗装',
              specification: '2回塗り',
              unit: 'm2',
              quantity: { toNumber: () => 200 },
              unitPrice: { toNumber: () => 3000 },
              amount: { toNumber: () => 600000 },
              remarks: null,
            },
          ],
        };

        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          mockQuotation as never
        );

        const result = await service.findById('rq-custom-3');

        expect(result).not.toBeNull();
        expect(result!.lineItems[0]?.customCategory).toBe('仕上工事');
        expect(result!.lineItems[0]?.workType).toBe('塗装工事');
      });
    });
  });

  // ==========================================================================
  // Task 61.2: ReceivedQuotationServiceのnetAmountフィールドテスト（受領見積書レベル）
  // Requirements: 28.10 (NET金額のDB永続化), 28.11 (編集画面で既存NET金額データ表示)
  // ==========================================================================
  describe('netAmountフィールドテスト（受領見積書レベル） (Task 61.2)', () => {
    it('受領見積書作成時にnetAmountが受領見積書レベルで永続化されること（Requirements: 28.10）', async () => {
      const lineItems = [
        {
          name: '工事A',
          sortOrder: 0,
          quantity: 1,
          unitPrice: 10000,
          amount: 10000,
        },
      ];
      const input = {
        origin: SCREEN_ORIGIN,
        estimateRequestId: 'er-net-001',
        name: 'NET金額テスト',
        submittedAt: new Date('2026-02-18'),
        netAmount: 9000,
        lineItems,
      };

      const mockEstimateRequest = {
        id: 'er-net-001',
        deletedAt: null,
        projectId: 'project-001',
        tradingPartnerId: 'tp-001',
        tradingPartner: { name: '協力業者A' },
      };

      const mockCreatedQuotation = {
        id: 'rq-net-001',
        estimateRequestId: 'er-net-001',
        name: 'NET金額テスト',
        submittedAt: new Date('2026-02-18'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        netAmount: 9000,
        createdAt: new Date('2026-02-18T00:00:00Z'),
        updatedAt: new Date('2026-02-18T00:00:00Z'),
        deletedAt: null,
        lineItems: [
          {
            id: 'li-net-001',
            receivedQuotationId: 'rq-net-001',
            name: '工事A',
            sortOrder: 0,
            quantity: 1,
            unitPrice: 10000,
            amount: 10000,
            customCategory: null,
            workType: null,
            specification: null,
            unit: null,
            remarks: null,
          },
        ],
      };

      let capturedCreateData: unknown = null;

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          estimateRequest: {
            findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
          },
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockImplementation((args) => {
              capturedCreateData = args;
              return mockCreatedQuotation;
            }),
          },
          receivedQuotationLineItem: {
            createMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      const { quotation: result } = await service.create(requestContextOf(input), input, ACTOR_ID);

      expect(result.id).toBe('rq-net-001');
      expect(result.netAmount).toBe(9000);
      // 受領見積書作成データにnetAmountが含まれていることを確認
      expect(capturedCreateData).not.toBeNull();
      const createArgs = capturedCreateData as { data: { netAmount?: unknown } };
      expect(createArgs.data.netAmount).toBe(9000);
    });

    it('受領見積書取得時にnetAmountフィールドが返却されること（Requirements: 28.11）', async () => {
      const mockQuotation = {
        id: 'rq-net-002',
        estimateRequestId: 'er-net-002',
        name: 'NET金額取得テスト',
        submittedAt: new Date('2026-02-18'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        netAmount: 8500,
        createdAt: new Date('2026-02-18T00:00:00Z'),
        updatedAt: new Date('2026-02-18T00:00:00Z'),
        deletedAt: null,
        lineItems: [
          {
            id: 'li-net-002',
            receivedQuotationId: 'rq-net-002',
            name: '工事B',
            sortOrder: 0,
            customCategory: null,
            workType: null,
            specification: null,
            unit: null,
            quantity: 5,
            unitPrice: 2000,
            amount: 10000,
            remarks: null,
          },
        ],
      };

      vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(mockQuotation as never);

      const result = await service.findById('rq-net-002');

      expect(result).not.toBeNull();
      expect(result!.netAmount).toBe(8500);
    });

    it('netAmountがnullの場合にnullで返却されること（Requirements: 28.7）', async () => {
      const mockQuotation = {
        id: 'rq-net-003',
        estimateRequestId: 'er-net-003',
        name: 'NET金額null テスト',
        submittedAt: new Date('2026-02-18'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        netAmount: null,
        createdAt: new Date('2026-02-18T00:00:00Z'),
        updatedAt: new Date('2026-02-18T00:00:00Z'),
        deletedAt: null,
        lineItems: [
          {
            id: 'li-net-003',
            receivedQuotationId: 'rq-net-003',
            name: '工事C',
            sortOrder: 0,
            customCategory: null,
            workType: null,
            specification: null,
            unit: null,
            quantity: null,
            unitPrice: null,
            amount: null,
            remarks: null,
          },
        ],
      };

      vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(mockQuotation as never);

      const result = await service.findById('rq-net-003');

      expect(result).not.toBeNull();
      expect(result!.netAmount).toBeNull();
    });

    it('明細行のcreateMany/更新データにnetAmountが含まれないこと（Requirements: 28.5）', async () => {
      const lineItems = [
        {
          name: '工事D',
          sortOrder: 0,
          quantity: 2,
          unitPrice: 5000,
          amount: 10000,
        },
      ];
      const input = {
        origin: SCREEN_ORIGIN,
        estimateRequestId: 'er-net-004',
        name: 'NET金額明細行除外テスト',
        submittedAt: new Date('2026-02-18'),
        netAmount: 7000,
        lineItems,
      };

      const mockEstimateRequest = {
        id: 'er-net-004',
        deletedAt: null,
        projectId: 'project-001',
        tradingPartnerId: 'tp-001',
        tradingPartner: { name: '協力業者A' },
      };

      const mockCreatedQuotation = {
        id: 'rq-net-004',
        estimateRequestId: 'er-net-004',
        name: 'NET金額明細行除外テスト',
        submittedAt: new Date('2026-02-18'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        netAmount: 7000,
        createdAt: new Date('2026-02-18T00:00:00Z'),
        updatedAt: new Date('2026-02-18T00:00:00Z'),
        deletedAt: null,
        lineItems: [],
      };

      let capturedLineItemData: unknown = null;

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          estimateRequest: {
            findUnique: vi.fn().mockResolvedValue(mockEstimateRequest),
          },
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue(mockCreatedQuotation),
          },
          receivedQuotationLineItem: {
            createMany: vi.fn().mockImplementation((args) => {
              capturedLineItemData = args;
              return { count: 1 };
            }),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      await service.create(requestContextOf(input), input, ACTOR_ID);

      // createManyに渡された明細行データにnetAmountが含まれていないことを確認
      expect(capturedLineItemData).not.toBeNull();
      const lineItemCreateData = (capturedLineItemData as { data: Array<Record<string, unknown>> })
        ?.data;
      expect(lineItemCreateData?.[0]).not.toHaveProperty('netAmount');
    });

    it('受領見積書更新時にnetAmountが更新されること（Requirements: 28.10）', async () => {
      const quotationId = 'rq-net-upd-001';
      const expectedUpdatedAt = new Date('2026-02-18T00:00:00Z');
      const input = {
        netAmount: 12000,
      };

      const mockQuotation = {
        id: quotationId,
        estimateRequestId: 'er-net-upd-001',
        name: 'NET金額更新テスト',
        submittedAt: new Date('2026-02-18'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        netAmount: 9000,
        createdAt: new Date('2026-02-17T00:00:00Z'),
        updatedAt: expectedUpdatedAt,
        deletedAt: null,
      };

      const mockUpdatedQuotation = {
        ...mockQuotation,
        netAmount: 12000,
        updatedAt: new Date('2026-02-18T01:00:00Z'),
        lineItems: [],
      };

      let capturedUpdateData: unknown = null;

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn().mockResolvedValue(mockQuotation),
            update: vi.fn().mockImplementation((args) => {
              capturedUpdateData = args;
              return mockUpdatedQuotation;
            }),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      const { quotation: result } = await service.update(
        quotationId,
        input,
        expectedUpdatedAt,
        ACTOR_ID
      );

      expect(result.netAmount).toBe(12000);
      // updateに渡されたデータにnetAmountが含まれていることを確認
      expect(capturedUpdateData).not.toBeNull();
      const updateArgs = capturedUpdateData as { data: { netAmount?: unknown } };
      expect(updateArgs.data.netAmount).toBe(12000);
    });

    it('受領見積書更新時にnetAmountをnullに更新できること（Requirements: 28.7）', async () => {
      const quotationId = 'rq-net-upd-002';
      const expectedUpdatedAt = new Date('2026-02-18T00:00:00Z');
      const input = {
        netAmount: null,
      };

      const mockQuotation = {
        id: quotationId,
        estimateRequestId: 'er-net-upd-002',
        name: 'NET金額null更新テスト',
        submittedAt: new Date('2026-02-18'),
        filePath: null,
        fileName: null,
        fileMimeType: null,
        fileSize: null,
        netAmount: 9000,
        createdAt: new Date('2026-02-17T00:00:00Z'),
        updatedAt: expectedUpdatedAt,
        deletedAt: null,
      };

      const mockUpdatedQuotation = {
        ...mockQuotation,
        netAmount: null,
        updatedAt: new Date('2026-02-18T01:00:00Z'),
        lineItems: [],
      };

      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn().mockResolvedValue(mockQuotation),
            update: vi.fn().mockResolvedValue(mockUpdatedQuotation),
          },
        };
        return fn(txClient as unknown as PrismaClient);
      });

      const { quotation: result } = await service.update(
        quotationId,
        input,
        expectedUpdatedAt,
        ACTOR_ID
      );

      expect(result.netAmount).toBeNull();
    });

    it('findByEstimateRequestIdでnetAmountが各受領見積書に含まれること', async () => {
      const mockQuotations = [
        {
          id: 'rq-net-list-001',
          estimateRequestId: 'er-net-list',
          name: 'NET見積書1',
          submittedAt: new Date('2026-02-18'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          netAmount: 50000,
          createdAt: new Date('2026-02-18T00:00:00Z'),
          updatedAt: new Date('2026-02-18T00:00:00Z'),
          deletedAt: null,
          lineItems: [
            {
              id: 'li-net-list-001',
              receivedQuotationId: 'rq-net-list-001',
              sortOrder: 0,
              name: '工事X',
              customCategory: null,
              workType: null,
              specification: null,
              unit: null,
              quantity: 1,
              unitPrice: 100000,
              amount: 100000,
              remarks: null,
            },
          ],
        },
        {
          id: 'rq-net-list-002',
          estimateRequestId: 'er-net-list',
          name: 'NET見積書2',
          submittedAt: new Date('2026-02-19'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          netAmount: null,
          createdAt: new Date('2026-02-19T00:00:00Z'),
          updatedAt: new Date('2026-02-19T00:00:00Z'),
          deletedAt: null,
          lineItems: [],
        },
      ];

      vi.mocked(mockPrisma.receivedQuotation.findMany).mockResolvedValue(mockQuotations as never);

      const result = await service.findByEstimateRequestId('er-net-list');

      expect(result).toHaveLength(2);
      expect(result[0]!.netAmount).toBe(50000);
      expect(result[1]!.netAmount).toBeNull();
    });
  });

  // ==========================================
  // 監査ログ（estimate-request の Requirement 14.7、タスク111.1）
  // ==========================================

  /**
   * 受領見積書の作成・更新・論理削除が確定したときに、その操作の監査ログを変更と同じ
   * トランザクションの中で 1 件記録する。記録は `$transaction` のコールバックが受けたクライアント
   * （tx）を `createLog` の第 2 引数に渡して書く。協力業者の金額（netAmount・明細行の中身）と
   * ファイルの格納先（filePath）は社外秘のため記録に入れない。記録はデータベースの変更の後、
   * ストレージの操作（作成のファイルの送信、更新の差し替え前のファイルの取り除き）の前に置く。
   */
  describe('監査ログ（Requirement 14.7、タスク111.1）', () => {
    const NET_AMOUNT = 4_567_890;
    const UNIT_PRICE = 123_457;
    /** 工事価格・確定金額（46.2・46.3）。値を記録に入れない（46.11。タスク113.3） */
    const CONSTRUCTION_PRICE = 98_765_432;
    const CONFIRMED_AMOUNT = 87_654_321;
    const STORED_FILE_PATH = 'quotations/er-001/rq-audit/旧見積書.pdf';

    /** 受領見積書の台帳の列（D10 の記録の対象と、値を記録しない金額の 2 項目） */
    const ledgerColumns = {
      vendorName: '協力業者A',
      quoteNumber: 'Q-2026-001',
      overallConditions: '足場は別途',
      siteLocation: '横浜市',
      constructionKind: 'RENOVATION',
      useType: '事務所',
      constructionPrice: CONSTRUCTION_PRICE,
      workConditions: '夜間',
      distanceKm: 12.5,
      adoption: 'UNKNOWN',
      confirmedAmount: CONFIRMED_AMOUNT,
      readingStatus: 'UNCONFIRMED',
      readingConfirmedById: null,
      readingConfirmedAt: null,
      quoteDiscriminator: '第2案',
    };
    /** 記録に前後を入れる台帳の項目（D10）。工事価格・確定金額は入れない */
    const ledgerAuditOf = (columns: typeof ledgerColumns) => ({
      vendorName: columns.vendorName,
      quoteNumber: columns.quoteNumber,
      overallConditions: columns.overallConditions,
      siteLocation: columns.siteLocation,
      constructionKind: columns.constructionKind,
      useType: columns.useType,
      workConditions: columns.workConditions,
      distanceKm: columns.distanceKm,
      adoption: columns.adoption,
      readingStatus: columns.readingStatus,
      quoteDiscriminator: columns.quoteDiscriminator,
    });

    const existingQuotation = (overrides: Record<string, unknown> = {}) => ({
      ...ledgerColumns,
      id: 'rq-audit',
      estimateRequestId: 'er-001',
      name: '変更前の受領見積書',
      submittedAt: new Date('2026-01-23T00:00:00.000Z'),
      filePath: STORED_FILE_PATH,
      fileName: '旧見積書.pdf',
      fileMimeType: 'application/pdf',
      fileSize: 10000,
      netAmount: NET_AMOUNT,
      createdAt: new Date('2026-01-22T00:00:00Z'),
      updatedAt: new Date('2026-01-23T00:00:00Z'),
      deletedAt: null,
      ...overrides,
    });

    /** 記録の入力に金額・明細行の中身・ファイルの格納先が入らないこと */
    const expectNoConfidentialValues = (input: unknown): void => {
      const serialized = JSON.stringify(input);
      expect(serialized).not.toContain(String(NET_AMOUNT));
      expect(serialized).not.toContain(String(UNIT_PRICE));
      expect(serialized).not.toContain('netAmount');
      expect(serialized).not.toContain('unitPrice');
      expect(serialized).not.toContain('amount');
      expect(serialized).not.toContain('filePath');
      expect(serialized).not.toContain('quotations/');
      expect(serialized).not.toContain('秘匿の明細');
      // 工事価格・確定金額は値もキーも入れない（46.11）
      expect(serialized).not.toContain(String(CONSTRUCTION_PRICE));
      expect(serialized).not.toContain(String(CONFIRMED_AMOUNT));
      expect(serialized).not.toContain('"constructionPrice"');
      expect(serialized).not.toContain('"confirmedAmount"');
    };

    describe('create', () => {
      const setupCreateTx = (created: Record<string, unknown>) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          estimateRequest: {
            findUnique: vi.fn().mockResolvedValue({
              id: 'er-001',
              deletedAt: null,
              projectId: 'project-001',
              tradingPartnerId: 'tp-001',
              tradingPartner: { name: '協力業者A' },
            }),
          },
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue({ ...ledgerColumns, ...created, lineItems: [] }),
            update: vi.fn().mockResolvedValue(created),
          },
          receivedQuotationLineItem: {
            createMany: vi.fn().mockResolvedValue({ count: 2 }),
          },
        };
        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) =>
          fn(txClient as unknown as PrismaClient)
        );
        return txClient;
      };

      it('明細行だけの作成が確定すると RECEIVED_QUOTATION_CREATED を tx で 1 件記録し、金額を入れない', async () => {
        const txClient = setupCreateTx({
          id: 'rq-audit',
          estimateRequestId: 'er-001',
          name: '監査ログの受領見積書',
          submittedAt: new Date('2026-01-24T00:00:00.000Z'),
          filePath: null,
          fileName: null,
          fileMimeType: null,
          fileSize: null,
          netAmount: NET_AMOUNT,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
        });

        await service.create(
          { kind: 'estimateRequest', estimateRequestId: 'er-001' },
          {
            origin: SCREEN_ORIGIN,
            name: '監査ログの受領見積書',
            submittedAt: new Date('2026-01-24T00:00:00.000Z'),
            netAmount: NET_AMOUNT,
            lineItems: [
              { name: '秘匿の明細A', sortOrder: 0, quantity: 2, unitPrice: UNIT_PRICE },
              { name: '秘匿の明細B', sortOrder: 1, quantity: 1, unitPrice: UNIT_PRICE },
            ],
          },
          ACTOR_ID
        );

        expect(mockAuditLogService.createLog).toHaveBeenCalledTimes(1);
        const [input, tx] = mockAuditLogService.createLog.mock.calls[0]!;
        expect(input).toEqual({
          action: 'RECEIVED_QUOTATION_CREATED',
          actorId: ACTOR_ID,
          targetType: 'ReceivedQuotation',
          targetId: 'rq-audit',
          before: null,
          after: {
            estimateRequestId: 'er-001',
            name: '監査ログの受領見積書',
            submittedAt: '2026-01-24T00:00:00.000Z',
            fileName: null,
            lineItemCount: 2,
            ...ledgerAuditOf(ledgerColumns),
          },
        });
        expect(tx).toBe(txClient);
        expectNoConfidentialValues(input);
      });

      it('ファイルありの作成は、記録をストレージへの送信より先に呼び、明細行の数を 0 で記録する', async () => {
        const txClient = setupCreateTx({
          id: 'rq-audit',
          estimateRequestId: 'er-001',
          name: 'ファイルの受領見積書',
          submittedAt: new Date('2026-01-24T00:00:00.000Z'),
          filePath: null,
          fileName: '見積書.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 10000,
          netAmount: NET_AMOUNT,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
        });

        await service.create(
          { kind: 'estimateRequest', estimateRequestId: 'er-001' },
          {
            origin: SCREEN_ORIGIN,
            name: 'ファイルの受領見積書',
            submittedAt: new Date('2026-01-24T00:00:00.000Z'),
            netAmount: NET_AMOUNT,
            file: {
              buffer: Buffer.from('PDF'),
              originalName: '見積書.pdf',
              mimeType: 'application/pdf',
              size: 10000,
            },
          },
          ACTOR_ID
        );

        expect(mockAuditLogService.createLog).toHaveBeenCalledTimes(1);
        const [input, tx] = mockAuditLogService.createLog.mock.calls[0]!;
        expect(input).toEqual({
          action: 'RECEIVED_QUOTATION_CREATED',
          actorId: ACTOR_ID,
          targetType: 'ReceivedQuotation',
          targetId: 'rq-audit',
          before: null,
          after: {
            estimateRequestId: 'er-001',
            name: 'ファイルの受領見積書',
            submittedAt: '2026-01-24T00:00:00.000Z',
            fileName: '見積書.pdf',
            lineItemCount: 0,
            ...ledgerAuditOf(ledgerColumns),
          },
        });
        expect(tx).toBe(txClient);
        expectNoConfidentialValues(input);
        expect(mockStorageProvider.upload).toHaveBeenCalledTimes(1);
        expect(mockAuditLogService.createLog.mock.invocationCallOrder[0]!).toBeLessThan(
          vi.mocked(mockStorageProvider.upload).mock.invocationCallOrder[0]!
        );
      });

      it('記録が失敗すると作成は例外で終わり、ファイルをストレージへ送らない', async () => {
        setupCreateTx({
          id: 'rq-audit',
          estimateRequestId: 'er-001',
          name: 'ファイルの受領見積書',
          submittedAt: new Date('2026-01-24T00:00:00.000Z'),
          filePath: null,
          fileName: '見積書.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 10000,
          netAmount: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
        });
        mockAuditLogService.createLog.mockRejectedValue(new Error('監査ログの記録の失敗'));

        await expect(
          service.create(
            { kind: 'estimateRequest', estimateRequestId: 'er-001' },
            {
              origin: SCREEN_ORIGIN,
              name: 'ファイルの受領見積書',
              submittedAt: new Date('2026-01-24T00:00:00.000Z'),
              file: {
                buffer: Buffer.from('PDF'),
                originalName: '見積書.pdf',
                mimeType: 'application/pdf',
                size: 10000,
              },
            },
            ACTOR_ID
          )
        ).rejects.toThrow('監査ログの記録の失敗');

        expect(mockAuditLogService.createLog).toHaveBeenCalledTimes(1);
        expect(mockStorageProvider.upload).not.toHaveBeenCalled();
      });

      it('見積依頼が無い作成は記録しない', async () => {
        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) =>
          fn({
            $executeRaw: vi.fn().mockResolvedValue(1),
            estimateRequest: { findUnique: vi.fn().mockResolvedValue(null) },
          } as unknown as PrismaClient)
        );

        await expect(
          service.create(
            { kind: 'estimateRequest', estimateRequestId: 'er-missing' },
            {
              origin: SCREEN_ORIGIN,
              name: '不在',
              submittedAt: new Date('2026-01-24'),
              lineItems: [{ name: '明細', sortOrder: 0 }],
            },
            ACTOR_ID
          )
        ).rejects.toThrow(EstimateRequestNotFoundError);
        expect(mockAuditLogService.createLog).not.toHaveBeenCalled();
      });
    });

    describe('update', () => {
      const expectedUpdatedAt = new Date('2026-01-23T00:00:00Z');
      const replacementFile = {
        buffer: Buffer.from('New PDF'),
        originalName: '新見積書.pdf',
        mimeType: 'application/pdf',
        size: 20000,
      };

      const setupUpdateTx = (
        current: Record<string, unknown>,
        updated: Record<string, unknown>
      ) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn().mockResolvedValue(current),
            update: vi.fn().mockResolvedValue({ ...updated, lineItems: [] }),
          },
          receivedQuotationLineItem: {
            deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
            createMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
        };
        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) =>
          fn(txClient as unknown as PrismaClient)
        );
        return txClient;
      };

      it('更新が確定すると RECEIVED_QUOTATION_UPDATED を変更の前後と tx で 1 件記録し、差し替え前のファイルの取り除きより先に呼ぶ', async () => {
        const current = existingQuotation();
        const changedLedger = {
          ...ledgerColumns,
          quoteNumber: 'Q-2026-002',
          adoption: 'ADOPTED',
          distanceKm: 3.5,
          constructionPrice: CONSTRUCTION_PRICE + 1000,
        };
        const txClient = setupUpdateTx(current, {
          ...current,
          ...changedLedger,
          name: '変更後の受領見積書',
          submittedAt: new Date('2026-02-01T00:00:00.000Z'),
          filePath: 'quotations/er-001/rq-audit/新見積書.pdf',
          fileName: '新見積書.pdf',
          netAmount: NET_AMOUNT + 1,
          updatedAt: new Date('2026-01-23T01:00:00Z'),
        });

        await service.update(
          'rq-audit',
          {
            name: '変更後の受領見積書',
            submittedAt: new Date('2026-02-01T00:00:00.000Z'),
            netAmount: NET_AMOUNT + 1,
            file: replacementFile,
            lineItems: [{ name: '秘匿の明細C', sortOrder: 0, quantity: 1, unitPrice: UNIT_PRICE }],
            quoteNumber: 'Q-2026-002',
            adoption: 'ADOPTED',
            distanceKm: 3.5,
            constructionPrice: CONSTRUCTION_PRICE + 1000,
          },
          expectedUpdatedAt,
          ACTOR_ID
        );

        expect(mockAuditLogService.createLog).toHaveBeenCalledTimes(1);
        const [input, tx] = mockAuditLogService.createLog.mock.calls[0]!;
        expect(input).toEqual({
          action: 'RECEIVED_QUOTATION_UPDATED',
          actorId: ACTOR_ID,
          targetType: 'ReceivedQuotation',
          targetId: 'rq-audit',
          before: {
            name: '変更前の受領見積書',
            submittedAt: '2026-01-23T00:00:00.000Z',
            fileName: '旧見積書.pdf',
            ...ledgerAuditOf(ledgerColumns),
          },
          after: {
            name: '変更後の受領見積書',
            submittedAt: '2026-02-01T00:00:00.000Z',
            fileName: '新見積書.pdf',
            ...ledgerAuditOf(changedLedger),
            constructionPriceChanged: true,
            confirmedAmountChanged: false,
          },
        });
        expect(tx).toBe(txClient);
        expectNoConfidentialValues(input);
        expect(JSON.stringify(input)).not.toContain(String(NET_AMOUNT + 1));
        expect(JSON.stringify(input)).not.toContain(String(CONSTRUCTION_PRICE + 1000));
        expect(mockStorageProvider.delete).toHaveBeenCalledWith(STORED_FILE_PATH);
        expect(mockAuditLogService.createLog.mock.invocationCallOrder[0]!).toBeLessThan(
          vi.mocked(mockStorageProvider.delete).mock.invocationCallOrder[0]!
        );
      });

      it('記録が失敗すると更新は例外で終わり、差し替え前のファイルを取り除かない', async () => {
        const current = existingQuotation();
        setupUpdateTx(current, { ...current, fileName: '新見積書.pdf' });
        mockAuditLogService.createLog.mockRejectedValue(new Error('監査ログの記録の失敗'));

        await expect(
          service.update('rq-audit', { file: replacementFile }, expectedUpdatedAt, ACTOR_ID)
        ).rejects.toThrow('監査ログの記録の失敗');

        expect(mockAuditLogService.createLog).toHaveBeenCalledTimes(1);
        expect(mockStorageProvider.delete).not.toHaveBeenCalledWith(current.filePath);
        // 確定しなかった差し替えで送ったファイルだけを取り除く（Requirement 14.8、タスク127.1）
        expect(vi.mocked(mockStorageProvider.delete).mock.calls).toEqual(
          vi.mocked(mockStorageProvider.upload).mock.calls.map((call) => [call[0]])
        );
      });

      it('受領見積書が無い更新と楽観的排他制御の競合は記録しない', async () => {
        setupUpdateTx(existingQuotation({ deletedAt: new Date() }), existingQuotation());
        await expect(
          service.update('rq-audit', { name: '不在' }, expectedUpdatedAt, ACTOR_ID)
        ).rejects.toThrow(ReceivedQuotationNotFoundError);

        setupUpdateTx(
          existingQuotation({ updatedAt: new Date('2026-01-23T05:00:00Z') }),
          existingQuotation()
        );
        await expect(
          service.update('rq-audit', { name: '競合' }, expectedUpdatedAt, ACTOR_ID)
        ).rejects.toThrow(ReceivedQuotationConflictError);

        expect(mockAuditLogService.createLog).not.toHaveBeenCalled();
      });
    });

    describe('delete', () => {
      const expectedUpdatedAt = new Date('2026-01-23T00:00:00Z');

      const setupDeleteTx = (current: Record<string, unknown>) => {
        const txClient = {
          $executeRaw: vi.fn().mockResolvedValue(1),
          receivedQuotation: {
            findMany: vi.fn().mockResolvedValue([]),
            findUnique: vi.fn().mockResolvedValue(current),
            update: vi.fn().mockResolvedValue({ ...current, deletedAt: new Date() }),
          },
        };
        vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) =>
          fn(txClient as unknown as PrismaClient)
        );
        return txClient;
      };

      it('論理削除が確定すると RECEIVED_QUOTATION_DELETED を変更の前と tx で 1 件記録し、論理削除の更新の後に呼ぶ', async () => {
        const txClient = setupDeleteTx(existingQuotation());

        await service.delete('rq-audit', expectedUpdatedAt, ACTOR_ID);

        expect(mockAuditLogService.createLog).toHaveBeenCalledTimes(1);
        const [input, tx] = mockAuditLogService.createLog.mock.calls[0]!;
        expect(input).toEqual({
          action: 'RECEIVED_QUOTATION_DELETED',
          actorId: ACTOR_ID,
          targetType: 'ReceivedQuotation',
          targetId: 'rq-audit',
          before: {
            estimateRequestId: 'er-001',
            name: '変更前の受領見積書',
            submittedAt: '2026-01-23T00:00:00.000Z',
            fileName: '旧見積書.pdf',
            ...ledgerAuditOf(ledgerColumns),
          },
          after: null,
        });
        expect(tx).toBe(txClient);
        expectNoConfidentialValues(input);
        expect(txClient.receivedQuotation.update.mock.invocationCallOrder[0]!).toBeLessThan(
          mockAuditLogService.createLog.mock.invocationCallOrder[0]!
        );
      });

      it('受領見積書が無い論理削除と楽観的排他制御の競合は記録しない', async () => {
        setupDeleteTx(existingQuotation({ deletedAt: new Date() }));
        await expect(service.delete('rq-audit', expectedUpdatedAt, ACTOR_ID)).rejects.toThrow(
          ReceivedQuotationNotFoundError
        );

        setupDeleteTx(existingQuotation({ updatedAt: new Date('2026-01-23T05:00:00Z') }));
        await expect(service.delete('rq-audit', expectedUpdatedAt, ACTOR_ID)).rejects.toThrow(
          ReceivedQuotationConflictError
        );

        expect(mockAuditLogService.createLog).not.toHaveBeenCalled();
      });
    });
  });

  describe('金額の保持・別途を除く合計・台帳の項目・読取の確認の保存（タスク113.3）', () => {
    const OTHER_USER_ID = 'user-other-001';
    const CONFIRMED_AT = new Date('2026-10-01T09:00:00.000Z');
    const expectedUpdatedAt = new Date('2026-11-01T01:00:00.000Z');

    /** 保存済みの受領見積書の行（DB の列をすべて持つ） */
    const storedQuotation = (overrides: Record<string, unknown> = {}) => ({
      id: 'rq-ledger',
      estimateRequestId: 'er-001',
      projectId: 'project-001',
      vendorName: '協力業者A',
      tradingPartnerId: 'tp-001',
      name: '台帳の受領見積書',
      submittedAt: new Date('2026-11-01T00:00:00.000Z'),
      filePath: null,
      fileName: null,
      fileMimeType: null,
      fileSize: null,
      fileSha256: null,
      netAmount: null,
      quoteNumber: null,
      overallConditions: null,
      siteLocation: null,
      constructionKind: null,
      useType: null,
      constructionPrice: null,
      workConditions: null,
      distanceKm: null,
      adoption: 'UNKNOWN',
      confirmedAmount: null,
      readingStatus: 'UNCONFIRMED',
      readingConfirmedById: null,
      readingConfirmedAt: null,
      quoteDiscriminator: '',
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      updatedAt: expectedUpdatedAt,
      deletedAt: null,
      ...overrides,
    });

    /** 保存済みの明細行の行（DB の列をすべて持つ） */
    const storedLine = (overrides: Record<string, unknown> = {}) => ({
      id: 'li-stored',
      receivedQuotationId: 'rq-ledger',
      sortOrder: 0,
      customCategory: null,
      workType: null,
      name: '既存の明細',
      specification: null,
      unit: '式',
      quantity: 1,
      unitPrice: 50000,
      amount: 50000,
      remarks: null,
      category: 'DIRECT',
      condition: null,
      conversionQuantity: null,
      conversionUnit: null,
      conversionUnitPrice: null,
      conversionBasis: null,
      classificationKey: null,
      quantityRowKey: null,
      isReference: false,
      referenceReason: null,
      ...overrides,
    });

    /** 見積依頼の文脈の作成の tx。create は書き込んだ data をそのまま返す（往復の写し） */
    const setupCreateTx = () => {
      const txClient = {
        $executeRaw: vi.fn().mockResolvedValue(1),
        estimateRequest: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'er-001',
            deletedAt: null,
            projectId: 'project-001',
            tradingPartnerId: 'tp-001',
            tradingPartner: { name: '協力業者A' },
          }),
        },
        receivedQuotation: {
          findMany: vi.fn().mockResolvedValue([]),
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            ...storedQuotation(),
            ...data,
            lineItems: [],
          })),
          update: vi.fn(),
        },
        receivedQuotationLineItem: {
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };
      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) =>
        fn(txClient as unknown as PrismaClient)
      );
      return txClient;
    };

    /** 更新の tx。update は保存前の行に書き込んだ data を重ねて返す */
    const setupUpdateTx = (
      current: Record<string, unknown>,
      currentLines: Array<Record<string, unknown>> = []
    ) => {
      const txClient = {
        $executeRaw: vi.fn().mockResolvedValue(1),
        receivedQuotation: {
          findMany: vi.fn().mockResolvedValue([]),
          findUnique: vi.fn().mockResolvedValue(current),
          update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            ...current,
            ...data,
            lineItems: [],
          })),
        },
        receivedQuotationLineItem: {
          findMany: vi.fn().mockResolvedValue(currentLines),
          deleteMany: vi.fn().mockResolvedValue({ count: currentLines.length }),
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };
      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) =>
        fn(txClient as unknown as PrismaClient)
      );
      return txClient;
    };

    const createWithLines = (
      lineItems: Parameters<ReceivedQuotationService['create']>[1]['lineItems'],
      extra: Record<string, unknown> = {}
    ) =>
      service.create(
        { kind: 'estimateRequest', estimateRequestId: 'er-001' },
        {
          origin: SCREEN_ORIGIN,
          name: '台帳の受領見積書',
          submittedAt: new Date('2026-11-01T00:00:00.000Z'),
          lineItems,
          ...extra,
        },
        ACTOR_ID
      );

    describe('金額の保持と算出（D5）', () => {
      it('送られた金額は数量×単価と違っても保持し、金額が無い行だけ数量×単価を小数第1位で四捨五入して求める', async () => {
        const txClient = setupCreateTx();

        const { quotation: result } = await createWithLines([
          { name: '保持', sortOrder: 0, quantity: 10, unitPrice: 1000, amount: 9800 },
          { name: '算出', sortOrder: 1, quantity: 1.5, unitPrice: 1001, amount: null },
          { name: '算出の切り上げ', sortOrder: 2, quantity: 2, unitPrice: 0.25 },
          { name: '数量なし', sortOrder: 3, quantity: null, unitPrice: 100, amount: null },
          { name: '単価なしの直接入力', sortOrder: 4, quantity: 3, unitPrice: null, amount: 700 },
          { name: '0 円も保持', sortOrder: 5, quantity: 2, unitPrice: 300, amount: 0 },
        ]);

        const saved = txClient.receivedQuotationLineItem.createMany.mock.calls[0]![0]
          .data as Array<{
          amount: number | null;
        }>;
        expect(saved.map((line) => line.amount)).toEqual([9800, 1502, 1, null, 700, 0]);
        expect(result.lineItems.map((line) => line.amount)).toEqual([9800, 1502, 1, null, 700, 0]);
      });

      it('更新でも送られた金額を保持し、金額が無い行だけ求める', async () => {
        const txClient = setupUpdateTx(storedQuotation());

        await service.update(
          'rq-ledger',
          {
            lineItems: [
              { name: '保持', sortOrder: 0, quantity: 4, unitPrice: 2500, amount: 9999 },
              { name: '算出', sortOrder: 1, quantity: 3, unitPrice: 333.5, amount: null },
            ],
          },
          expectedUpdatedAt,
          ACTOR_ID
        );

        const saved = txClient.receivedQuotationLineItem.createMany.mock.calls[0]![0]
          .data as Array<{
          amount: number | null;
        }>;
        expect(saved.map((line) => line.amount)).toEqual([9999, 1001]);
      });
    });

    describe('合計（45.5）と区分の既定（45.3）', () => {
      it('合計は区分が別途の行を除き、値引きは負の金額として足し込む', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          storedQuotation({
            lineItems: [
              storedLine({ id: 'li-1', sortOrder: 0, amount: 100000, category: 'DIRECT' }),
              storedLine({ id: 'li-2', sortOrder: 1, amount: 8000, category: 'OVERHEAD' }),
              storedLine({ id: 'li-3', sortOrder: 2, amount: 300000, category: 'EXCLUDED' }),
              storedLine({ id: 'li-4', sortOrder: 3, amount: -5000, category: 'DISCOUNT' }),
            ],
          }) as never
        );

        const result = await service.findById('rq-ledger');

        expect(result!.totalAmount).toBe(103000);
      });

      it('金額を持つ行が別途だけなら、合計は null になる', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          storedQuotation({
            lineItems: [
              storedLine({ id: 'li-1', amount: 300000, category: 'EXCLUDED' }),
              storedLine({ id: 'li-2', sortOrder: 1, amount: null, category: 'DIRECT' }),
            ],
          }) as never
        );

        const result = await service.findById('rq-ledger');

        expect(result!.totalAmount).toBeNull();
      });

      it('作成の結果の合計も別途の行を除く', async () => {
        setupCreateTx();

        const { quotation: result } = await createWithLines([
          { name: '直接', sortOrder: 0, quantity: 1, unitPrice: 1000, amount: 1000 },
          { name: '別途', sortOrder: 1, amount: 50000, category: 'EXCLUDED' },
        ]);

        expect(result.totalAmount).toBe(1000);
      });

      /**
       * @requirement estimate-request/REQ-45.15: The システム shall 区分が端数調整の明細行の金額を、構造化データ入力エリアの合計金額（受入基準5）に含める
       */
      it('合計は区分が端数調整の行を正も負も足し込み、別途の行は除く（45.15）', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          storedQuotation({
            lineItems: [
              storedLine({ id: 'li-1', sortOrder: 0, amount: 100000, category: 'DIRECT' }),
              storedLine({ id: 'li-2', sortOrder: 1, amount: 300000, category: 'EXCLUDED' }),
              storedLine({ id: 'li-3', sortOrder: 2, amount: 12, category: 'ROUNDING' }),
              storedLine({ id: 'li-4', sortOrder: 3, amount: -512, category: 'ROUNDING' }),
            ],
          }) as never
        );

        const result = await service.findById('rq-ledger');

        expect(result!.totalAmount).toBe(100000 + 12 - 512);
        expect(result!.lineItems.map((line) => line.category)).toEqual([
          'DIRECT',
          'EXCLUDED',
          'ROUNDING',
          'ROUNDING',
        ]);
      });

      it('作成の結果の合計も端数調整の行を含み、別途の行を除き、区分を ROUNDING のまま保存する（45.15）', async () => {
        const txClient = setupCreateTx();

        const { quotation: result } = await createWithLines([
          { name: '直接', sortOrder: 0, quantity: 1, unitPrice: 1000, amount: 1000 },
          { name: '別途', sortOrder: 1, amount: 50000, category: 'EXCLUDED' },
          { name: '端数調整', sortOrder: 2, amount: -3, category: 'ROUNDING' },
        ]);

        const saved = txClient.receivedQuotationLineItem.createMany.mock.calls[0]![0]
          .data as Array<{
          category: string;
          amount: number | null;
        }>;
        expect(saved[2]).toMatchObject({ category: 'ROUNDING', amount: -3 });
        expect(result.totalAmount).toBe(997);
      });

      it('区分の入力が無い明細行は直接工事として保存して返す', async () => {
        const txClient = setupCreateTx();

        const { quotation: result } = await createWithLines([
          { name: '区分なし', sortOrder: 0, quantity: 1, unitPrice: 1000 },
        ]);

        const saved = txClient.receivedQuotationLineItem.createMany.mock.calls[0]![0]
          .data as Array<{
          category: string;
        }>;
        expect(saved[0]!.category).toBe('DIRECT');
        expect(result.lineItems[0]!.category).toBe('DIRECT');
      });
    });

    describe('台帳の項目と明細行の新しい欄の保存', () => {
      const ledgerInput = {
        quoteNumber: 'Q-2026-077',
        overallConditions: '足場・養生は別途',
        siteLocation: '川崎市',
        constructionKind: 'NEW_CONSTRUCTION' as const,
        useType: '共同住宅',
        constructionPrice: 45_000_000,
        workConditions: '居ながら',
        distanceKm: 18.4,
        adoption: 'ADOPTED' as const,
        confirmedAmount: 44_500_000,
        quoteDiscriminator: '別途工事分',
      };

      it('作成は台帳の項目（見積の区別を含む）を保存し、結果に返す', async () => {
        const txClient = setupCreateTx();

        const { quotation: result } = await createWithLines(
          [{ name: '明細', sortOrder: 0, quantity: 1, unitPrice: 1000 }],
          ledgerInput
        );

        const data = txClient.receivedQuotation.create.mock.calls[0]![0].data;
        expect(data).toMatchObject(ledgerInput);
        expect(result).toMatchObject({
          ...ledgerInput,
          vendorName: '協力業者A',
          tradingPartnerId: 'tp-001',
          readingStatus: 'UNCONFIRMED',
          readingConfirmedById: null,
          readingConfirmedAt: null,
        });
      });

      it('見積の区別を送らない作成は、空の区別で保存する', async () => {
        const txClient = setupCreateTx();

        const { quotation: result } = await createWithLines([
          { name: '明細', sortOrder: 0, amount: 100 },
        ]);

        expect(txClient.receivedQuotation.create.mock.calls[0]![0].data.quoteDiscriminator).toBe(
          ''
        );
        expect(result.quoteDiscriminator).toBe('');
      });

      it('明細行の区分・条件・換算（4 列）・分類キー・数量表の行のキー・参考の印と理由を保存し、結果に返す', async () => {
        const txClient = setupCreateTx();

        const { quotation: result } = await createWithLines([
          {
            name: '仮設足場',
            sortOrder: 0,
            unit: '式',
            quantity: 1,
            unitPrice: 240000,
            category: 'OVERHEAD',
            condition: '夜間',
            conversion: { quantity: 120, unit: 'm2', unitPrice: 2000, basis: '外周 40m × 高さ 3m' },
            classificationKey: 'K-01',
            quantityRowKey: 'sheet1/row12',
            isReference: true,
            referenceReason: '数量の根拠が不明',
          },
          { name: '換算なし', sortOrder: 1, amount: 500, conversion: null },
        ]);

        const saved = txClient.receivedQuotationLineItem.createMany.mock.calls[0]![0].data;
        expect(saved[0]).toMatchObject({
          category: 'OVERHEAD',
          condition: '夜間',
          conversionQuantity: 120,
          conversionUnit: 'm2',
          conversionUnitPrice: 2000,
          conversionBasis: '外周 40m × 高さ 3m',
          classificationKey: 'K-01',
          quantityRowKey: 'sheet1/row12',
          isReference: true,
          referenceReason: '数量の根拠が不明',
        });
        expect(saved[1]).toMatchObject({
          category: 'DIRECT',
          condition: null,
          conversionQuantity: null,
          conversionUnit: null,
          conversionUnitPrice: null,
          conversionBasis: null,
          classificationKey: null,
          quantityRowKey: null,
          isReference: false,
          referenceReason: null,
        });
        expect(result.lineItems[0]).toMatchObject({
          category: 'OVERHEAD',
          condition: '夜間',
          conversion: { quantity: 120, unit: 'm2', unitPrice: 2000, basis: '外周 40m × 高さ 3m' },
          classificationKey: 'K-01',
          quantityRowKey: 'sheet1/row12',
          isReference: true,
          referenceReason: '数量の根拠が不明',
        });
        expect(result.lineItems[1]!.conversion).toBeNull();
      });

      it('取得は保存された換算の 4 列を換算の形にまとめて返す', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          storedQuotation({
            lineItems: [
              storedLine({
                conversionQuantity: 12.5,
                conversionUnit: 'm',
                conversionUnitPrice: 4000,
                conversionBasis: '延長',
              }),
            ],
          }) as never
        );

        const result = await service.findById('rq-ledger');

        expect(result!.lineItems[0]!.conversion).toEqual({
          quantity: 12.5,
          unit: 'm',
          unitPrice: 4000,
          basis: '延長',
        });
      });

      it('更新は送られた台帳の項目だけを書き換え、送られない項目に触れず、null で消す', async () => {
        const txClient = setupUpdateTx(
          storedQuotation({ quoteNumber: 'Q-OLD', siteLocation: '横浜市', useType: '店舗' })
        );

        await service.update(
          'rq-ledger',
          { quoteNumber: 'Q-NEW', siteLocation: null, quoteDiscriminator: '第3案' },
          expectedUpdatedAt,
          ACTOR_ID
        );

        const data = txClient.receivedQuotation.update.mock.calls[0]![0].data;
        expect(data).toMatchObject({
          quoteNumber: 'Q-NEW',
          siteLocation: null,
          quoteDiscriminator: '第3案',
        });
        expect(data).not.toHaveProperty('useType');
        expect(data).not.toHaveProperty('constructionPrice');
        expect(data).not.toHaveProperty('adoption');
      });
    });

    describe('読取の確認の遷移（D9）', () => {
      const confirmedQuotation = (overrides: Record<string, unknown> = {}) =>
        storedQuotation({
          readingStatus: 'CONFIRMED',
          readingConfirmedById: OTHER_USER_ID,
          readingConfirmedAt: CONFIRMED_AT,
          netAmount: 50000,
          filePath: 'quotations/er-001/rq-ledger/見積書.pdf',
          fileName: '見積書.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 1000,
          ...overrides,
        });
      /** 保存済みの明細行と同じ内容の入力 */
      const sameLineInput = {
        name: '既存の明細',
        sortOrder: 0,
        unit: '式',
        quantity: 1,
        unitPrice: 50000,
        amount: 50000,
      };

      it('作成で確認済みを送ると、操作した利用者と今の日時を確認者・日時として記録する', async () => {
        const txClient = setupCreateTx();
        const before = Date.now();

        const { quotation: result } = await createWithLines(
          [{ name: '明細', sortOrder: 0, amount: 100 }],
          {
            readingStatus: 'CONFIRMED',
          }
        );

        const data = txClient.receivedQuotation.create.mock.calls[0]![0].data;
        expect(data.readingStatus).toBe('CONFIRMED');
        expect(data.readingConfirmedById).toBe(ACTOR_ID);
        const at = (data.readingConfirmedAt as Date).getTime();
        expect(at).toBeGreaterThanOrEqual(before);
        expect(at).toBeLessThanOrEqual(Date.now());
        expect(result.readingConfirmedById).toBe(ACTOR_ID);
      });

      it('未確認から確認済みにする更新は、操作した利用者と今の日時を記録する', async () => {
        const txClient = setupUpdateTx(storedQuotation());
        const before = Date.now();

        await service.update(
          'rq-ledger',
          { readingStatus: 'CONFIRMED' },
          expectedUpdatedAt,
          ACTOR_ID
        );

        const data = txClient.receivedQuotation.update.mock.calls[0]![0].data;
        expect(data.readingStatus).toBe('CONFIRMED');
        expect(data.readingConfirmedById).toBe(ACTOR_ID);
        const at = (data.readingConfirmedAt as Date).getTime();
        expect(at).toBeGreaterThanOrEqual(before);
        expect(at).toBeLessThanOrEqual(Date.now());
      });

      it('確認済みの受領見積書の明細行・NET 金額・ファイルのどれかが変わると、確認済みを送っても未確認に戻し確認者と日時を消す', async () => {
        const cases: Array<{ label: string; input: Record<string, unknown> }> = [
          {
            label: '明細行の単価',
            input: { lineItems: [{ ...sameLineInput, unitPrice: 49000, amount: 49000 }] },
          },
          {
            label: '明細行の区分',
            input: { lineItems: [{ ...sameLineInput, category: 'OVERHEAD' }] },
          },
          {
            label: '明細行の参考の印',
            input: { lineItems: [{ ...sameLineInput, isReference: true }] },
          },
          {
            label: '明細行の数',
            input: { lineItems: [sameLineInput, { ...sameLineInput, sortOrder: 1 }] },
          },
          { label: 'NET 金額', input: { netAmount: 48000 } },
          {
            label: 'ファイルの差し替え',
            input: {
              file: {
                buffer: Buffer.from('PDF'),
                originalName: '差し替え.pdf',
                mimeType: 'application/pdf',
                size: 10,
              },
            },
          },
          { label: 'ファイルの削除', input: { removeFile: true } },
        ];

        for (const { label, input } of cases) {
          const txClient = setupUpdateTx(confirmedQuotation(), [storedLine()]);

          await service.update(
            'rq-ledger',
            { ...input, readingStatus: 'CONFIRMED' },
            expectedUpdatedAt,
            ACTOR_ID
          );

          const data = txClient.receivedQuotation.update.mock.calls[0]![0].data;
          expect({ label, status: data.readingStatus }).toEqual({ label, status: 'UNCONFIRMED' });
          expect({ label, by: data.readingConfirmedById }).toEqual({ label, by: null });
          expect({ label, at: data.readingConfirmedAt }).toEqual({ label, at: null });
        }
      });

      it('明細行の並び順が入れ替わっただけでも、確認済みを未確認に戻す', async () => {
        const first = storedLine({ id: 'li-a', sortOrder: 0, name: '明細A' });
        const second = storedLine({ id: 'li-b', sortOrder: 1, name: '明細B' });
        const txClient = setupUpdateTx(confirmedQuotation(), [first, second]);

        await service.update(
          'rq-ledger',
          {
            lineItems: [
              { ...sameLineInput, name: '明細B', sortOrder: 0 },
              { ...sameLineInput, name: '明細A', sortOrder: 1 },
            ],
          },
          expectedUpdatedAt,
          ACTOR_ID
        );

        const data = txClient.receivedQuotation.update.mock.calls[0]![0].data;
        expect(data.readingStatus).toBe('UNCONFIRMED');
        expect(data.readingConfirmedById).toBeNull();
      });

      it('確認済みの受領見積書に同じ明細行・同じ NET 金額を送り直すだけなら、確認済みと確認者・日時を保つ', async () => {
        const txClient = setupUpdateTx(confirmedQuotation(), [storedLine()]);

        await service.update(
          'rq-ledger',
          {
            name: '名前だけ変える',
            netAmount: 50000,
            lineItems: [sameLineInput],
            readingStatus: 'CONFIRMED',
          },
          expectedUpdatedAt,
          ACTOR_ID
        );

        const data = txClient.receivedQuotation.update.mock.calls[0]![0].data;
        expect(data.readingStatus ?? 'CONFIRMED').toBe('CONFIRMED');
        expect(data).not.toHaveProperty('readingConfirmedById');
        expect(data).not.toHaveProperty('readingConfirmedAt');
      });

      it('確認済みの受領見積書の名前だけを変え、読取の確認を送らない更新は、確認に触れない', async () => {
        const txClient = setupUpdateTx(confirmedQuotation(), [storedLine()]);

        await service.update('rq-ledger', { name: '名前だけ' }, expectedUpdatedAt, ACTOR_ID);

        const data = txClient.receivedQuotation.update.mock.calls[0]![0].data;
        expect(data).not.toHaveProperty('readingStatus');
        expect(data).not.toHaveProperty('readingConfirmedById');
        expect(data).not.toHaveProperty('readingConfirmedAt');
      });

      it('未確認を送る更新は、確認者と日時を消す', async () => {
        const txClient = setupUpdateTx(confirmedQuotation(), [storedLine()]);

        await service.update(
          'rq-ledger',
          { readingStatus: 'UNCONFIRMED' },
          expectedUpdatedAt,
          ACTOR_ID
        );

        const data = txClient.receivedQuotation.update.mock.calls[0]![0].data;
        expect(data.readingStatus).toBe('UNCONFIRMED');
        expect(data.readingConfirmedById).toBeNull();
        expect(data.readingConfirmedAt).toBeNull();
      });
    });

    /**
     * 確認者の表示名の応答（46.7。タスク117.4）。応答に確認者の ID と利用者の表示名を足す。
     * 監査ログの中身は変えない（D10。確認者と日時は入れない）
     */
    describe('確認者の表示名の応答（タスク117.4）', () => {
      const CONFIRMER = { id: OTHER_USER_ID, displayName: '確認 花子' };
      const confirmedRow = (overrides: Record<string, unknown> = {}) =>
        storedQuotation({
          readingStatus: 'CONFIRMED',
          readingConfirmedById: OTHER_USER_ID,
          readingConfirmedAt: CONFIRMED_AT,
          readingConfirmedBy: CONFIRMER,
          lineItems: [],
          ...overrides,
        });
      const confirmerInclude = {
        readingConfirmedBy: { select: { id: true, displayName: true } },
      };

      it('詳細の取得は確認者の利用者の ID と表示名を読み、応答に入れる', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          confirmedRow() as never
        );

        const result = await service.findById('rq-ledger');

        expect(mockPrisma.receivedQuotation.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({ include: expect.objectContaining(confirmerInclude) })
        );
        expect(result!.readingConfirmedBy).toEqual(CONFIRMER);
      });

      it('確認者のいない受領見積書（未確認・確認者の利用者が消えたもの）は確認者を null で返す', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          storedQuotation({ readingConfirmedBy: null, lineItems: [] }) as never
        );

        const result = await service.findById('rq-ledger');

        expect(result!.readingConfirmedBy).toBeNull();
      });

      it('見積依頼の配下と案件の配下の一覧も確認者の表示名を返す', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findMany).mockResolvedValue([
          confirmedRow(),
        ] as never);

        const byRequest = await service.findByEstimateRequestId('er-001');
        const byProject = await service.findByProjectId('project-001', { include: 'all' });

        for (const call of vi.mocked(mockPrisma.receivedQuotation.findMany).mock.calls) {
          expect(call[0]).toEqual(
            expect.objectContaining({ include: expect.objectContaining(confirmerInclude) })
          );
        }
        expect(byRequest[0]!.readingConfirmedBy).toEqual(CONFIRMER);
        expect(byProject[0]!.readingConfirmedBy).toEqual(CONFIRMER);
      });

      it('作成と更新の応答も確認者の表示名を返し、監査ログの中身に確認者を入れない', async () => {
        const createTx = setupCreateTx();
        createTx.receivedQuotation.create.mockImplementation(
          async ({ data }: { data: Record<string, unknown> }) => ({
            ...storedQuotation(),
            ...data,
            readingConfirmedBy: { id: ACTOR_ID, displayName: '操作 太郎' },
            lineItems: [],
          })
        );
        const { quotation: created } = await createWithLines(
          [{ name: '明細', sortOrder: 0, amount: 100 }],
          { readingStatus: 'CONFIRMED' }
        );
        expect(createTx.receivedQuotation.create.mock.calls[0]![0]).toEqual(
          expect.objectContaining({ include: expect.objectContaining(confirmerInclude) })
        );
        expect(created.readingConfirmedBy).toEqual({ id: ACTOR_ID, displayName: '操作 太郎' });

        const updateTx = setupUpdateTx(confirmedRow());
        updateTx.receivedQuotation.update.mockImplementation(
          async ({ data }: { data: Record<string, unknown> }) => ({
            ...confirmedRow(),
            ...data,
            lineItems: [],
          })
        );
        const { quotation: updated } = await service.update(
          'rq-ledger',
          { quoteNumber: 'Q-1' },
          expectedUpdatedAt,
          ACTOR_ID
        );
        expect(updateTx.receivedQuotation.update.mock.calls[0]![0]).toEqual(
          expect.objectContaining({ include: expect.objectContaining(confirmerInclude) })
        );
        expect(updated.readingConfirmedBy).toEqual(CONFIRMER);

        const logged = JSON.stringify(mockAuditLogService.createLog.mock.calls.map((c) => c[0]));
        expect(logged).not.toContain('readingConfirmedBy');
        expect(logged).not.toContain('確認 花子');
        expect(logged).not.toContain('操作 太郎');
      });
    });

    /**
     * 読取の確認の経路と作成の入口（design の「Requirements 45.14〜45.16・46.12〜46.21・48.9〜48.11」の章の
     * D13・D15・D16・D22、タスク123.2）
     */
    describe('読取の確認の経路と作成の入口（D13・D15・D16・D22）', () => {
      const pdfFile = () => ({
        buffer: Buffer.from('%PDF-1.4 archibench'),
        originalName: '見積書.pdf',
        mimeType: 'application/pdf',
        size: 19,
      });
      const createFrom = (
        origin: Parameters<ReceivedQuotationService['create']>[1]['origin'],
        extra: Partial<Parameters<ReceivedQuotationService['create']>[1]> = {}
      ) =>
        service.create(
          { kind: 'estimateRequest', estimateRequestId: 'er-001' },
          {
            name: '台帳の受領見積書',
            submittedAt: new Date('2026-11-01T00:00:00.000Z'),
            lineItems: [{ name: '明細', sortOrder: 0, amount: 100 }],
            origin,
            ...extra,
          },
          ACTOR_ID
        );
      const createdData = (txClient: ReturnType<typeof setupCreateTx>) =>
        txClient.receivedQuotation.create.mock.calls[0]![0].data;

      /**
       * @requirement estimate-request/REQ-46.13
       */
      it('画面の入口で確認済みを送って作ると、経路を画面として書く', async () => {
        const txClient = setupCreateTx();

        await createFrom({ kind: 'screen' }, { readingStatus: 'CONFIRMED' });

        expect(createdData(txClient)).toMatchObject({
          readingStatus: 'CONFIRMED',
          readingConfirmedById: ACTOR_ID,
          readingConfirmationRoute: 'SCREEN',
        });
      });

      /**
       * @requirement estimate-request/REQ-46.12
       */
      it('画面の入口で確認済みを送らずに作ると、経路の列を書かない（列の既定の null のまま）', async () => {
        const txClient = setupCreateTx();

        await createFrom({ kind: 'screen' });

        const data = createdData(txClient);
        expect(data).not.toHaveProperty('readingStatus');
        expect(data.readingConfirmationRoute ?? null).toBeNull();
      });

      /**
       * @requirement estimate-request/REQ-46.13
       * @requirement estimate-request/REQ-46.17
       */
      it('未確認から確認済みにする更新は、経路を画面として書く（更新の入口は画面だけ）', async () => {
        const txClient = setupUpdateTx(storedQuotation());

        await service.update(
          'rq-ledger',
          { readingStatus: 'CONFIRMED' },
          expectedUpdatedAt,
          ACTOR_ID
        );

        expect(txClient.receivedQuotation.update.mock.calls[0]![0].data).toMatchObject({
          readingStatus: 'CONFIRMED',
          readingConfirmedById: ACTOR_ID,
          readingConfirmationRoute: 'SCREEN',
        });
      });

      /**
       * @requirement estimate-request/REQ-46.12
       */
      it('確認済みを送り直す更新は、経路の列を書かない（ArchiBench の経路も追補の前の null も保つ）', async () => {
        for (const route of ['ARCHIBENCH', null]) {
          const txClient = setupUpdateTx(
            storedQuotation({
              readingStatus: 'CONFIRMED',
              readingConfirmedById: OTHER_USER_ID,
              readingConfirmedAt: CONFIRMED_AT,
              readingConfirmationRoute: route,
            })
          );

          await service.update(
            'rq-ledger',
            { readingStatus: 'CONFIRMED', quoteNumber: 'Q-1' },
            expectedUpdatedAt,
            ACTOR_ID
          );

          const data = txClient.receivedQuotation.update.mock.calls[0]![0].data;
          expect(data).not.toHaveProperty('readingConfirmationRoute');
          expect(data).not.toHaveProperty('readingConfirmedById');
          expect(data).not.toHaveProperty('readingConfirmedAt');
        }
      });

      /**
       * @requirement estimate-request/REQ-46.18
       */
      it('確認済みの受領見積書の明細行を変える更新と、未確認を送る更新は、経路を null にする', async () => {
        const confirmed = () =>
          storedQuotation({
            readingStatus: 'CONFIRMED',
            readingConfirmedById: OTHER_USER_ID,
            readingConfirmedAt: CONFIRMED_AT,
            readingConfirmationRoute: 'ARCHIBENCH',
          });
        const inputs: Array<Parameters<ReceivedQuotationService['update']>[1]> = [
          {
            readingStatus: 'CONFIRMED',
            lineItems: [{ name: '直した明細', sortOrder: 0, amount: 49000 }],
          },
          { readingStatus: 'UNCONFIRMED' },
        ];

        for (const input of inputs) {
          const txClient = setupUpdateTx(confirmed(), [storedLine()]);

          await service.update('rq-ledger', input, expectedUpdatedAt, ACTOR_ID);

          expect(txClient.receivedQuotation.update.mock.calls[0]![0].data).toMatchObject({
            readingStatus: 'UNCONFIRMED',
            readingConfirmedById: null,
            readingConfirmedAt: null,
            readingConfirmationRoute: null,
          });
        }
      });

      /**
       * @requirement estimate-request/REQ-46.15
       */
      it('ArchiBench の入口で確認済みと確認の日時を送って作ると、確認者を操作した利用者、日時を送られた値、経路を ArchiBench として書く', async () => {
        const txClient = setupCreateTx();
        const sentAt = new Date(Date.now() - 60 * 60 * 1000);

        await createFrom(
          { kind: 'archibench', readingConfirmedAt: sentAt, externalClientId: 'client-001' },
          { readingStatus: 'CONFIRMED' }
        );

        const data = createdData(txClient);
        expect(data).toMatchObject({
          readingStatus: 'CONFIRMED',
          readingConfirmedById: ACTOR_ID,
          readingConfirmationRoute: 'ARCHIBENCH',
        });
        expect((data.readingConfirmedAt as Date).getTime()).toBe(sentAt.getTime());
      });

      /**
       * @requirement estimate-request/REQ-46.15
       * @requirement estimate-request/REQ-46.16
       */
      it('ArchiBench の入口の確認の日時が受け付けた時刻ちょうどなら通す（拒むのは受け付けた時刻より後だけ）', async () => {
        vi.useFakeTimers();
        try {
          const acceptedAt = new Date('2026-11-21T03:00:00.000Z');
          vi.setSystemTime(acceptedAt);
          const txClient = setupCreateTx();

          await createFrom(
            {
              kind: 'archibench',
              readingConfirmedAt: new Date(acceptedAt.getTime()),
              externalClientId: 'client-001',
            },
            { readingStatus: 'CONFIRMED' }
          );

          expect(createdData(txClient)).toMatchObject({
            readingConfirmedAt: acceptedAt,
            readingConfirmationRoute: 'ARCHIBENCH',
          });
        } finally {
          vi.useRealTimers();
        }
      });

      /**
       * @requirement estimate-request/REQ-46.16
       */
      it('ArchiBench の入口で確認済みを送り、確認の日時が欠けるか受け付けた時刻より後なら、確認の日時の誤りで拒み、何も書かない', async () => {
        vi.useFakeTimers();
        try {
          const acceptedAt = new Date('2026-11-21T03:00:00.000Z');
          vi.setSystemTime(acceptedAt);
          const invalidTimes: Array<{ label: string; readingConfirmedAt: Date | null }> = [
            { label: '欠け', readingConfirmedAt: null },
            { label: '1 ミリ秒後', readingConfirmedAt: new Date(acceptedAt.getTime() + 1) },
            { label: '翌日', readingConfirmedAt: new Date('2026-11-22T03:00:00.000Z') },
            { label: '日時として読めない値', readingConfirmedAt: new Date('invalid') },
          ];

          for (const { label, readingConfirmedAt } of invalidTimes) {
            const txClient = setupCreateTx();
            vi.mocked(mockStorageProvider.upload).mockClear();
            mockAuditLogService.createLog.mockClear();

            const error: unknown = await createFrom(
              { kind: 'archibench', readingConfirmedAt, externalClientId: 'client-001' },
              { readingStatus: 'CONFIRMED', file: pdfFile() }
            ).then(
              () => null,
              (thrown: unknown) => thrown
            );

            expect({ label, isError: error instanceof ReadingConfirmedAtInvalidError }).toEqual({
              label,
              isError: true,
            });
            expect(error).toMatchObject({
              statusCode: 400,
              code: 'READING_CONFIRMED_AT_INVALID',
              message: '確認の日時が正しくありません（欠けているか、受け付けた時刻より後です）',
            });
            // 二重登録の判定（勧告ロックと照会）・レコードの作成・明細行の保存・監査・ファイルの送信のどれも行わない
            expect(txClient.$executeRaw).not.toHaveBeenCalled();
            expect(txClient.receivedQuotation.findMany).not.toHaveBeenCalled();
            expect(txClient.receivedQuotation.create).not.toHaveBeenCalled();
            expect(txClient.receivedQuotationLineItem.createMany).not.toHaveBeenCalled();
            expect(mockAuditLogService.createLog).not.toHaveBeenCalled();
            expect(mockStorageProvider.upload).not.toHaveBeenCalled();
          }
        } finally {
          vi.useRealTimers();
        }
      });

      /**
       * @requirement estimate-request/REQ-46.12
       */
      it('ArchiBench の入口で確認済みを送らなければ、確認の日時を読まずに未確認・経路 null で作る', async () => {
        const future = new Date(Date.now() + 24 * 60 * 60 * 1000);
        const cases: Array<Partial<Parameters<ReceivedQuotationService['create']>[1]>> = [
          {},
          { readingStatus: 'UNCONFIRMED' },
        ];

        for (const extra of cases) {
          const txClient = setupCreateTx();

          const { quotation } = await createFrom(
            { kind: 'archibench', readingConfirmedAt: future, externalClientId: 'client-001' },
            extra
          );

          const data = createdData(txClient);
          expect(data.readingStatus ?? 'UNCONFIRMED').toBe('UNCONFIRMED');
          expect(data.readingConfirmedById ?? null).toBeNull();
          expect(data.readingConfirmedAt ?? null).toBeNull();
          expect(data.readingConfirmationRoute ?? null).toBeNull();
          expect(quotation.readingStatus).toBe('UNCONFIRMED');
        }
      });

      it('入口（origin）を DB の列として書かない', async () => {
        const txClient = setupCreateTx();

        await createFrom(
          {
            kind: 'archibench',
            readingConfirmedAt: new Date(Date.now() - 1000),
            externalClientId: 'client-001',
          },
          { readingStatus: 'CONFIRMED' }
        );

        expect(createdData(txClient)).not.toHaveProperty('origin');
      });

      /**
       * @requirement estimate-request/REQ-46.21
       */
      it('監査ログの作成の後・更新の前後・論理削除の前に経路を入れる', async () => {
        setupCreateTx();
        await createFrom(
          {
            kind: 'archibench',
            readingConfirmedAt: new Date(Date.now() - 1000),
            externalClientId: 'client-001',
          },
          { readingStatus: 'CONFIRMED' }
        );
        const [createdLog] = mockAuditLogService.createLog.mock.calls[0]!;
        expect(createdLog.after).toMatchObject({
          readingStatus: 'CONFIRMED',
          readingConfirmationRoute: 'ARCHIBENCH',
        });

        mockAuditLogService.createLog.mockClear();
        const confirmed = storedQuotation({
          readingStatus: 'CONFIRMED',
          readingConfirmedById: OTHER_USER_ID,
          readingConfirmedAt: CONFIRMED_AT,
          readingConfirmationRoute: 'ARCHIBENCH',
        });
        setupUpdateTx(confirmed);
        await service.update(
          'rq-ledger',
          { readingStatus: 'UNCONFIRMED' },
          expectedUpdatedAt,
          ACTOR_ID
        );
        const [updatedLog] = mockAuditLogService.createLog.mock.calls[0]!;
        expect(updatedLog.before).toMatchObject({
          readingStatus: 'CONFIRMED',
          readingConfirmationRoute: 'ARCHIBENCH',
        });
        expect(updatedLog.after).toMatchObject({
          readingStatus: 'UNCONFIRMED',
          readingConfirmationRoute: null,
        });

        mockAuditLogService.createLog.mockClear();
        setupUpdateTx(confirmed);
        await service.delete('rq-ledger', expectedUpdatedAt, ACTOR_ID);
        const [deletedLog] = mockAuditLogService.createLog.mock.calls[0]!;
        expect(deletedLog.before).toMatchObject({ readingConfirmationRoute: 'ARCHIBENCH' });
      });
    });

    describe('監査ログの金額の項目（46.11）', () => {
      it('更新の後に工事価格・確定金額の変更の有無だけを入れ、値を入れない', async () => {
        const current = storedQuotation({ constructionPrice: 30_000_000, confirmedAmount: null });
        setupUpdateTx(current);

        await service.update(
          'rq-ledger',
          { constructionPrice: 30_000_000, confirmedAmount: 29_800_000 },
          expectedUpdatedAt,
          ACTOR_ID
        );

        const [input] = mockAuditLogService.createLog.mock.calls[0]!;
        expect(input.after).toMatchObject({
          constructionPriceChanged: false,
          confirmedAmountChanged: true,
        });
        expect(input.before).not.toHaveProperty('constructionPriceChanged');
        const serialized = JSON.stringify(input);
        expect(serialized).not.toContain('30000000');
        expect(serialized).not.toContain('29800000');
        expect(serialized).not.toContain('"constructionPrice"');
        expect(serialized).not.toContain('"confirmedAmount"');
      });

      it('作成の記録は工事価格・確定金額の値も変更の有無も入れない', async () => {
        setupCreateTx();

        await createWithLines([{ name: '明細', sortOrder: 0, amount: 100 }], {
          constructionPrice: 12_340_000,
          confirmedAmount: 12_000_000,
        });

        const [input] = mockAuditLogService.createLog.mock.calls[0]!;
        const serialized = JSON.stringify(input);
        expect(serialized).not.toContain('12340000');
        expect(serialized).not.toContain('12000000');
        expect(serialized).not.toContain('constructionPrice');
        expect(serialized).not.toContain('confirmedAmount');
      });
    });
  });

  /**
   * 原本の指紋と同じ案件の二重登録（design の Requirements 43-50 の章の D6、タスク113.4）
   *
   * @requirement estimate-request/REQ-48.1
   * @requirement estimate-request/REQ-48.3
   * @requirement estimate-request/REQ-48.4
   * @requirement estimate-request/REQ-48.5
   * @requirement estimate-request/REQ-48.6
   * @requirement estimate-request/REQ-48.7
   */
  describe('原本の指紋と二重登録の判定（タスク113.4）', () => {
    /** "abc" の sha256（FIPS 180-2 の試験値） */
    const ABC_SHA256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    const OTHER_SHA256 = 'f'.repeat(64);
    const expectedUpdatedAt = new Date('2026-11-01T01:00:00.000Z');
    const abcFile = {
      buffer: Buffer.from('abc'),
      originalName: '原本.pdf',
      mimeType: 'application/pdf',
      size: 3,
    };

    /** 保存済みの受領見積書の行 */
    const storedRow = (overrides: Record<string, unknown> = {}) => ({
      id: 'rq-self',
      estimateRequestId: 'er-001',
      projectId: 'project-001',
      vendorName: '協力業者A',
      tradingPartnerId: 'tp-001',
      name: '自分の受領見積書',
      submittedAt: new Date('2026-11-01T00:00:00.000Z'),
      filePath: null,
      fileName: null,
      fileMimeType: null,
      fileSize: null,
      fileSha256: null,
      netAmount: null,
      quoteNumber: null,
      overallConditions: null,
      siteLocation: null,
      constructionKind: null,
      useType: null,
      constructionPrice: null,
      workConditions: null,
      distanceKm: null,
      adoption: 'UNKNOWN',
      confirmedAmount: null,
      readingStatus: 'UNCONFIRMED',
      readingConfirmedById: null,
      readingConfirmedAt: null,
      readingConfirmationRoute: null,
      quoteDiscriminator: '',
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      updatedAt: expectedUpdatedAt,
      deletedAt: null,
      ...overrides,
    });

    /** 同じ案件・同じ指紋の他の受領見積書（照会の結果） */
    const sibling = (quoteDiscriminator: string, name = `既存_${quoteDiscriminator}`) => ({
      id: `rq-${name}`,
      name,
      vendorName: '既存の業者',
      submittedAt: new Date('2026-10-15T00:00:00.000Z'),
      quoteDiscriminator,
    });

    const setupTx = (options: { siblings?: unknown[]; current?: Record<string, unknown> } = {}) => {
      const current = options.current ?? storedRow();
      const txClient = {
        $executeRaw: vi.fn().mockResolvedValue(1),
        estimateRequest: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'er-001',
            deletedAt: null,
            projectId: 'project-001',
            tradingPartnerId: 'tp-001',
            tradingPartner: { name: '協力業者A' },
          }),
        },
        receivedQuotation: {
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            ...storedRow({ id: 'rq-new' }),
            ...data,
            lineItems: [],
          })),
          findUnique: vi.fn().mockResolvedValue(current),
          findMany: vi.fn().mockResolvedValue(options.siblings ?? []),
          update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            ...current,
            ...data,
            lineItems: [],
          })),
        },
        receivedQuotationLineItem: {
          findMany: vi.fn().mockResolvedValue([]),
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      };
      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) =>
        fn(txClient as unknown as PrismaClient)
      );
      return txClient;
    };

    const createWith = (extra: Record<string, unknown>) =>
      service.create(
        { kind: 'estimateRequest', estimateRequestId: 'er-001' },
        {
          origin: SCREEN_ORIGIN,
          name: '新しい受領見積書',
          submittedAt: new Date('2026-11-02T00:00:00.000Z'),
          ...extra,
        },
        ACTOR_ID
      );

    const lockSql = (txClient: ReturnType<typeof setupTx>) => {
      const [strings, ...values] = txClient.$executeRaw.mock.calls[0]! as [
        TemplateStringsArray,
        ...unknown[],
      ];
      return { sql: strings.join('?'), values };
    };

    describe('指紋の計算', () => {
      it('送られたファイルの内容から 16 進の小文字 64 文字の sha256 を求めて保存し、送り手の申告値を使わない', async () => {
        const txClient = setupTx();

        await createWith({ file: abcFile, fileSha256: OTHER_SHA256 });

        const data = txClient.receivedQuotation.create.mock.calls[0]![0].data;
        expect(data.fileSha256).toBe(ABC_SHA256);
        expect(data.fileSha256).toMatch(/^[0-9a-f]{64}$/);
      });

      it('ファイルの無い作成は指紋を null にし、ロックも照会もせず、件数を 0 で返す', async () => {
        const txClient = setupTx({ siblings: [sibling('')] });

        const result = await createWith({
          lineItems: [{ name: '明細', sortOrder: 0, amount: 100 }],
        });

        expect(txClient.receivedQuotation.create.mock.calls[0]![0].data.fileSha256).toBeNull();
        expect(txClient.$executeRaw).not.toHaveBeenCalled();
        expect(txClient.receivedQuotation.findMany).not.toHaveBeenCalled();
        expect(result.sharedOriginalCount).toBe(0);
        expect(result.quotation.name).toBe('新しい受領見積書');
      });
    });

    describe('登録', () => {
      it('トランザクションの中で案件の勧告ロックを取ってから、同じ案件の論理削除されていない同じ指紋の受領見積書を読む', async () => {
        const txClient = setupTx();

        await createWith({ file: abcFile });

        expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
        expect(txClient.$executeRaw).toHaveBeenCalledTimes(1);
        const { sql, values } = lockSql(txClient);
        expect(sql).toContain('pg_advisory_xact_lock');
        expect(sql).toContain('hashtext');
        expect(values).toContain('project-001');
        const lockOrder = txClient.$executeRaw.mock.invocationCallOrder[0]!;
        const readOrder = txClient.receivedQuotation.findMany.mock.invocationCallOrder[0]!;
        const createOrder = txClient.receivedQuotation.create.mock.invocationCallOrder[0]!;
        expect(lockOrder).toBeLessThan(readOrder);
        expect(readOrder).toBeLessThan(createOrder);

        const query = txClient.receivedQuotation.findMany.mock.calls[0]![0];
        expect(query.where).toMatchObject({
          projectId: 'project-001',
          fileSha256: ABC_SHA256,
          deletedAt: null,
        });
      });

      it('指紋と見積の区別がともに同じものがあれば、既存の名前・業者名・提出日を持つ誤りで拒み、DB にもストレージにも書かない', async () => {
        const txClient = setupTx({ siblings: [sibling('別案'), sibling('', '先に登録した見積')] });

        const error = await createWith({ file: abcFile }).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(DuplicateOriginalError);
        const duplicate = error as DuplicateOriginalError;
        expect(duplicate.message).toBe(DUPLICATE_ORIGINAL_MESSAGE);
        expect(duplicate.statusCode).toBe(409);
        expect(duplicate.code).toBe('DUPLICATE_ORIGINAL');
        expect(duplicate.existing).toEqual({
          id: 'rq-先に登録した見積',
          name: '先に登録した見積',
          vendorName: '既存の業者',
          submittedAt: '2026-10-15T00:00:00.000Z',
        });
        expect(txClient.receivedQuotation.create).not.toHaveBeenCalled();
        expect(txClient.receivedQuotation.update).not.toHaveBeenCalled();
        expect(mockStorageProvider.upload).not.toHaveBeenCalled();
        expect(mockAuditLogService.createLog).not.toHaveBeenCalled();
      });

      it('指紋だけが同じで見積の区別が違うものは、保存して区別の違う件数を返す', async () => {
        const txClient = setupTx({ siblings: [sibling('A'), sibling('B')] });

        const result = await createWith({ file: abcFile, quoteDiscriminator: 'C' });

        expect(txClient.receivedQuotation.create).toHaveBeenCalledTimes(1);
        expect(mockStorageProvider.upload).toHaveBeenCalledTimes(1);
        expect(result.sharedOriginalCount).toBe(2);
        expect(result.quotation.quoteDiscriminator).toBe('C');
      });

      it('照会は保存する受領見積書の案件だけに絞り、論理削除されたもの・論理削除された見積依頼の配下のものを含めない', async () => {
        const txClient = setupTx();

        const result = await createWith({ file: abcFile });

        const query = txClient.receivedQuotation.findMany.mock.calls[0]![0];
        expect(query.where.projectId).toBe('project-001');
        expect(query.where.deletedAt).toBeNull();
        expect(query.where.OR).toEqual([
          { estimateRequestId: null },
          { estimateRequest: { is: { deletedAt: null } } },
        ]);
        expect(result.sharedOriginalCount).toBe(0);
      });
    });

    describe('更新', () => {
      it('ファイルの差し替えで指紋を求め直し、自分以外に同じ組があれば拒んで、ファイルも本体も変えない', async () => {
        const current = storedRow({
          filePath: 'quotations/er-001/rq-self/旧.pdf',
          fileName: '旧.pdf',
          fileSha256: OTHER_SHA256,
        });
        const txClient = setupTx({ current, siblings: [sibling('')] });

        const error = await service
          .update('rq-self', { file: abcFile }, expectedUpdatedAt, ACTOR_ID)
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(DuplicateOriginalError);
        const query = txClient.receivedQuotation.findMany.mock.calls[0]![0];
        expect(query.where).toMatchObject({
          projectId: 'project-001',
          fileSha256: ABC_SHA256,
          deletedAt: null,
          id: { not: 'rq-self' },
        });
        expect(txClient.$executeRaw).toHaveBeenCalledTimes(1);
        expect(txClient.receivedQuotation.update).not.toHaveBeenCalled();
        expect(mockStorageProvider.upload).not.toHaveBeenCalled();
        expect(mockStorageProvider.delete).not.toHaveBeenCalled();
        expect(mockAuditLogService.createLog).not.toHaveBeenCalled();
      });

      it('ファイルの差し替えで区別の違うものだけがあれば、新しい指紋を保存して件数を返す', async () => {
        const txClient = setupTx({ siblings: [sibling('別案')] });

        const result = await service.update(
          'rq-self',
          { file: abcFile },
          expectedUpdatedAt,
          ACTOR_ID
        );

        const data = txClient.receivedQuotation.update.mock.calls[0]![0].data;
        expect(data.fileSha256).toBe(ABC_SHA256);
        expect(result.sharedOriginalCount).toBe(1);
        expect(result.quotation.id).toBe('rq-self');
      });

      it('ファイルを差し替えずに見積の区別を変えたときも、保存済みの指紋と新しい区別で判定して拒む', async () => {
        const current = storedRow({
          filePath: 'quotations/er-001/rq-self/原本.pdf',
          fileName: '原本.pdf',
          fileSha256: ABC_SHA256,
          quoteDiscriminator: '第1案',
        });
        const txClient = setupTx({ current, siblings: [sibling('第2案')] });

        await expect(
          service.update('rq-self', { quoteDiscriminator: '第2案' }, expectedUpdatedAt, ACTOR_ID)
        ).rejects.toBeInstanceOf(DuplicateOriginalError);

        expect(txClient.receivedQuotation.findMany.mock.calls[0]![0].where).toMatchObject({
          fileSha256: ABC_SHA256,
          id: { not: 'rq-self' },
        });
        expect(txClient.receivedQuotation.update).not.toHaveBeenCalled();
      });

      it('指紋も区別も変えない更新でも、自分以外に同じ組があれば拒み、本体もファイルも変えない', async () => {
        const current = storedRow({
          filePath: 'quotations/er-001/rq-self/原本.pdf',
          fileName: '原本.pdf',
          fileSha256: ABC_SHA256,
        });
        const txClient = setupTx({ current, siblings: [sibling(''), sibling('別案')] });

        const error = await service
          .update('rq-self', { name: '名前だけ変える' }, expectedUpdatedAt, ACTOR_ID)
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(DuplicateOriginalError);
        expect(txClient.$executeRaw).toHaveBeenCalledTimes(1);
        expect(txClient.receivedQuotation.findMany.mock.calls[0]![0].where).toMatchObject({
          projectId: 'project-001',
          fileSha256: ABC_SHA256,
          id: { not: 'rq-self' },
        });
        expect(txClient.receivedQuotation.update).not.toHaveBeenCalled();
        expect(txClient.receivedQuotationLineItem.deleteMany).not.toHaveBeenCalled();
        expect(mockStorageProvider.upload).not.toHaveBeenCalled();
        expect(mockStorageProvider.delete).not.toHaveBeenCalled();
        expect(mockAuditLogService.createLog).not.toHaveBeenCalled();
      });

      it('指紋も区別も変えない更新で区別の違うものだけがあれば、保存して件数を返し、区別を変えれば同じ組を解ける', async () => {
        const current = storedRow({
          filePath: 'quotations/er-001/rq-self/原本.pdf',
          fileName: '原本.pdf',
          fileSha256: ABC_SHA256,
        });
        const kept = setupTx({ current, siblings: [sibling('別案')] });
        const result = await service.update(
          'rq-self',
          { name: '名前だけ変える' },
          expectedUpdatedAt,
          ACTOR_ID
        );
        expect(kept.receivedQuotation.update).toHaveBeenCalledTimes(1);
        expect(result.sharedOriginalCount).toBe(1);

        const resolving = setupTx({ current, siblings: [sibling(''), sibling('別案')] });
        const resolved = await service.update(
          'rq-self',
          { quoteDiscriminator: '第3案' },
          expectedUpdatedAt,
          ACTOR_ID
        );
        expect(resolving.receivedQuotation.update).toHaveBeenCalledTimes(1);
        expect(resolving.receivedQuotation.update.mock.calls[0]![0].data.quoteDiscriminator).toBe(
          '第3案'
        );
        expect(resolved.sharedOriginalCount).toBe(2);
      });

      it('ファイルの無い受領見積書とファイルを外す更新は判定せず、指紋を null にする', async () => {
        const noFile = setupTx({ siblings: [sibling('')] });
        const plain = await service.update(
          'rq-self',
          { quoteDiscriminator: '' },
          expectedUpdatedAt,
          ACTOR_ID
        );
        expect(noFile.$executeRaw).not.toHaveBeenCalled();
        expect(noFile.receivedQuotation.findMany).not.toHaveBeenCalled();
        expect(plain.sharedOriginalCount).toBe(0);

        const withFile = storedRow({
          filePath: 'quotations/er-001/rq-self/原本.pdf',
          fileName: '原本.pdf',
          fileSha256: ABC_SHA256,
        });
        const removing = setupTx({ current: withFile, siblings: [sibling('')] });
        const removed = await service.update(
          'rq-self',
          { removeFile: true, quoteDiscriminator: '変更' },
          expectedUpdatedAt,
          ACTOR_ID
        );
        expect(removing.$executeRaw).not.toHaveBeenCalled();
        expect(removing.receivedQuotation.findMany).not.toHaveBeenCalled();
        expect(removing.receivedQuotation.update.mock.calls[0]![0].data.fileSha256).toBeNull();
        expect(removed.sharedOriginalCount).toBe(0);
      });
    });

    /**
     * 応答の原本の指紋と経路、二重登録の既存の ID（design の 2026-11-21 の追補の章の D18・D19、タスク123.4）
     *
     * @requirement estimate-request/REQ-48.9
     * @requirement estimate-request/REQ-48.10
     */
    describe('応答の原本の指紋と経路・既存の ID（タスク123.4）', () => {
      const confirmedAt = new Date('2026-11-10T03:00:00.000Z');
      /** ファイルを持ち、ArchiBench の経路で確認済みの保存済みの行 */
      const withFileRow = (overrides: Record<string, unknown> = {}) =>
        storedRow({
          filePath: 'quotations/er-001/rq-self/原本.pdf',
          fileName: '原本.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 3,
          fileSha256: ABC_SHA256,
          readingStatus: 'CONFIRMED',
          readingConfirmedById: ACTOR_ID,
          readingConfirmedAt: confirmedAt,
          readingConfirmationRoute: 'ARCHIBENCH',
          lineItems: [],
          ...overrides,
        });
      /** ファイルが無く未確認の保存済みの行 */
      const noFileRow = (overrides: Record<string, unknown> = {}) =>
        storedRow({ readingConfirmationRoute: null, lineItems: [], ...overrides });

      it('ファイルを添えた作成の応答は、保存した指紋（16 進の小文字 64 文字）と経路を持つ', async () => {
        setupTx();

        const result = await createWith({
          file: abcFile,
          readingStatus: 'CONFIRMED',
          lineItems: [{ name: '明細', sortOrder: 0, amount: 100 }],
        });

        expect(result.quotation.fileSha256).toBe(ABC_SHA256);
        expect(result.quotation.fileSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(result.quotation.readingConfirmationRoute).toBe('SCREEN');
      });

      it('ファイルの無い作成の応答は、指紋が null で、未確認の経路も null である', async () => {
        setupTx();

        const result = await createWith({
          lineItems: [{ name: '明細', sortOrder: 0, amount: 100 }],
        });

        expect(result.quotation).toHaveProperty('fileSha256', null);
        expect(result.quotation).toHaveProperty('readingConfirmationRoute', null);
      });

      it('更新の応答は、保存済みの指紋と経路を持ち、ファイルを差し替えれば新しい指紋に、外せば null になる', async () => {
        const current = withFileRow({ fileSha256: OTHER_SHA256 });
        setupTx({ current });

        const renamed = await service.update(
          'rq-self',
          { name: '名前だけ変える' },
          expectedUpdatedAt,
          ACTOR_ID
        );
        expect(renamed.quotation.fileSha256).toBe(OTHER_SHA256);
        expect(renamed.quotation.readingConfirmationRoute).toBe('ARCHIBENCH');

        setupTx({ current });
        const replaced = await service.update(
          'rq-self',
          { file: abcFile },
          expectedUpdatedAt,
          ACTOR_ID
        );
        expect(replaced.quotation.fileSha256).toBe(ABC_SHA256);
        // ファイルの差し替えは読み取った内容の変化のため、未確認へ戻り経路も消える（46.18）
        expect(replaced.quotation.readingStatus).toBe('UNCONFIRMED');
        expect(replaced.quotation).toHaveProperty('readingConfirmationRoute', null);

        setupTx({ current });
        const removed = await service.update(
          'rq-self',
          { removeFile: true },
          expectedUpdatedAt,
          ACTOR_ID
        );
        expect(removed.quotation).toHaveProperty('fileSha256', null);
      });

      it('詳細の応答は、保存済みの指紋と経路を持ち、ファイルの無いものは指紋が null である', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(
          withFileRow() as never
        );
        const withFile = await service.findById('rq-self');
        expect(withFile?.fileSha256).toBe(ABC_SHA256);
        expect(withFile?.readingConfirmationRoute).toBe('ARCHIBENCH');

        vi.mocked(mockPrisma.receivedQuotation.findUnique).mockResolvedValue(noFileRow() as never);
        const noFile = await service.findById('rq-self');
        expect(noFile).toHaveProperty('fileSha256', null);
        expect(noFile).toHaveProperty('readingConfirmationRoute', null);
      });

      it('見積依頼の配下の一覧の応答は、行ごとに指紋と経路を持つ', async () => {
        vi.mocked(mockPrisma.receivedQuotation.findMany).mockResolvedValue([
          withFileRow({ id: 'rq-file', readingConfirmationRoute: 'LEDGER_IMPORT' }),
          noFileRow({ id: 'rq-plain' }),
        ] as never);

        const list = await service.findByEstimateRequestId('er-001');

        expect(list.map((q) => [q.id, q.fileSha256, q.readingConfirmationRoute])).toEqual([
          ['rq-file', ABC_SHA256, 'LEDGER_IMPORT'],
          ['rq-plain', null, null],
        ]);
      });

      it.each(['requested', 'all'] as const)(
        '案件の配下の一覧（include: %s）の応答は、行ごとに指紋と経路を持つ',
        async (include) => {
          vi.mocked(mockPrisma.receivedQuotation.findMany).mockResolvedValue([
            withFileRow({ id: 'rq-file', estimateRequest: { name: '内装の見積依頼' } }),
            noFileRow({ id: 'rq-plain', estimateRequest: { name: '内装の見積依頼' } }),
          ] as never);

          const list = await service.findByProjectId('project-001', { include });

          expect(list.map((q) => [q.id, q.fileSha256, q.readingConfirmationRoute])).toEqual([
            ['rq-file', ABC_SHA256, 'ARCHIBENCH'],
            ['rq-plain', null, null],
          ]);
        }
      );

      it('二重登録の照会は ID を読み、誤りの既存は、同じ区別のうち照会の並び（作成の早い順）の先頭の ID を持つ', async () => {
        const txClient = setupTx({
          siblings: [sibling('別案'), sibling('', '一度目'), sibling('', '二度目')],
        });

        const error = await createWith({ file: abcFile }).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(DuplicateOriginalError);
        expect((error as DuplicateOriginalError).existing).toEqual({
          id: 'rq-一度目',
          name: '一度目',
          vendorName: '既存の業者',
          submittedAt: '2026-10-15T00:00:00.000Z',
        });
        const query = txClient.receivedQuotation.findMany.mock.calls[0]![0];
        expect(query.select).toMatchObject({ id: true });
        expect(query.orderBy).toEqual({ createdAt: 'asc' });
        // 照会は同じ案件に限ったまま（48.7）
        expect(query.where.projectId).toBe('project-001');
      });

      it('更新の二重登録の誤りの既存も ID を持つ', async () => {
        const current = withFileRow();
        setupTx({ current, siblings: [sibling('', '先に登録した見積')] });

        const error = await service
          .update('rq-self', { name: '名前だけ変える' }, expectedUpdatedAt, ACTOR_ID)
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(DuplicateOriginalError);
        expect((error as DuplicateOriginalError).existing.id).toBe('rq-先に登録した見積');
      });
    });
  });

  /**
   * 受領見積書セクションの総数と直近（project-management の Requirements 42-46 の章の
   * ReceivedQuotationService、タスク77.1）
   *
   * 照会の where を手元の行に当てる偽の Prisma で、一覧（include: all）と総数・直近が同じ行を数えることを観測する
   */
  describe('受領見積書セクションの総数と直近（タスク77.1）', () => {
    type FakeRow = {
      id: string;
      projectId: string;
      estimateRequestId: string | null;
      estimateRequest: { name: string; deletedAt: Date | null } | null;
      name: string;
      vendorName: string;
      submittedAt: Date;
      netAmount: string | null;
      createdAt: Date;
      updatedAt: Date;
      deletedAt: Date | null;
    };

    const row = (overrides: Partial<FakeRow> & Pick<FakeRow, 'id' | 'createdAt'>): FakeRow => ({
      projectId: 'project-sec',
      estimateRequestId: null,
      estimateRequest: null,
      name: `受領見積書 ${overrides.id}`,
      vendorName: `業者 ${overrides.id}`,
      submittedAt: new Date('2026-11-01T00:00:00Z'),
      netAmount: null,
      updatedAt: overrides.createdAt,
      deletedAt: null,
      ...overrides,
    });

    const liveRequest = { name: '生きている見積依頼', deletedAt: null };
    const deletedRequest = {
      name: '消された見積依頼',
      deletedAt: new Date('2026-11-05T00:00:00Z'),
    };

    /** where の 1 項目を行に当てる（この照会が使う形だけを解く） */
    const matches = (target: Record<string, unknown>, where: Record<string, unknown>): boolean =>
      Object.entries(where).every(([key, cond]) => {
        if (key === 'OR') {
          return (cond as Record<string, unknown>[]).some((c) => matches(target, c));
        }
        const value = target[key];
        if (cond !== null && typeof cond === 'object' && !(cond instanceof Date)) {
          const c = cond as Record<string, unknown>;
          if ('is' in c) {
            return value != null && matches(value as Record<string, unknown>, c.is as never);
          }
          if ('not' in c) {
            return value !== c.not;
          }
          throw new Error(`未対応の条件: ${key}`);
        }
        return value === cond;
      });

    /** findMany と count の両方で同じ where を行に当てる偽の Prisma */
    const useFakeRows = (rows: FakeRow[]) => {
      const pick = (args: { where: Record<string, unknown> }) =>
        rows.filter((r) => matches(r as unknown as Record<string, unknown>, args.where));
      vi.mocked(mockPrisma.receivedQuotation.findMany).mockImplementation(((args: {
        where: Record<string, unknown>;
        orderBy?: { createdAt: 'desc' };
        take?: number;
      }) => {
        const found = pick(args).map((r) => ({ ...r, lineItems: [] }));
        if (args.orderBy) {
          found.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        }
        return Promise.resolve(args.take !== undefined ? found.slice(0, args.take) : found);
      }) as never);
      vi.mocked(mockPrisma.receivedQuotation.count).mockImplementation(((args: {
        where: Record<string, unknown>;
      }) => Promise.resolve(pick(args).length)) as never);
    };

    /**
     * @requirement project-management/REQ-42.4
     * @requirement project-management/REQ-43.3
     */
    it('見積依頼の無いものと論理削除されていない見積依頼に紐づくものを数え、論理削除された受領見積書と論理削除された見積依頼のものを数えない', async () => {
      useFakeRows([
        row({ id: 'rq-own', createdAt: new Date('2026-11-01T00:00:00Z') }),
        row({
          id: 'rq-req',
          estimateRequestId: 'er-live',
          estimateRequest: liveRequest,
          createdAt: new Date('2026-11-02T00:00:00Z'),
        }),
        row({
          id: 'rq-deleted',
          deletedAt: new Date('2026-11-06T00:00:00Z'),
          createdAt: new Date('2026-11-03T00:00:00Z'),
        }),
        row({
          id: 'rq-deleted-request',
          estimateRequestId: 'er-deleted',
          estimateRequest: deletedRequest,
          createdAt: new Date('2026-11-04T00:00:00Z'),
        }),
        row({
          id: 'rq-other-project',
          projectId: 'project-other',
          createdAt: new Date('2026-11-05T00:00:00Z'),
        }),
      ]);

      const summary = await service.findLatestByProjectId('project-sec');
      const list = await service.findByProjectId('project-sec', { include: 'all' });

      expect(summary.totalCount).toBe(2);
      expect(summary.latestReceivedQuotations.map((q) => q.id)).toEqual(['rq-req', 'rq-own']);
      // 件数は案件の受領見積書の一覧の件数と一致する（43.3）
      expect(summary.totalCount).toBe(list.length);
      expect(summary.latestReceivedQuotations.map((q) => q.id)).toEqual(list.map((q) => q.id));
    });

    /**
     * @requirement project-management/REQ-42.5
     * @requirement project-management/REQ-42.6
     * @requirement project-management/REQ-43.2
     */
    it('直近は登録日時の新しい順に 3 件で、ID・受領見積書名・業者名・提出日・NET 金額・登録日時を返し、総数は全件を数える', async () => {
      useFakeRows([
        row({ id: 'rq-1', createdAt: new Date('2026-11-01T00:00:00Z') }),
        row({
          id: 'rq-4',
          name: '内装の見積',
          vendorName: '内装の協力業者',
          submittedAt: new Date('2026-11-03T00:00:00Z'),
          netAmount: '1234567.50',
          estimateRequestId: 'er-live',
          estimateRequest: liveRequest,
          createdAt: new Date('2026-11-04T09:30:00Z'),
        }),
        row({ id: 'rq-2', createdAt: new Date('2026-11-02T00:00:00Z') }),
        row({ id: 'rq-3', createdAt: new Date('2026-11-03T00:00:00Z') }),
      ]);

      const summary = await service.findLatestByProjectId('project-sec');

      expect(summary.totalCount).toBe(4);
      expect(summary.latestReceivedQuotations.map((q) => q.id)).toEqual(['rq-4', 'rq-3', 'rq-2']);
      expect(summary.latestReceivedQuotations[0]).toEqual({
        id: 'rq-4',
        name: '内装の見積',
        vendorName: '内装の協力業者',
        submittedAt: '2026-11-03T00:00:00.000Z',
        netAmount: 1234567.5,
        createdAt: '2026-11-04T09:30:00.000Z',
      });
      // NET 金額が無いものは null
      expect(summary.latestReceivedQuotations[1]?.netAmount).toBeNull();
    });

    it('件数の数を変えられ、受領見積書が無ければ 0 件・直近なしを返す', async () => {
      useFakeRows([
        row({ id: 'rq-1', createdAt: new Date('2026-11-01T00:00:00Z') }),
        row({ id: 'rq-2', createdAt: new Date('2026-11-02T00:00:00Z') }),
      ]);
      const one = await service.findLatestByProjectId('project-sec', 1);
      expect(one.totalCount).toBe(2);
      expect(one.latestReceivedQuotations.map((q) => q.id)).toEqual(['rq-2']);

      const none = await service.findLatestByProjectId('project-empty');
      expect(none).toEqual({ totalCount: 0, latestReceivedQuotations: [] });
    });
  });

  /**
   * 確定しなかった作成と差し替えで、その処理で送ったファイルを残さない（Requirement 14.8、タスク127.1）。
   * ファイルの送信はトランザクションの中で行うため、送信の後に確定しなければ、どの受領見積書にも結びつかない
   * ファイルがストレージに残っていた。送った格納先を覚えておき、確定しなかったときに取り除く。差し替え前の
   * ファイルは確定の後にだけ取り除く（タスク126.1）ので、確定しなければ残る
   */
  describe('確定しなかった作成と差し替えのファイルの取り除き（Requirement 14.8、タスク127.1）', () => {
    const COMMIT_FAILURE = '確定の失敗（取り除きの検証）';
    const expectedUpdatedAt = new Date('2026-11-27T01:00:00.000Z');
    const OLD_PATH = 'quotations/er-001/rq-self/旧見積書.pdf';
    const pdf = (content: string, originalName = '新見積書.pdf') => ({
      buffer: Buffer.from(content),
      originalName,
      mimeType: 'application/pdf',
      size: Buffer.byteLength(content),
    });

    /** 保存済みの受領見積書の行（差し替え前のファイルを持つ） */
    const storedRow = (overrides: Record<string, unknown> = {}) => ({
      id: 'rq-self',
      estimateRequestId: 'er-001',
      projectId: 'project-001',
      vendorName: '協力業者A',
      tradingPartnerId: 'tp-001',
      name: '受領見積書',
      submittedAt: new Date('2026-11-27T00:00:00.000Z'),
      filePath: OLD_PATH,
      fileName: '旧見積書.pdf',
      fileMimeType: 'application/pdf',
      fileSize: 10,
      fileSha256: 'e'.repeat(64),
      netAmount: null,
      quoteNumber: null,
      overallConditions: null,
      siteLocation: null,
      constructionKind: null,
      useType: null,
      constructionPrice: null,
      workConditions: null,
      distanceKm: null,
      adoption: 'UNKNOWN',
      confirmedAmount: null,
      readingStatus: 'UNCONFIRMED',
      readingConfirmedById: null,
      readingConfirmedAt: null,
      readingConfirmationRoute: null,
      quoteDiscriminator: '',
      createdAt: new Date('2026-11-27T00:00:00.000Z'),
      updatedAt: expectedUpdatedAt,
      deletedAt: null,
      ...overrides,
    });

    /**
     * トランザクションの模擬。`failOnCommit` はコールバックが終わった後に失敗させ（確定の失敗による巻き戻し）、
     * その誤りを返す
     */
    const setupTx = (
      options: {
        failOnCommit?: boolean;
        siblings?: unknown[];
        current?: Record<string, unknown>;
      } = {}
    ) => {
      const current = options.current ?? storedRow();
      const commitError = new Error(COMMIT_FAILURE);
      const txClient = {
        $executeRaw: vi.fn().mockResolvedValue(1),
        estimateRequest: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'er-001',
            deletedAt: null,
            projectId: 'project-001',
            tradingPartnerId: 'tp-001',
            tradingPartner: { name: '協力業者A' },
          }),
        },
        receivedQuotation: {
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            ...storedRow({ id: 'rq-new' }),
            ...data,
            lineItems: [],
          })),
          findUnique: vi.fn().mockResolvedValue(current),
          findMany: vi.fn().mockResolvedValue(options.siblings ?? []),
          update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            ...current,
            ...data,
            lineItems: [],
          })),
        },
        receivedQuotationLineItem: {
          findMany: vi.fn().mockResolvedValue([]),
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      };
      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) => {
        const result = await fn(txClient as unknown as PrismaClient);
        if (options.failOnCommit) throw commitError;
        return result;
      });
      return { txClient, commitError };
    };

    const createWithFile = (file = pdf('作成の原本')) =>
      service.create(
        { kind: 'estimateRequest', estimateRequestId: 'er-001' },
        {
          origin: SCREEN_ORIGIN,
          name: '新しい受領見積書',
          submittedAt: new Date('2026-11-27T00:00:00.000Z'),
          file,
        },
        ACTOR_ID
      );

    const uploadedPaths = () => vi.mocked(mockStorageProvider.upload).mock.calls.map((c) => c[0]);
    const deletedPaths = () => vi.mocked(mockStorageProvider.delete).mock.calls.map((c) => c[0]);

    let loggedError: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      loggedError = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => {
      loggedError.mockRestore();
    });

    describe('作成', () => {
      it('確定に失敗したら、送ったファイルを取り除いて元の誤りを返す', async () => {
        const { commitError } = setupTx({ failOnCommit: true });

        const error = await createWithFile().catch((e: unknown) => e);

        expect(error).toBe(commitError);
        expect(uploadedPaths()).toHaveLength(1);
        const uploaded = uploadedPaths()[0]!;
        expect(uploaded).toContain('rq-new');
        expect(deletedPaths()).toEqual([uploaded]);
      });

      it('送信の後の格納先の書き込みが失敗して巻き戻ったら、送ったファイルを取り除いて元の誤りを返す', async () => {
        const { txClient } = setupTx();
        const writeError = new Error('格納先の書き込みの失敗');
        txClient.receivedQuotation.update.mockRejectedValueOnce(writeError);

        const error = await createWithFile().catch((e: unknown) => e);

        expect(error).toBe(writeError);
        expect(deletedPaths()).toEqual(uploadedPaths());
        expect(deletedPaths()).toHaveLength(1);
      });

      it('同じ案件の二重登録で拒んだら、ファイルを送らず、取り除くものも無い', async () => {
        setupTx({
          siblings: [
            {
              id: 'rq-existing',
              name: '先に登録した見積',
              vendorName: '既存の業者',
              submittedAt: new Date('2026-11-20T00:00:00.000Z'),
              quoteDiscriminator: '',
            },
          ],
        });

        await expect(createWithFile()).rejects.toBeInstanceOf(DuplicateOriginalError);

        expect(mockStorageProvider.upload).not.toHaveBeenCalled();
        expect(mockStorageProvider.delete).not.toHaveBeenCalled();
      });

      it('取り除きに失敗しても、記録して元の誤りを返す（取り除きの失敗で元の誤りを隠さない）', async () => {
        const { commitError } = setupTx({ failOnCommit: true });
        vi.mocked(mockStorageProvider.delete).mockRejectedValue(new Error('取り除きの失敗'));

        const error = await createWithFile().catch((e: unknown) => e);

        expect(error).toBe(commitError);
        const uploaded = uploadedPaths()[0]!;
        expect(deletedPaths()).toEqual([uploaded]);
        expect(loggedError).toHaveBeenCalledWith(
          expect.objectContaining({ filePath: uploaded }),
          expect.any(String)
        );
      });

      it('ストレージへの送信が書き込みの後に失敗したら、送り先の格納先を取り除いて元の誤りを返す（14.8 の残り）', async () => {
        setupTx();
        const uploadError = new Error('書き込みの後の送信の失敗');
        vi.mocked(mockStorageProvider.upload).mockRejectedValueOnce(uploadError);

        const error = await createWithFile().catch((e: unknown) => e);

        expect(error).toBe(uploadError);
        expect(uploadedPaths()).toHaveLength(1);
        const uploaded = uploadedPaths()[0]!;
        expect(uploaded).toContain('rq-new');
        expect(deletedPaths()).toEqual([uploaded]);
      });

      it('確定したら、送ったファイルを取り除かない', async () => {
        setupTx();

        const { quotation } = await createWithFile();

        expect(uploadedPaths()).toHaveLength(1);
        expect(quotation.fileName).toBe('新見積書.pdf');
        expect(mockStorageProvider.delete).not.toHaveBeenCalled();
      });
    });

    describe('ファイルの差し替えを伴う更新', () => {
      const replaceWith = (file = pdf('差し替えの原本')) =>
        service.update('rq-self', { file }, expectedUpdatedAt, ACTOR_ID);

      it('確定に失敗したら、送ったファイルだけを取り除いて差し替え前のファイルを残し、元の誤りを返す', async () => {
        const { commitError } = setupTx({ failOnCommit: true });

        const error = await replaceWith().catch((e: unknown) => e);

        expect(error).toBe(commitError);
        expect(uploadedPaths()).toHaveLength(1);
        const uploaded = uploadedPaths()[0]!;
        expect(uploaded).not.toBe(OLD_PATH);
        expect(deletedPaths()).toEqual([uploaded]);
      });

      it('同じファイル名の差し替えで確定に失敗しても、送った別の格納先だけを取り除き、差し替え前のファイルを残す', async () => {
        setupTx({ failOnCommit: true });

        await expect(replaceWith(pdf('同じ名前の差し替え', '旧見積書.pdf'))).rejects.toThrow(
          COMMIT_FAILURE
        );

        const uploaded = uploadedPaths()[0]!;
        expect(uploaded).not.toBe(OLD_PATH);
        expect(deletedPaths()).toEqual([uploaded]);
      });

      it('送信の後の監査ログの記録が失敗して巻き戻ったら、送ったファイルを取り除いて元の誤りを返す', async () => {
        setupTx();
        const logError = new Error('監査ログの記録の失敗');
        mockAuditLogService.createLog.mockRejectedValueOnce(logError);

        const error = await replaceWith().catch((e: unknown) => e);

        expect(error).toBe(logError);
        expect(uploadedPaths()).toHaveLength(1);
        expect(deletedPaths()).toEqual(uploadedPaths());
        expect(deletedPaths()).not.toContain(OLD_PATH);
      });

      it('ストレージへの送信が書き込みの後に失敗したら、送り先の格納先だけを取り除いて差し替え前のファイルを残し、元の誤りを返す（14.8 の残り）', async () => {
        setupTx();
        const uploadError = new Error('書き込みの後の送信の失敗');
        vi.mocked(mockStorageProvider.upload).mockRejectedValueOnce(uploadError);

        const error = await replaceWith().catch((e: unknown) => e);

        expect(error).toBe(uploadError);
        expect(uploadedPaths()).toHaveLength(1);
        const uploaded = uploadedPaths()[0]!;
        expect(uploaded).not.toBe(OLD_PATH);
        expect(deletedPaths()).toEqual([uploaded]);
      });

      it('楽観的排他の競合で拒んだら、ファイルを送らず、何も取り除かない', async () => {
        setupTx({
          current: storedRow({ updatedAt: new Date('2026-11-27T02:00:00.000Z') }),
        });

        await expect(replaceWith()).rejects.toBeInstanceOf(ReceivedQuotationConflictError);

        expect(mockStorageProvider.upload).not.toHaveBeenCalled();
        expect(mockStorageProvider.delete).not.toHaveBeenCalled();
      });

      it('同じ案件の二重登録で拒んだら、ファイルを送らず、何も取り除かない', async () => {
        setupTx({
          siblings: [
            {
              id: 'rq-existing',
              name: '先に登録した見積',
              vendorName: '既存の業者',
              submittedAt: new Date('2026-11-20T00:00:00.000Z'),
              quoteDiscriminator: '',
            },
          ],
        });

        await expect(replaceWith()).rejects.toBeInstanceOf(DuplicateOriginalError);

        expect(mockStorageProvider.upload).not.toHaveBeenCalled();
        expect(mockStorageProvider.delete).not.toHaveBeenCalled();
      });

      it('取り除きに失敗しても、記録して元の誤りを返し、差し替え前のファイルを取り除かない', async () => {
        const { commitError } = setupTx({ failOnCommit: true });
        vi.mocked(mockStorageProvider.delete).mockRejectedValue(new Error('取り除きの失敗'));

        const error = await replaceWith().catch((e: unknown) => e);

        expect(error).toBe(commitError);
        const uploaded = uploadedPaths()[0]!;
        expect(deletedPaths()).toEqual([uploaded]);
        expect(loggedError).toHaveBeenCalledWith(
          expect.objectContaining({ filePath: uploaded }),
          expect.any(String)
        );
      });

      it('ファイルを外す更新で確定に失敗したら、何も取り除かない（送ったファイルが無く、差し替え前のファイルは残す）', async () => {
        setupTx({ failOnCommit: true });

        await expect(
          service.update('rq-self', { removeFile: true }, expectedUpdatedAt, ACTOR_ID)
        ).rejects.toThrow(COMMIT_FAILURE);

        expect(mockStorageProvider.upload).not.toHaveBeenCalled();
        expect(mockStorageProvider.delete).not.toHaveBeenCalled();
      });

      it('確定したら、送ったファイルを取り除かず、差し替え前のファイルだけを確定の後に取り除く', async () => {
        setupTx();

        await replaceWith();

        expect(uploadedPaths()).toHaveLength(1);
        expect(deletedPaths()).toEqual([OLD_PATH]);
      });
    });
  });

  describe('claude-connector の入口と読み取り（claude-connector タスク1.5）', () => {
    const CLIENT_ID = 'client-claude-001';
    const SHA = 'a'.repeat(64);

    const setupConnectorTx = () => {
      const txClient = {
        $executeRaw: vi.fn().mockResolvedValue(1),
        estimateRequest: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'er-001',
            deletedAt: null,
            projectId: 'project-001',
            tradingPartnerId: 'tp-001',
            tradingPartner: { name: '協力業者A' },
          }),
        },
        receivedQuotation: {
          findMany: vi.fn().mockResolvedValue([]),
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            id: 'rq-connector',
            createdAt: new Date('2026-11-28T00:00:00.000Z'),
            updatedAt: new Date('2026-11-28T00:00:00.000Z'),
            deletedAt: null,
            ...data,
            lineItems: [],
            readingConfirmedBy: null,
          })),
          update: vi.fn(),
        },
        receivedQuotationLineItem: {
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };
      vi.mocked(mockPrisma.$transaction).mockImplementation(async (fn) =>
        fn(txClient as unknown as PrismaClient)
      );
      return txClient;
    };

    const createVia = (
      origin: Parameters<ReceivedQuotationService['create']>[1]['origin'],
      extra: Partial<Parameters<ReceivedQuotationService['create']>[1]> = {}
    ) =>
      service.create(
        { kind: 'estimateRequest', estimateRequestId: 'er-001' },
        {
          name: 'コネクタの受領見積書',
          submittedAt: new Date('2026-11-20T00:00:00.000Z'),
          lineItems: [{ name: '明細', sortOrder: 0, amount: 100 }],
          origin,
          ...extra,
        },
        ACTOR_ID
      );

    describe('作成の監査ログの出所と外部アプリ', () => {
      /**
       * @requirement claude-connector/REQ-3.2
       */
      it('ArchiBench の入口の登録は、確認済みでも未確認でも、作成の監査ログの metadata に出所と外部アプリを残す', async () => {
        const cases: Array<Partial<Parameters<ReceivedQuotationService['create']>[1]>> = [
          { readingStatus: 'CONFIRMED' },
          { readingStatus: 'UNCONFIRMED' },
          {},
        ];

        for (const extra of cases) {
          setupConnectorTx();
          mockAuditLogService.createLog.mockClear();

          await createVia(
            {
              kind: 'archibench',
              readingConfirmedAt: new Date(Date.now() - 60_000),
              externalClientId: CLIENT_ID,
            },
            extra
          );

          expect(mockAuditLogService.createLog).toHaveBeenCalledTimes(1);
          const [input] = mockAuditLogService.createLog.mock.calls[0]!;
          expect(input.action).toBe('RECEIVED_QUOTATION_CREATED');
          expect(input.metadata).toEqual({
            source: 'claude_connector',
            externalClientId: CLIENT_ID,
          });
        }
      });

      it('画面の入口の登録は、監査ログに metadata を持たせず、応答に出所や外部アプリを足さない', async () => {
        setupConnectorTx();

        const result = await createVia({ kind: 'screen' }, { readingStatus: 'CONFIRMED' });

        const [input] = mockAuditLogService.createLog.mock.calls[0]!;
        expect(input).not.toHaveProperty('metadata');
        expect(Object.keys(result).sort()).toEqual(['quotation', 'sharedOriginalCount']);
        expect(result.quotation).not.toHaveProperty('externalClientId');
        expect(result.quotation).not.toHaveProperty('source');
        expect(result.quotation.readingConfirmationRoute).toBe('SCREEN');
      });

      it('外部アプリの識別子を DB の受領見積書の列として書かない', async () => {
        const txClient = setupConnectorTx();

        await createVia({
          kind: 'archibench',
          readingConfirmedAt: null,
          externalClientId: CLIENT_ID,
        });

        const data = txClient.receivedQuotation.create.mock.calls[0]![0].data;
        expect(data).not.toHaveProperty('externalClientId');
        expect(data).not.toHaveProperty('origin');
      });
    });

    describe('countSharedOriginals', () => {
      /**
       * @requirement claude-connector/REQ-11.2
       * @requirement claude-connector/REQ-11.4
       */
      it('同じ案件の論理削除されていない（見積依頼の論理削除も除く）自分以外の同じ指紋の数を数える', async () => {
        vi.mocked(mockPrisma.receivedQuotation.count).mockResolvedValue(2);

        const count = await service.countSharedOriginals({
          id: 'rq-self',
          projectId: 'project-001',
          fileSha256: SHA,
        });

        expect(count).toBe(2);
        expect(mockPrisma.receivedQuotation.count).toHaveBeenCalledTimes(1);
        expect(vi.mocked(mockPrisma.receivedQuotation.count).mock.calls[0]![0]).toEqual({
          where: {
            projectId: 'project-001',
            fileSha256: SHA,
            deletedAt: null,
            OR: [{ estimateRequestId: null }, { estimateRequest: { is: { deletedAt: null } } }],
            id: { not: 'rq-self' },
          },
        });
      });

      it('指紋の無い受領見積書は数えずに 0 を返す', async () => {
        const count = await service.countSharedOriginals({
          id: 'rq-self',
          projectId: 'project-001',
          fileSha256: null,
        });

        expect(count).toBe(0);
        expect(mockPrisma.receivedQuotation.count).not.toHaveBeenCalled();
      });
    });

    describe('外から使う指紋の計算・受け付ける種類・大きさの上限', () => {
      it('指紋の計算・受け付けるファイルの種類・大きさの上限を export する', () => {
        expect(computeOriginalFingerprint(Buffer.from('abc'))).toBe(
          'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
        );
        expect([...ALLOWED_MIME_TYPES]).toEqual([
          'application/pdf',
          'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'image/jpeg',
          'image/png',
          'image/jpg',
        ]);
        expect(MAX_FILE_SIZE).toBe(10 * 1024 * 1024);
      });

      it('サービスの検査は export した種類と上限を使う', async () => {
        setupConnectorTx();
        const over = {
          buffer: Buffer.from('x'),
          originalName: '大きい.pdf',
          mimeType: 'application/pdf',
          size: MAX_FILE_SIZE + 1,
        };

        await expect(createVia({ kind: 'screen' }, { file: over })).rejects.toBeInstanceOf(
          FileSizeLimitExceededError
        );
        await expect(
          createVia({ kind: 'screen' }, { file: { ...over, size: 1, mimeType: 'text/plain' } })
        ).rejects.toMatchObject({ details: { allowedMimeTypes: [...ALLOWED_MIME_TYPES] } });
      });
    });
  });
});
