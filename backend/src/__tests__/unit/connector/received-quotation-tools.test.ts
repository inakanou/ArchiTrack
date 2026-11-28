/**
 * @fileoverview 受領見積書の一覧と詳細の操作の単体の試験（claude-connector タスク 4.6）
 *
 * - 一覧は案件を親として判定し、見積依頼の無いものも含む `findByProjectId(…, { include: 'all' })` を読む（11.1）
 * - 一覧は見積日の新しい順、同点は ID の昇順に並べ、1 回 50 件で返す（サービスの並びは登録日時のため、
 *   操作の側でメモリ上で並べ替えて切り出す）
 * - 詳細は受領見積書を親として判定する（論理削除と、論理削除された見積依頼の配下は ConnectorGuard が不在にする）
 * - 判定の後に受領見積書が消え、サービスが null を返したとき、NOT_FOUND にして記録しない
 * - それ以外の例外は INTERNAL（再試行可）のまま（共通の手順に任せる）
 * - 明細行は並び順、同点は ID の昇順に並べる。同じ指紋の件数は 1 回目だけ数え、2 回目からは明細行だけを返す
 * - 読み取りの操作は 0 件でも出力の記録を返す（3.1）
 *
 * Requirements (claude-connector): 11.1, 11.2, 11.3, 11.4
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
import type {
  LineItemInfo,
  ProjectQuotationSummary,
  ReceivedQuotationInfo,
} from '../../../services/received-quotation.service.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const QUOTATION_ID = '22222222-2222-4222-8222-222222222222';
const SHA = 'a'.repeat(64);

const ctx: ConnectorCallContext = {
  principal: { userId: 'user-1', clientId: 'client-1', connectionId: 'conn-1', scopes: ['read'] },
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

function runDeps(): RunToolDeps & { exportAudit: { record: ReturnType<typeof vi.fn> } } {
  return {
    exportAudit: { record: vi.fn().mockResolvedValue({ ok: true, value: { recordId: 'r' } }) },
    budget: createResultBudget({ tool: 'run', target: {}, paging: 'list' }),
    logger: { error: vi.fn() },
  };
}

function errorOf(
  result: Awaited<ReturnType<ReturnType<typeof createReceivedQuotationTools>[number]['run']>>
) {
  expect(result.isError).toBe(true);
  const block = result.content[0];
  return (
    JSON.parse(block?.type === 'text' ? block.text : '') as {
      error: { code: string; retryable: boolean };
    }
  ).error;
}

function lineItem(id: string, sortOrder: number): LineItemInfo {
  return {
    id,
    receivedQuotationId: QUOTATION_ID,
    sortOrder,
    customCategory: null,
    workType: null,
    name: `明細-${id}`,
    specification: null,
    unit: '式',
    quantity: 1,
    unitPrice: 1000,
    amount: 1000,
    remarks: null,
    category: 'DIRECT',
    condition: null,
    conversion: null,
    classificationKey: null,
    quantityRowKey: null,
    isReference: false,
    referenceReason: null,
  };
}

function quotation(
  id: string,
  submittedAt: string,
  lineItems: LineItemInfo[] = []
): ReceivedQuotationInfo {
  return {
    id,
    estimateRequestId: null,
    name: `見積-${id}`,
    submittedAt: new Date(`${submittedAt}T00:00:00.000Z`),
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
    fileSha256: SHA,
    lineItems,
    totalAmount: null,
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: new Date('2026-11-01T00:00:00.000Z'),
  };
}

function summary(id: string, submittedAt: string): ProjectQuotationSummary {
  return {
    ...quotation(id, submittedAt),
    tradingPartnerName: '業者',
    estimateRequestName: null,
  };
}

function depsWith(overrides: {
  guard?: ConnectorGuard;
  findByProjectId?: ReceivedQuotationToolDeps['receivedQuotationService']['findByProjectId'];
  findById?: ReceivedQuotationToolDeps['receivedQuotationService']['findById'];
  countSharedOriginals?: ReceivedQuotationToolDeps['receivedQuotationService']['countSharedOriginals'];
  create?: ReceivedQuotationToolDeps['receivedQuotationService']['create'];
}): ReceivedQuotationToolDeps {
  return {
    guard: overrides.guard ?? allowingGuard(),
    receivedQuotationService: {
      findByProjectId: overrides.findByProjectId ?? vi.fn().mockResolvedValue([]),
      findById: overrides.findById ?? vi.fn(),
      countSharedOriginals: overrides.countSharedOriginals ?? vi.fn().mockResolvedValue(0),
      create: overrides.create ?? vi.fn(),
    },
    // 一覧と詳細はアップロード先を使わない
    uploadSlotService: { claim: vi.fn(), release: vi.fn(), consume: vi.fn() },
  };
}

describe('list_received_quotations', () => {
  it('案件を親として判定し、見積依頼の無いものも含めて読む。0 件でも出力の記録を返す', async () => {
    const guard = allowingGuard();
    const deps = depsWith({ guard });
    const { listReceivedQuotations } = createReceivedQuotationToolDefinitions(deps);
    const outcome = await listReceivedQuotations.execute({ projectId: PROJECT_ID }, ctx);
    expect(outcome).toMatchObject({
      ok: true,
      data: { receivedQuotations: [], total: 0 },
      export: {
        kind: 'connector_received_quotation_list',
        projectId: PROJECT_ID,
        targetIds: [],
        itemCount: 0,
      },
    });
    expect(guard.authorize).toHaveBeenCalledWith(ctx, 'estimate_request:read', {
      kind: 'project',
      projectId: PROJECT_ID,
    });
    expect(deps.receivedQuotationService.findByProjectId).toHaveBeenCalledWith(PROJECT_ID, {
      include: 'all',
    });
  });

  it('判定に通らなければ、読まずにその誤りを返す', async () => {
    const guard = allowingGuard();
    vi.mocked(guard.authorize).mockResolvedValue({
      allowed: false,
      error: { code: 'NOT_FOUND', message: 'x', retryable: false },
    });
    const deps = depsWith({ guard });
    const { listReceivedQuotations } = createReceivedQuotationToolDefinitions(deps);
    const outcome = await listReceivedQuotations.execute({ projectId: PROJECT_ID }, ctx);
    expect(outcome).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(deps.receivedQuotationService.findByProjectId).not.toHaveBeenCalled();
  });

  it('見積日の新しい順、同点は ID の昇順に並べ、1 回 50 件で返す', async () => {
    // サービスは登録日時の順で返すので、見積日の順とは限らない
    const rows = [
      summary('q-b', '2026-11-10'),
      summary('q-c', '2026-11-20'),
      summary('q-a', '2026-11-10'),
      ...Array.from({ length: 52 }, (_, i) =>
        summary(`r-${String(51 - i).padStart(2, '0')}`, '2026-10-01')
      ),
    ];
    const deps = depsWith({ findByProjectId: vi.fn().mockResolvedValue(rows) });
    const { listReceivedQuotations } = createReceivedQuotationToolDefinitions(deps);

    const first = await listReceivedQuotations.execute({ projectId: PROJECT_ID }, ctx);
    if (!first.ok) {
      throw new Error(first.error.code);
    }
    const expected = [
      'q-c',
      'q-a',
      'q-b',
      ...Array.from({ length: 52 }, (_, i) => `r-${String(i).padStart(2, '0')}`),
    ];
    expect(first.data.receivedQuotations.map((q) => q.id)).toEqual(expected.slice(0, 50));
    expect(first.data.total).toBe(55);
    expect(first.export).toMatchObject({ targetIds: expected.slice(0, 50) });

    const second = await listReceivedQuotations.execute(
      { projectId: PROJECT_ID, cursor: first.data.nextCursor },
      ctx
    );
    if (!second.ok) {
      throw new Error(second.error.code);
    }
    expect(second.data.receivedQuotations.map((q) => q.id)).toEqual(expected.slice(50));
    expect(second.data.nextCursor).toBeUndefined();
    expect(second.export).toMatchObject({ itemCount: 5 });
  });
});

describe('get_received_quotation', () => {
  it('受領見積書を親として判定し、同じ指紋の件数を判定の案件で数える', async () => {
    const guard = allowingGuard();
    const countSharedOriginals = vi.fn().mockResolvedValue(2);
    const deps = depsWith({
      guard,
      findById: vi.fn().mockResolvedValue(quotation(QUOTATION_ID, '2026-11-20')),
      countSharedOriginals,
    });
    const { getReceivedQuotation } = createReceivedQuotationToolDefinitions(deps);
    const outcome = await getReceivedQuotation.execute(
      { projectId: PROJECT_ID, receivedQuotationId: QUOTATION_ID },
      ctx
    );
    if (!outcome.ok) {
      throw new Error(outcome.error.code);
    }
    expect(guard.authorize).toHaveBeenCalledWith(ctx, 'estimate_request:read', {
      kind: 'receivedQuotation',
      projectId: PROJECT_ID,
      receivedQuotationId: QUOTATION_ID,
    });
    expect(countSharedOriginals).toHaveBeenCalledWith({
      id: QUOTATION_ID,
      projectId: PROJECT_ID,
      fileSha256: SHA,
    });
    expect(outcome.data.sharedOriginalCount).toBe(2);
    expect(outcome.data.lineItems).toEqual([]);
    // 明細行が 0 行でも出力を記録する
    expect(outcome.export).toEqual({
      kind: 'connector_received_quotation_detail',
      projectId: PROJECT_ID,
      targetIds: [QUOTATION_ID],
      itemCount: 0,
    });
  });

  it('findById が null を返せば NOT_FOUND にし、記録しない', async () => {
    const [, getReceivedQuotation] = createReceivedQuotationTools(
      depsWith({ findById: vi.fn().mockResolvedValue(null) })
    );
    const deps = runDeps();
    const error = errorOf(
      await getReceivedQuotation!.run(
        { projectId: PROJECT_ID, receivedQuotationId: QUOTATION_ID },
        ctx,
        deps
      )
    );
    expect(error).toMatchObject({ code: 'NOT_FOUND', retryable: false });
    expect(deps.exportAudit.record).not.toHaveBeenCalled();
    expect(deps.logger.error).not.toHaveBeenCalled();
  });

  it('ほかの例外は INTERNAL（再試行可）のままにする', async () => {
    const [, getReceivedQuotation] = createReceivedQuotationTools(
      depsWith({ findById: vi.fn().mockRejectedValue(new Error('db down')) })
    );
    const error = errorOf(
      await getReceivedQuotation!.run(
        { projectId: PROJECT_ID, receivedQuotationId: QUOTATION_ID },
        ctx,
        runDeps()
      )
    );
    expect(error).toMatchObject({ code: 'INTERNAL', retryable: true });
  });

  it('明細行は並び順、同点は ID の昇順に並べる', async () => {
    const items = [lineItem('l-c', 1), lineItem('l-b', 0), lineItem('l-a', 1), lineItem('l-d', 0)];
    const deps = depsWith({
      findById: vi.fn().mockResolvedValue(quotation(QUOTATION_ID, '2026-11-20', items)),
    });
    const { getReceivedQuotation } = createReceivedQuotationToolDefinitions(deps);
    const outcome = await getReceivedQuotation.execute(
      { projectId: PROJECT_ID, receivedQuotationId: QUOTATION_ID },
      ctx
    );
    if (!outcome.ok) {
      throw new Error(outcome.error.code);
    }
    expect(outcome.data.lineItems.map((l) => l.id)).toEqual(['l-b', 'l-d', 'l-a', 'l-c']);
    expect(outcome.export).toMatchObject({
      targetIds: [QUOTATION_ID, 'l-b', 'l-d', 'l-a', 'l-c'],
      itemCount: 4,
    });
  });

  it('2 回目からは明細行だけを返し、同じ指紋の件数を数えない', async () => {
    // 1 行 2,000 字の欄を 3 つ持つ明細行を 100 行（1 回に入らない）
    const long = 'あ'.repeat(2_000);
    const items = Array.from({ length: 100 }, (_, i) => ({
      ...lineItem(`l-${String(i).padStart(3, '0')}`, i),
      name: long,
      specification: long,
      remarks: long,
    }));
    const countSharedOriginals = vi.fn().mockResolvedValue(1);
    const deps = depsWith({
      findById: vi.fn().mockResolvedValue(quotation(QUOTATION_ID, '2026-11-20', items)),
      countSharedOriginals,
    });
    const { getReceivedQuotation } = createReceivedQuotationToolDefinitions(deps);
    const input = { projectId: PROJECT_ID, receivedQuotationId: QUOTATION_ID };
    const first = await getReceivedQuotation.execute(input, ctx);
    if (!first.ok) {
      throw new Error(first.error.code);
    }
    expect(first.data.receivedQuotation).toBeDefined();
    expect(typeof first.data.nextCursor).toBe('string');

    const second = await getReceivedQuotation.execute(
      { ...input, cursor: first.data.nextCursor },
      ctx
    );
    if (!second.ok) {
      throw new Error(second.error.code);
    }
    expect(second.data.receivedQuotation).toBeUndefined();
    expect(second.data.sharedOriginalCount).toBeUndefined();
    expect(second.data.receivedQuotationId).toBe(QUOTATION_ID);
    expect(second.data.lineItems[0]?.id).toBe(items[first.data.lineItems.length]?.id);
    expect(countSharedOriginals).toHaveBeenCalledTimes(1);
  });
});

describe('操作の名前と範囲', () => {
  it('一覧と詳細の読み取りの操作と、登録の書き込みの操作を、この順に返す', () => {
    const tools = createReceivedQuotationTools(depsWith({}));
    expect(tools.map((t) => [t.name, t.scope])).toEqual([
      ['list_received_quotations', 'read'],
      ['get_received_quotation', 'read'],
      ['register_received_quotation', 'write'],
    ]);
  });
});
