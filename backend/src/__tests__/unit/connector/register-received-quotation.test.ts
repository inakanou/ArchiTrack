/**
 * @fileoverview 受領見積書の登録の操作の単体の試験（claude-connector タスク 6.2）
 *
 * - 見積依頼の有無で判定の対象と登録の文脈を決める（見積依頼は案件との照合を ConnectorGuard に任せる）
 * - 確認済みと日時があれば CONFIRMED と経路 ArchiBench の入口、無ければ UNCONFIRMED。どちらも外部アプリを渡す
 * - 6.1 の変換（明細行と台帳の欄の '' の null 化、換算の組、省いた NET 金額の null）を行ってからサービスへ渡す
 * - サービスの誤りの替え方：二重登録 → DUPLICATE_ORIGINAL と既存の ID、見積依頼・案件の不在 → NOT_FOUND、
 *   検査の誤り → VALIDATION_FAILED。それ以外は投げ直し、共通の手順が INTERNAL にする
 * - アップロード先の ID は 6.3 まで受けず、サービスを呼ばずに VALIDATION_FAILED にする
 *
 * Requirements: 3.2, 10.1, 10.4, 10.5, 10.6, 10.7, 10.8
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
  ReceivedQuotationInfo,
  SaveResult,
} from '../../../services/received-quotation.service.js';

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

function depsWith(overrides: {
  guard?: ConnectorGuard;
  create?: ReceivedQuotationToolDeps['receivedQuotationService']['create'];
}): ReceivedQuotationToolDeps {
  return {
    guard: overrides.guard ?? allowingGuard(),
    receivedQuotationService: {
      findByProjectId: vi.fn(),
      findById: vi.fn(),
      countSharedOriginals: vi.fn(),
      create: overrides.create ?? vi.fn().mockResolvedValue(saved()),
    },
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

  it('アップロード先の ID は受けず、サービスを呼ばずに VALIDATION_FAILED にする', async () => {
    const create = vi.fn();
    const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions(
      depsWith({ create })
    );
    const outcome = await registerReceivedQuotation.execute(input({ uploadSlotId: SLOT_ID }), ctx);
    expect(outcome).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', fields: [{ path: 'uploadSlotId' }] },
    });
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
