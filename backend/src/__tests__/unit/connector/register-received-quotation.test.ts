/**
 * @fileoverview 受領見積書の登録の操作の単体の試験（claude-connector タスク 6.2）
 *
 * - 見積依頼の有無で判定の対象と登録の文脈を決める（見積依頼は案件との照合を ConnectorGuard に任せる）
 * - 確認済みと日時があれば CONFIRMED と経路 ArchiBench の入口、無ければ UNCONFIRMED。どちらも外部アプリを渡す
 * - 6.1 の変換（明細行と台帳の欄の '' の null 化、換算の組、省いた NET 金額の null）を行ってからサービスへ渡す
 * - サービスの誤りの替え方：二重登録 → DUPLICATE_ORIGINAL と既存の ID、見積依頼・案件の不在 → NOT_FOUND、
 *   検査の誤り → VALIDATION_FAILED。それ以外は投げ直し、共通の手順が INTERNAL にする
 * - アップロード先の ID があれば、使用のサービスで原本を取り出して作成に添え、失敗で上げ済みに戻し、成功で使用済みにする。
 *   戻し・使用済みの失敗は、元の結果と元の例外を失わない（タスク 6.3）
 * - アップロード先の ID を添えても、画面の規則で拒まれる入力はアップロード先を取り出す前に VALIDATION_FAILED にする
 *   （タスク 6.4）
 *
 * Requirements (claude-connector): 3.2, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8
 */

import { describe, it, expect, vi } from 'vitest';
import type { ConnectorGuard } from '../../../connector/connector-guard.js';
import type { ConnectorCallContext, RunToolDeps } from '../../../connector/connector.types.js';
import { createResultBudget } from '../../../connector/result-budget.js';
import {
  createReceivedQuotationToolDefinitions,
  createReceivedQuotationTools,
  type ReceivedQuotationToolDeps,
} from '../../../connector/tools/received-quotation-tools.js';
import { registerReceivedQuotationInputSchema } from '../../../connector/tools/received-quotation-tools.schemas.js';
import {
  DuplicateOriginalError,
  ReadingConfirmedAtInvalidError,
} from '../../../errors/receivedQuotationError.js';
import { EstimateRequestNotFoundError } from '../../../errors/estimateRequestError.js';
import { ProjectNotFoundError } from '../../../errors/projectError.js';
import { ValidationError } from '../../../errors/apiError.js';
import type {
  FileInfo,
  ReceivedQuotationInfo,
  SaveResult,
} from '../../../services/received-quotation.service.js';
import logger from '../../../utils/logger.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const REQUEST_ID = '44444444-4444-4444-8444-444444444444';
const QUOTATION_ID = '22222222-2222-4222-8222-222222222222';
const EXISTING_ID = '55555555-5555-4555-8555-555555555555';
const SLOT_ID = '33333333-3333-4333-8333-333333333333';

const ctx: ConnectorCallContext = {
  principal: {
    userId: 'user-1',
    clientId: 'client-1',
    connectionId: 'conn-1',
    scopes: ['read', 'write'],
  },
  request: {
    requestId: 'req-1',
    method: 'POST',
    path: '/mcp',
    ipAddress: '203.0.113.1',
    userAgent: 'Claude-User/1.0',
  },
  now: new Date('2026-11-28T00:00:00.000Z'),
};

function allowingGuard(): ConnectorGuard {
  return {
    requirePermission: vi.fn().mockResolvedValue({ allowed: true, projectId: null }),
    authorize: vi.fn().mockResolvedValue({ allowed: true, projectId: PROJECT_ID }),
    hasPermission: vi.fn().mockResolvedValue(true),
    projectScopeWhere: vi.fn().mockResolvedValue(null),
  };
}

