/**
 * @fileoverview 受領見積書の登録の、画面の経路と connector の経路の比べ（claude-connector タスク 6.2）
 *
 * 同じ入力を、画面の API の経路（`createReceivedQuotationSchema` → `parseLineItemsFromMultipart` →
 * `toCreateQuotationInput`）と connector の経路（`registerReceivedQuotationInputSchema` → 登録の実行）に通し、
 * サービスの create に渡る入力が、入口（origin）と読取の確認の状態（readingStatus）を除いて等しいことを確かめる。
 * 画面は FormData で受けるので、数の欄と明細行（JSON の文字）は FormData の形で渡す。
 *
 * Requirements (claude-connector): 10.1（画面と同じ欄・同じ検査で登録する）
 */

import { describe, it, expect, vi } from 'vitest';

// 経路のファイルは読み込み時に共有の PrismaClient を引くので、接続を作らない偽物に替える
vi.mock('../../../db.js', () => ({ default: vi.fn(() => ({})) }));

import type { ConnectorGuard } from '../../../connector/connector-guard.js';
import type { ConnectorCallContext } from '../../../connector/connector.types.js';
import { createReceivedQuotationToolDefinitions } from '../../../connector/tools/received-quotation-tools.js';
import { registerReceivedQuotationInputSchema } from '../../../connector/tools/received-quotation-tools.schemas.js';
import { toCreateQuotationInput } from '../../../routes/received-quotation.routes.js';
import {
  createReceivedQuotationSchema,
  parseLineItemsFromMultipart,
} from '../../../schemas/received-quotation.schema.js';
import type { CreateReceivedQuotationInput } from '../../../services/received-quotation.service.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const TRADING_PARTNER_ID = '66666666-6666-4666-8666-666666666666';

const ctx: ConnectorCallContext = {
  principal: { userId: 'user-1', clientId: 'client-1', connectionId: 'c', scopes: ['write'] },
  request: {
    requestId: 'req-1',
    method: 'POST',
    path: '/mcp',
    ipAddress: '203.0.113.1',
    userAgent: 'Claude-User/1.0',
  },
  now: new Date('2026-11-28T00:00:00.000Z'),
};

/** 明細行（画面は JSON の文字で、connector は配列で同じ中身を受ける） */
const LINE_ITEMS = [
  {
    // '' の欄・空白だけの欄・揃わない換算（欄はあるが値が空と空白だけ。一部だけ値のある換算は両方の経路が拒む）
    name: '空の欄',
    sortOrder: 0,
    customCategory: '',
    workType: '',
    specification: '  ',
    unit: '',
    quantity: 2,
    unitPrice: 100,
    amount: 999,
    remarks: '   ',
    condition: '',
    classificationKey: '',
    quantityRowKey: '',
    referenceReason: '   ',
    conversion: { quantity: null, unit: '', unitPrice: null, basis: '  ' },
  },
  {
    // 揃った換算・参考の印・前後に空白のある行のキー・金額の無い行
    name: '揃った換算',
    sortOrder: 1,
    category: 'OVERHEAD',
    quantity: 3,
    unitPrice: 50,
    condition: ' 条件 ',
    classificationKey: 'K-1',
    quantityRowKey: '  row/1  ',
    conversion: { quantity: 1.5, unit: 'm2', unitPrice: 100, basis: '面積で換算' },
    isReference: true,
    referenceReason: '参考の理由',
  },
  { name: '端数', sortOrder: 2, category: 'ROUNDING', amount: -3 },
  { name: '換算なし', sortOrder: 3, conversion: null },
];

/** origin と readingStatus を除いた、サービスへ渡る入力 */
function withoutEntryPoint(input: CreateReceivedQuotationInput) {
  const { origin: _origin, readingStatus: _readingStatus, ...rest } = input;
  return rest;
}