function saved(overrides: Partial<ReceivedQuotationInfo> = {}): SaveResult {
  return {
    quotation: {
      id: QUOTATION_ID,
      estimateRequestId: null,
      name: '見積',
      submittedAt: new Date('2026-11-20T00:00:00.000Z'),
      fileName: null,
      fileMimeType: null,
      fileSize: null,
      netAmount: null,
      vendorName: '業者',
      tradingPartnerId: null,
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
      readingConfirmedBy: null,
      readingConfirmationRoute: null,
      quoteDiscriminator: '',
      fileSha256: null,
      lineItems: [],
      totalAmount: null,
      createdAt: new Date('2026-11-28T00:00:00.000Z'),
      updatedAt: new Date('2026-11-28T00:00:00.000Z'),
      ...overrides,
    },
    sharedOriginalCount: 0,
  };
}

type UploadSlotServiceDeps = ReceivedQuotationToolDeps['uploadSlotService'];

const ORIGINAL: FileInfo = {
  buffer: Buffer.from('%PDF-1.4 original'),
  originalName: '見積書.pdf',
  mimeType: 'application/pdf',
  size: Buffer.from('%PDF-1.4 original').length,
};

/** 使用のサービスの偽物。既定は取り出しに成功し、戻しと使用済みは何もしない */
function slotServiceWith(overrides: Partial<UploadSlotServiceDeps> = {}): UploadSlotServiceDeps {
  return {
    claim: overrides.claim ?? vi.fn().mockResolvedValue({ ok: true, value: ORIGINAL }),
    release: overrides.release ?? vi.fn().mockResolvedValue(undefined),
    consume: overrides.consume ?? vi.fn().mockResolvedValue(undefined),
  };
}

function depsWith(overrides: {
  guard?: ConnectorGuard;
  create?: ReceivedQuotationToolDeps['receivedQuotationService']['create'];
  uploadSlotService?: UploadSlotServiceDeps;
}): ReceivedQuotationToolDeps {
  return {
    guard: overrides.guard ?? allowingGuard(),
    receivedQuotationService: {
      findByProjectId: vi.fn(),
      findById: vi.fn(),
      countSharedOriginals: vi.fn(),
      create: overrides.create ?? vi.fn().mockResolvedValue(saved()),
    },
    uploadSlotService: overrides.uploadSlotService ?? slotServiceWith(),
  };
}

function input(extra: Record<string, unknown> = {}) {
  return registerReceivedQuotationInputSchema.parse({
    projectId: PROJECT_ID,
    name: '見積',
    submittedAt: '2026-11-20T00:00:00.000Z',
    vendorName: '業者',
    lineItems: [{ name: '明細', sortOrder: 0, quantity: 1, unitPrice: 1000 }],
    ...extra,
  });
}

describe('register_received_quotation の文脈と読取の確認', () => {
  it('見積依頼が無ければ案件を判定し、案件の文脈・未確認・外部アプリつきの入口で作る', async () => {
    const guard = allowingGuard();
    const create = vi.fn().mockResolvedValue(saved());
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ guard, create })
    );

    const outcome = await registerReceivedQuotation.execute(input(), ctx);

    expect(guard.authorize).toHaveBeenCalledWith(ctx, 'estimate_request:update', {
      kind: 'project',
      projectId: PROJECT_ID,
    });
    expect(create).toHaveBeenCalledTimes(1);
    const [context, serviceInput, actorId] = create.mock.calls[0]!;
    expect(context).toEqual({ kind: 'project', projectId: PROJECT_ID });
    expect(actorId).toBe('user-1');
    expect(serviceInput).toMatchObject({
      name: '見積',
      vendorName: '業者',
      submittedAt: new Date('2026-11-20T00:00:00.000Z'),
      netAmount: null,
      readingStatus: 'UNCONFIRMED',
      origin: { kind: 'archibench', readingConfirmedAt: null, externalClientId: 'client-1' },
    });
    expect(outcome).toEqual({
      ok: true,
      data: {
        receivedQuotationId: QUOTATION_ID,
        fileSha256: null,
        readingStatus: 'UNCONFIRMED',
        readingConfirmationRoute: null,
        sharedOriginalCount: 0,
      },
      export: null,
    });
  });

  it('見積依頼があれば見積依頼を案件と照合して判定し、見積依頼の文脈・確認済み・送られた日時で作る', async () => {
    const guard = allowingGuard();
    const create = vi.fn().mockResolvedValue({
      ...saved({
        readingStatus: 'CONFIRMED',
        readingConfirmationRoute: 'ARCHIBENCH',
        fileSha256: 'f'.repeat(64),
      }),
      sharedOriginalCount: 2,
    });
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ guard, create })
    );

    const outcome = await registerReceivedQuotation.execute(
      input({
        estimateRequestId: REQUEST_ID,
        vendorName: undefined,
        readingConfirmation: { confirmedAt: '2026-11-27T09:00:00+09:00' },
      }),
      ctx
    );

    expect(guard.authorize).toHaveBeenCalledWith(ctx, 'estimate_request:update', {
      kind: 'estimateRequest',
      projectId: PROJECT_ID,
      estimateRequestId: REQUEST_ID,
    });
    const [context, serviceInput] = create.mock.calls[0]!;
    expect(context).toEqual({ kind: 'estimateRequest', estimateRequestId: REQUEST_ID });
    expect(serviceInput).toMatchObject({
      readingStatus: 'CONFIRMED',
      origin: {
        kind: 'archibench',
        readingConfirmedAt: new Date('2026-11-27T00:00:00.000Z'),
        externalClientId: 'client-1',
      },
    });
    expect(outcome).toMatchObject({
      ok: true,
      data: {
        fileSha256: 'f'.repeat(64),
        readingStatus: 'CONFIRMED',
        readingConfirmationRoute: 'ARCHIBENCH',
        sharedOriginalCount: 2,
      },
    });
  });

  it('判定に通らなければサービスを呼ばずに判定の誤りを返す', async () => {
    const guard = allowingGuard();
    vi.mocked(guard.authorize).mockResolvedValue({
      allowed: false,
      error: { code: 'FORBIDDEN', message: 'x', retryable: false },
    });
    const create = vi.fn();
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ guard, create })
    );
    const outcome = await registerReceivedQuotation.execute(input(), ctx);
    expect(outcome).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('register_received_quotation の変換（6.1 の一覧）', () => {
  it('明細行と台帳の欄を画面と同じ規則で変換してから渡す', async () => {
    const create = vi.fn().mockResolvedValue(saved());
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ create })
    );
    await registerReceivedQuotation.execute(
      input({
        quoteNumber: '',
        overallConditions: '',
        siteLocation: '',
        useType: '',
        workConditions: '',
        quoteDiscriminator: '本体',
        netAmount: 1200,
        constructionKind: 'RENOVATION',
        lineItems: [
          {
            name: '明細',
            sortOrder: 0,
            workType: '',
            remarks: '',
            condition: '',
            classificationKey: '',
            quantityRowKey: '',
            referenceReason: '  ',
            conversion: { quantity: null, unit: '', unitPrice: null, basis: '' },
          },
          {
            name: '換算',
            sortOrder: 1,
            quantityRowKey: ' a  b ',
            conversion: { quantity: 2, unit: 'm2', unitPrice: 10, basis: '根拠' },
            isReference: true,
            referenceReason: '理由',
          },
        ],
      }),
      ctx
    );
    const serviceInput = create.mock.calls[0]![1];
    expect(serviceInput).toMatchObject({
      quoteNumber: null,
      overallConditions: null,
      siteLocation: null,
      useType: null,
      workConditions: null,
      quoteDiscriminator: '本体',
      netAmount: 1200,
      constructionKind: 'RENOVATION',
    });
    expect(serviceInput).not.toHaveProperty('readingConfirmation');
    expect(serviceInput).not.toHaveProperty('uploadSlotId');
    expect(serviceInput).not.toHaveProperty('projectId');
    expect(serviceInput.lineItems).toEqual([
      expect.objectContaining({
        workType: '',
        remarks: '',
        condition: null,
        classificationKey: null,
        quantityRowKey: null,
        referenceReason: null,
        conversion: null,
        category: 'DIRECT',
        isReference: false,
      }),
      expect.objectContaining({
        quantityRowKey: ' a  b ',
        conversion: { quantity: 2, unit: 'm2', unitPrice: 10, basis: '根拠' },
        isReference: true,
        referenceReason: '理由',
      }),
    ]);
  });
});