async function connectorCreateInput(
  raw: Record<string, unknown>
): Promise<CreateReceivedQuotationInput> {
  const create = vi.fn().mockResolvedValue({
    quotation: {
      id: 'q',
      fileSha256: null,
      readingStatus: 'UNCONFIRMED',
      readingConfirmationRoute: null,
    },
    sharedOriginalCount: 0,
  });
  const guard: ConnectorGuard = {
    requirePermission: vi.fn(),
    authorize: vi.fn().mockResolvedValue({ allowed: true, projectId: PROJECT_ID }),
    hasPermission: vi.fn().mockResolvedValue(true),
    projectScopeWhere: vi.fn(),
  };
  const { registerReceivedQuotation } = createReceivedQuotationToolDefinitions({
    guard,
    receivedQuotationService: {
      findByProjectId: vi.fn(),
      findById: vi.fn(),
      countSharedOriginals: vi.fn(),
      create,
    },
    // 画面との比べは原本なしの登録だけを使う
    uploadSlotService: { claim: vi.fn(), release: vi.fn(), consume: vi.fn() },
  });
  const outcome = await registerReceivedQuotation.execute(
    registerReceivedQuotationInputSchema.parse({ projectId: PROJECT_ID, ...raw }),
    ctx
  );
  expect(outcome.ok).toBe(true);
  expect(create).toHaveBeenCalledTimes(1);
  return create.mock.calls[0]![1] as CreateReceivedQuotationInput;
}

function screenCreateInput(
  formBody: Record<string, string>,
  lineItems: readonly unknown[]
): CreateReceivedQuotationInput {
  const body = createReceivedQuotationSchema.parse(formBody);
  return toCreateQuotationInput(
    body,
    undefined,
    parseLineItemsFromMultipart(JSON.stringify(lineItems))
  );
}

describe('画面の経路と connector の経路の比べ（10.1）', () => {
  it("'' の欄・空白だけの欄・揃わない換算・揃った換算・省いた netAmount で、サービスへ渡る入力が等しい", async () => {
    const screen = screenCreateInput(
      {
        name: '見積',
        submittedAt: '2026-11-20T00:00:00.000Z',
        // netAmount は省く
        vendorName: '  業者  ',
        quoteNumber: '',
        overallConditions: '   ',
        siteLocation: '',
        useType: '',
        workConditions: '  作業条件  ',
        constructionKind: 'RENOVATION',
        constructionPrice: '5000',
        distanceKm: '12.5',
        adoption: 'ADOPTED',
        confirmedAmount: '4000',
        quoteDiscriminator: '本体',
      },
      LINE_ITEMS
    );
    const connector = await connectorCreateInput({
      name: '見積',
      submittedAt: '2026-11-20T00:00:00.000Z',
      vendorName: '  業者  ',
      quoteNumber: '',
      overallConditions: '   ',
      siteLocation: '',
      useType: '',
      workConditions: '  作業条件  ',
      constructionKind: 'RENOVATION',
      constructionPrice: 5000,
      distanceKm: 12.5,
      adoption: 'ADOPTED',
      confirmedAmount: 4000,
      quoteDiscriminator: '本体',
      lineItems: LINE_ITEMS,
    });

    // 比べる値が変換を通ったことの確かめ（等しさが両方の素通しによるものでないこと）
    expect(screen).toMatchObject({ netAmount: null, quoteNumber: null, vendorName: '業者' });
    expect(screen.lineItems?.[0]).toMatchObject({ condition: null, conversion: null });

    expect(withoutEntryPoint(connector)).toEqual(withoutEntryPoint(screen));
    expect(connector.origin).toEqual({
      kind: 'archibench',
      readingConfirmedAt: null,
      externalClientId: 'client-1',
    });
    expect(screen.origin).toEqual({ kind: 'screen' });
  });

  it('取引先の ID と netAmount を渡す登録でも、サービスへ渡る入力が等しい', async () => {
    const screen = screenCreateInput(
      {
        name: '見積 2',
        submittedAt: '2026-11-21T00:00:00.000Z',
        netAmount: '1200',
        tradingPartnerId: TRADING_PARTNER_ID,
      },
      [{ name: '明細', sortOrder: 0, quantity: 1, unitPrice: 1000 }]
    );
    const connector = await connectorCreateInput({
      name: '見積 2',
      submittedAt: '2026-11-21T00:00:00.000Z',
      netAmount: 1200,
      tradingPartnerId: TRADING_PARTNER_ID,
      lineItems: [{ name: '明細', sortOrder: 0, quantity: 1, unitPrice: 1000 }],
    });
    expect(withoutEntryPoint(connector)).toEqual(withoutEntryPoint(screen));
    expect(connector).toMatchObject({ netAmount: 1200, tradingPartnerId: TRADING_PARTNER_ID });
  });
});