describe('register_received_quotation のサービスの誤りの替え方', () => {
  async function outcomeWhenCreateThrows(error: unknown) {
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ create: vi.fn().mockRejectedValue(error) })
    );
    return registerReceivedQuotation.execute(input(), ctx);
  }

  it('二重登録は既存の受領見積書の ID つきの DUPLICATE_ORIGINAL にする', async () => {
    const outcome = await outcomeWhenCreateThrows(
      new DuplicateOriginalError({
        id: EXISTING_ID,
        name: '既存',
        vendorName: '業者',
        submittedAt: '2026-11-01T00:00:00.000Z',
      })
    );
    expect(outcome).toEqual({
      ok: false,
      error: expect.objectContaining({
        code: 'DUPLICATE_ORIGINAL',
        retryable: false,
        existingId: EXISTING_ID,
      }),
    });
  });

  it('見積依頼と案件の不在は NOT_FOUND にする（再試行可の INTERNAL にしない）', async () => {
    for (const error of [
      new EstimateRequestNotFoundError(REQUEST_ID),
      new ProjectNotFoundError(PROJECT_ID),
    ]) {
      const outcome = await outcomeWhenCreateThrows(error);
      expect(outcome).toMatchObject({ ok: false, error: { code: 'NOT_FOUND', retryable: false } });
    }
  });

  it('確認の日時の誤りと検査の誤りは VALIDATION_FAILED にする', async () => {
    const confirmed = await outcomeWhenCreateThrows(new ReadingConfirmedAtInvalidError());
    expect(confirmed).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        fields: [{ path: 'readingConfirmation.confirmedAt' }],
      },
    });
    const validation = await outcomeWhenCreateThrows(new ValidationError('業者名は必須です'));
    expect(validation).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });

  it('予期しない例外は投げ直し、共通の手順が INTERNAL にして中身を出さない', async () => {
    const boom = new Error('connection to postgres://secret@db failed');
    await expect(outcomeWhenCreateThrows(boom)).rejects.toBe(boom);

    const tools = createReceivedQuotationTools(
      depsWith({ create: vi.fn().mockRejectedValue(boom) })
    );
    const register = tools.find((t) => t.name === 'register_received_quotation')!;
    const deps: RunToolDeps = {
      exportAudit: { record: vi.fn() },
      budget: createResultBudget({ tool: 'run', target: {}, paging: 'list' }),
      logger: { error: vi.fn() },
    };
    const result = await register.run(input(), ctx, deps);
    expect(result.isError).toBe(true);
    const block = result.content[0];
    const text = block?.type === 'text' ? block.text : '';
    expect(JSON.parse(text)).toMatchObject({ error: { code: 'INTERNAL', retryable: true } });
    expect(text).not.toContain('postgres');
    expect(deps.exportAudit.record).not.toHaveBeenCalled();
  });
});

describe('register_received_quotation の原本の添付（6.3）', () => {
  const duplicate = new DuplicateOriginalError({
    id: EXISTING_ID,
    name: '既存',
    vendorName: '業者',
    submittedAt: '2026-11-01T00:00:00.000Z',
  });

  it('アップロード先の ID があれば、指定の案件と用途で原本を取り出して作成に添え、成功の後に使用済みにする', async () => {
    const slots = slotServiceWith();
    const create = vi.fn().mockResolvedValue(saved({ fileSha256: 'a'.repeat(64) }));
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ create, uploadSlotService: slots })
    );

    const outcome = await registerReceivedQuotation.execute(input({ uploadSlotId: SLOT_ID }), ctx);

    expect(slots.claim).toHaveBeenCalledTimes(1);
    expect(slots.claim).toHaveBeenCalledWith(ctx, {
      slotId: SLOT_ID,
      projectId: PROJECT_ID,
      purpose: 'received_quotation_original',
    });
    expect(create).toHaveBeenCalledTimes(1);
    const serviceInput = create.mock.calls[0]![1];
    expect(serviceInput.file).toBe(ORIGINAL);
    expect(serviceInput).not.toHaveProperty('uploadSlotId');
    expect(slots.consume).toHaveBeenCalledTimes(1);
    expect(slots.consume).toHaveBeenCalledWith(SLOT_ID);
    expect(slots.release).not.toHaveBeenCalled();
    // 取り出し → 作成 → 使用済みの順
    const claimOrder = vi.mocked(slots.claim).mock.invocationCallOrder[0]!;
    const createOrder = create.mock.invocationCallOrder[0]!;
    const consumeOrder = vi.mocked(slots.consume).mock.invocationCallOrder[0]!;
    expect(claimOrder).toBeLessThan(createOrder);
    expect(createOrder).toBeLessThan(consumeOrder);
    expect(outcome).toMatchObject({ ok: true, data: { fileSha256: 'a'.repeat(64) } });
  });

  it('アップロード先の ID が無ければ、使用のサービスを呼ばずに原本なしで作る', async () => {
    const slots = slotServiceWith();
    const create = vi.fn().mockResolvedValue(saved());
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ create, uploadSlotService: slots })
    );
    await registerReceivedQuotation.execute(input(), ctx);
    expect(create.mock.calls[0]![1]).not.toHaveProperty('file');
    expect(slots.claim).not.toHaveBeenCalled();
    expect(slots.release).not.toHaveBeenCalled();
    expect(slots.consume).not.toHaveBeenCalled();
  });

  it('取り出せなければ（UPLOAD_SLOT_UNAVAILABLE）作成を呼ばず、戻しも使用済みもしない', async () => {
    const slots = slotServiceWith({
      claim: vi.fn().mockResolvedValue({
        ok: false,
        error: { code: 'UPLOAD_SLOT_UNAVAILABLE', message: 'x', retryable: false },
      }),
    });
    const create = vi.fn();
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ create, uploadSlotService: slots })
    );
    const outcome = await registerReceivedQuotation.execute(input({ uploadSlotId: SLOT_ID }), ctx);
    expect(outcome).toMatchObject({ ok: false, error: { code: 'UPLOAD_SLOT_UNAVAILABLE' } });
    expect(create).not.toHaveBeenCalled();
    expect(slots.release).not.toHaveBeenCalled();
    expect(slots.consume).not.toHaveBeenCalled();
  });

  it('判定に通らなければアップロード先を取り出さない', async () => {
    const guard = allowingGuard();
    vi.mocked(guard.authorize).mockResolvedValue({
      allowed: false,
      error: { code: 'FORBIDDEN', message: 'x', retryable: false },
    });
    const slots = slotServiceWith();
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ guard, uploadSlotService: slots })
    );
    const outcome = await registerReceivedQuotation.execute(input({ uploadSlotId: SLOT_ID }), ctx);
    expect(outcome).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(slots.claim).not.toHaveBeenCalled();
  });

  it('作成が二重登録で失敗したら上げ済みに戻し、使用済みにせず DUPLICATE_ORIGINAL を返す', async () => {
    const slots = slotServiceWith();
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ create: vi.fn().mockRejectedValue(duplicate), uploadSlotService: slots })
    );
    const outcome = await registerReceivedQuotation.execute(input({ uploadSlotId: SLOT_ID }), ctx);
    expect(outcome).toMatchObject({
      ok: false,
      error: { code: 'DUPLICATE_ORIGINAL', existingId: EXISTING_ID },
    });
    expect(slots.release).toHaveBeenCalledTimes(1);
    expect(slots.release).toHaveBeenCalledWith(SLOT_ID);
    expect(slots.consume).not.toHaveBeenCalled();
  });

  it('作成が予期しない例外で失敗したら上げ済みに戻し、元の例外を投げ直す', async () => {
    const boom = new Error('db down');
    const slots = slotServiceWith();
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ create: vi.fn().mockRejectedValue(boom), uploadSlotService: slots })
    );
    await expect(
      registerReceivedQuotation.execute(input({ uploadSlotId: SLOT_ID }), ctx)
    ).rejects.toBe(boom);
    expect(slots.release).toHaveBeenCalledWith(SLOT_ID);
    expect(slots.consume).not.toHaveBeenCalled();
  });

  it('戻しが投げても、元の結果（DUPLICATE_ORIGINAL）と元の例外を失わず、戻しの失敗を記録する', async () => {
    const releaseError = new Error('release failed');
    vi.mocked(logger.error).mockClear();
    const slots = slotServiceWith({ release: vi.fn().mockRejectedValue(releaseError) });
    const duplicateTool = createReceivedQuotationToolDefinitions(
      depsWith({ create: vi.fn().mockRejectedValue(duplicate), uploadSlotService: slots })
    ).registerReceivedQuotation;
    const outcome = await duplicateTool.execute(input({ uploadSlotId: SLOT_ID }), ctx);
    expect(outcome).toMatchObject({
      ok: false,
      error: { code: 'DUPLICATE_ORIGINAL', existingId: EXISTING_ID },
    });
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: releaseError, slotId: SLOT_ID }),
      expect.any(String)
    );

    const boom = new Error('db down');
    const boomTool = createReceivedQuotationToolDefinitions(
      depsWith({ create: vi.fn().mockRejectedValue(boom), uploadSlotService: slots })
    ).registerReceivedQuotation;
    await expect(boomTool.execute(input({ uploadSlotId: SLOT_ID }), ctx)).rejects.toBe(boom);
  });

  it('使用済みにするのが投げても、登録の成功を返し、戻さずに失敗を記録する', async () => {
    const consumeError = new Error('consume failed');
    vi.mocked(logger.error).mockClear();
    const slots = slotServiceWith({ consume: vi.fn().mockRejectedValue(consumeError) });
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({
        create: vi.fn().mockResolvedValue(saved({ fileSha256: 'b'.repeat(64) })),
        uploadSlotService: slots,
      })
    );
    const outcome = await registerReceivedQuotation.execute(input({ uploadSlotId: SLOT_ID }), ctx);
    expect(outcome).toMatchObject({
      ok: true,
      data: { receivedQuotationId: QUOTATION_ID, fileSha256: 'b'.repeat(64) },
    });
    expect(slots.release).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: consumeError, slotId: SLOT_ID }),
      expect.any(String)
    );
  });
});

describe('register_received_quotation の画面の規則で拒まれる入力とアップロード先（6.4）', () => {
  it('アップロード先の ID を添えても、明細行が画面の規則で拒まれれば VALIDATION_FAILED にし、取り出しも作成もしない', async () => {
    const slots = slotServiceWith();
    const create = vi.fn();
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ create, uploadSlotService: slots })
    );
    // 入力のスキーマを通らない値が実行に届いた場合（値引きの行の正の金額は画面の規則で拒まれる）
    const rejected = {
      ...input({ uploadSlotId: SLOT_ID }),
      lineItems: [
        {
          name: '値引き',
          sortOrder: 0,
          category: 'DISCOUNT' as const,
          amount: 100,
          isReference: false,
        },
      ],
    };

    const outcome = await registerReceivedQuotation.execute(rejected, ctx);

    expect(outcome).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        retryable: false,
        fields: [{ path: 'lineItems.0.amount' }],
      },
    });
    expect(slots.claim).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(slots.release).not.toHaveBeenCalled();
    expect(slots.consume).not.toHaveBeenCalled();
  });
});
