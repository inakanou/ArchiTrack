/**
 * @fileoverview connector の操作の表の単体の試験（claude-connector タスク 7）
 *
 * 本物の操作の表（createConnectorTools）について、次を守る。
 * - 操作の名前の集まりが固定の 11 件と一致し、受領見積書の更新・削除・読取の確認の戻しの操作が無い（10.13）
 * - 範囲の内訳が固定（読み取り 9 件・書き込み 2 件）で、一覧に範囲が示される（説明の末尾と readOnlyHint。1.5）
 * - 読み取りの 9 件を 1 つずつ最小の結果（一覧は 0 件、詳細と写真は 1 件（受領見積書の詳細は明細行 1 行）、
 *   原寸の URL は写真 0 枚の調査）で回し、
 *   それぞれが null でない出力の記録を返す（全ての読み取りの操作が出力を記録する不変条件。3.1）
 *
 * - 受領見積書のサービスの遅延の解決は、呼ぶたびに解決し、解決できなければ操作を内部の失敗にする
 *
 * 依存の部品は偽物にする（実 DB と /mcp を通した確かめは connector-tool-table の統合の試験）。
 *
 * Requirements (claude-connector): 1.5, 2.2, 3.1, 10.13
 */

import { describe, it, expect, vi } from 'vitest';
import type { ConnectorGuard } from '../../../connector/connector-guard.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  RunToolDeps,
} from '../../../connector/connector.types.js';
import { createResultBudget } from '../../../connector/result-budget.js';
import {
  createConnectorTools,
  createLazyReceivedQuotationService,
  type ConnectorToolDeps,
} from '../../../connector/tools/connector-tools.js';
import type { ReceivedQuotationService } from '../../../services/received-quotation.service.js';
import type { ExportKind } from '../../../services/export-audit.service.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const SURVEY_ID = '22222222-2222-4222-8222-222222222222';
const EMPTY_SURVEY_ID = '33333333-3333-4333-8333-333333333333';
const IMAGE_ID = '44444444-4444-4444-8444-444444444444';
const QUOTATION_ID = '55555555-5555-4555-8555-555555555555';
const AT = new Date('2026-11-01T00:00:00.000Z');

/** 固定の操作の名前（読み取りの 9 件） */
const READ_TOOL_NAMES = [
  'list_projects',
  'get_project',
  'list_site_surveys',
  'get_site_survey',
  'get_survey_photos',
  'get_survey_photo_original_urls',
  'search_similar_prices',
  'list_received_quotations',
  'get_received_quotation',
] as const;

/** 固定の操作の名前（書き込みの 2 件） */
const WRITE_TOOL_NAMES = ['create_upload_slot', 'register_received_quotation'] as const;

const ctx: ConnectorCallContext = {
  principal: { userId: 'user-7', clientId: 'client-7', connectionId: 'conn-7', scopes: ['read'] },
  request: {
    requestId: 'req-7',
    method: 'POST',
    path: '/mcp',
    ipAddress: '203.0.113.7',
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

function surveyImage(id: string) {
  return {
    id,
    surveyId: SURVEY_ID,
    originalPath: `o/${id}.jpg`,
    thumbnailPath: `t/${id}.jpg`,
    annotatedThumbnailPath: null,
    fileName: `${id}.jpg`,
    fileSize: 1,
    width: 1,
    height: 1,
    displayOrder: 0,
    comment: null,
    includeInReport: false,
    createdAt: AT,
    hasAnnotations: false,
    hasDrawnAnnotations: false,
  };
}

function surveyDetail(id: string, imageIds: readonly string[]) {
  return {
    id,
    projectId: PROJECT_ID,
    name: '調査',
    surveyDate: AT,
    memo: null,
    thumbnailUrl: null,
    thumbnailImageId: null,
    thumbnailOriginalPath: null,
    annotatedThumbnailPath: null,
    imageCount: imageIds.length,
    createdAt: AT,
    updatedAt: AT,
    project: { id: PROJECT_ID, name: '案件' },
    images: imageIds.map(surveyImage),
  };
}

const person = { id: 'person-1', displayName: '担当' };

/** 最小の結果を返す偽の部品（一覧は 0 件、詳細と写真は 1 件、原寸の URL は写真 0 枚の調査） */
function minimalDeps(): ConnectorToolDeps {
  return {
    guard: allowingGuard(),
    projectService: {
      getProjects: vi.fn().mockResolvedValue({
        data: [],
        pagination: { page: 1, limit: 50, total: 0, totalPages: 0 },
      }),
      getProject: vi.fn().mockResolvedValue({
        id: PROJECT_ID,
        name: '案件',
        tradingPartner: null,
        salesPerson: person,
        siteAddress: null,
        status: 'PREPARING',
        statusLabel: '準備中',
        description: null,
        createdAt: AT,
        updatedAt: AT,
      }),
      getRelatedCounts: vi.fn().mockResolvedValue({ siteSurveys: 1, receivedQuotations: 1 }),
    },
    siteSurveyService: {
      findByProjectId: vi.fn().mockResolvedValue({
        data: [],
        pagination: { page: 1, limit: 50, total: 0, totalPages: 0 },
      }),
      findById: vi.fn(async (id: string) =>
        id === EMPTY_SURVEY_ID ? surveyDetail(id, []) : surveyDetail(id, [IMAGE_ID])
      ),
    },
    annotationService: { findByImageIds: vi.fn().mockResolvedValue({}) },
    photoRenderer: {
      renderBatch: vi.fn().mockResolvedValue({
        rendered: [
          {
            imageId: IMAGE_ID,
            photo: {
              image: { mimeType: 'image/jpeg', base64: 'AAAA' },
              annotated: false,
              width: 1,
              height: 1,
            },
          },
        ],
        remainingImageIds: [],
      }),
    },
    signedUrlService: { getSignedUrlWithValidation: vi.fn() },
    similarPriceService: { search: vi.fn().mockResolvedValue([]) },
    receivedQuotationService: {
      findByProjectId: vi.fn().mockResolvedValue([]),
      findById: vi.fn().mockResolvedValue({
        id: QUOTATION_ID,
        estimateRequestId: null,
        name: '見積',
        submittedAt: AT,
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
        lineItems: [
          {
            id: '66666666-6666-4666-8666-666666666666',
            receivedQuotationId: QUOTATION_ID,
            sortOrder: 0,
            customCategory: null,
            workType: null,
            name: '明細',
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
          },
        ],
        totalAmount: null,
        createdAt: AT,
        updatedAt: AT,
      }),
      countSharedOriginals: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
    },
    uploadSlotService: {
      issue: vi.fn(),
      claim: vi.fn(),
      release: vi.fn(),
      consume: vi.fn(),
    },
  };
}

/** 読み取りの操作ごとの最小の入力と、記録の種別と件数 */
const READ_CASES: ReadonlyArray<{
  readonly name: (typeof READ_TOOL_NAMES)[number];
  readonly input: Record<string, unknown>;
  readonly kind: ExportKind;
  readonly itemCount: number;
}> = [
  {
    name: 'list_projects',
    input: {},
    kind: 'connector_project_list',
    itemCount: 0,
  },
  {
    name: 'get_project',
    input: { projectId: PROJECT_ID },
    kind: 'connector_project_detail',
    itemCount: 1,
  },
  {
    name: 'list_site_surveys',
    input: { projectId: PROJECT_ID },
    kind: 'connector_site_survey_list',
    itemCount: 0,
  },
  {
    name: 'get_site_survey',
    input: { projectId: PROJECT_ID, siteSurveyId: SURVEY_ID },
    kind: 'connector_site_survey_detail',
    itemCount: 1,
  },
  {
    name: 'get_survey_photos',
    input: { siteSurveyId: SURVEY_ID, imageIds: [IMAGE_ID] },
    kind: 'connector_survey_images',
    itemCount: 1,
  },
  {
    name: 'get_survey_photo_original_urls',
    input: { siteSurveyId: EMPTY_SURVEY_ID },
    kind: 'connector_original_image_urls',
    itemCount: 0,
  },
  {
    name: 'search_similar_prices',
    input: { name: '天井下地' },
    kind: 'connector_similar_prices',
    itemCount: 0,
  },
  {
    name: 'list_received_quotations',
    input: { projectId: PROJECT_ID },
    kind: 'connector_received_quotation_list',
    itemCount: 0,
  },
  {
    name: 'get_received_quotation',
    input: { projectId: PROJECT_ID, receivedQuotationId: QUOTATION_ID },
    kind: 'connector_received_quotation_detail',
    itemCount: 1,
  },
];

function toolNamed(tools: readonly RegisteredTool[], name: string): RegisteredTool {
  const tool = tools.find((candidate) => candidate.name === name);
  if (tool === undefined) {
    throw new Error(`操作の表に ${name} が無い`);
  }
  return tool;
}

describe('操作の表の名前と範囲（1.5, 2.2, 10.13）', () => {
  it('名前の集まりが固定の 11 件と一致し、重なりが無い', () => {
    const names = createConnectorTools(minimalDeps()).map((tool) => tool.name);

    expect(names).toHaveLength(11);
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual([...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES].sort());
  });

  it('受領見積書の更新・削除・読取の確認の戻しの操作が無い', () => {
    const names = createConnectorTools(minimalDeps()).map((tool) => tool.name);

    for (const name of names) {
      expect(name).not.toMatch(/update|delete|remove|edit|revert|unconfirm|reset|undo/);
    }
    expect(names.filter((name) => name.includes('received_quotation'))).toEqual(
      expect.arrayContaining([
        'list_received_quotations',
        'get_received_quotation',
        'register_received_quotation',
      ])
    );
    expect(names.filter((name) => name.includes('received_quotation'))).toHaveLength(3);
  });

  it('読み取りの集まりが固定の 9 件、書き込みの集まりが固定の 2 件で、一覧に範囲が示される', () => {
    const tools = createConnectorTools(minimalDeps());
    const reads = tools.filter((tool) => tool.scope === 'read');
    const writes = tools.filter((tool) => tool.scope === 'write');

    expect(reads.map((tool) => tool.name).sort()).toEqual([...READ_TOOL_NAMES].sort());
    expect(writes.map((tool) => tool.name).sort()).toEqual([...WRITE_TOOL_NAMES].sort());
    for (const tool of reads) {
      expect(tool.meta.description).toMatch(/（範囲：読み取り）$/);
      expect(tool.meta.annotations.readOnlyHint).toBe(true);
    }
    for (const tool of writes) {
      expect(tool.meta.description).toMatch(/（範囲：書き込み）$/);
      expect(tool.meta.annotations.readOnlyHint).toBe(false);
    }
  });
});

describe('読み取りの操作の出力の記録（3.1）', () => {
  it('最小の結果を回す読み取りの操作が、表の読み取りの 9 件と過不足なく一致する（空回りで緑にしない）', () => {
    const reads = createConnectorTools(minimalDeps())
      .filter((tool) => tool.scope === 'read')
      .map((tool) => tool.name);

    expect(READ_CASES.map((c) => c.name).sort()).toEqual([...reads].sort());
    expect(READ_CASES).toHaveLength(9);
  });

  it.each(READ_CASES)(
    '$name は最小の結果でも null でない出力の記録（$kind・$itemCount 件）を返す',
    async ({ name, input, kind, itemCount }) => {
      const tools = createConnectorTools(minimalDeps());
      const deps = runDeps();

      const result = await toolNamed(tools, name).run(input, ctx, deps);

      expect(result.isError).not.toBe(true);
      expect(deps.exportAudit.record).toHaveBeenCalledTimes(1);
      const recorded = deps.exportAudit.record.mock.calls[0]?.[1] as {
        kind: ExportKind;
        itemCount: number;
        targetIds: string[];
      };
      expect(recorded).not.toBeNull();
      expect(recorded.kind).toBe(kind);
      expect(recorded.itemCount).toBe(itemCount);
      expect(deps.logger.error).not.toHaveBeenCalled();
    }
  );
});

describe('受領見積書のサービスの遅延の解決（ファイルの保存先が未設定でも経路を載せる）', () => {
  it('組み立てのときは解決せず、呼ぶたびに解決したサービスへ同じ引数で渡す', async () => {
    const resolved = {
      findByProjectId: vi.fn().mockResolvedValue(['list']),
      findById: vi.fn().mockResolvedValue('detail'),
      countSharedOriginals: vi.fn().mockResolvedValue(2),
      create: vi.fn().mockResolvedValue('created'),
    };
    const resolve = vi.fn(() => resolved as unknown as ReceivedQuotationService);

    const lazy = createLazyReceivedQuotationService(resolve);
    expect(resolve).not.toHaveBeenCalled();

    const args = ['a', 'b'] as unknown as Parameters<typeof lazy.findById>;
    await expect(
      lazy.findByProjectId(...(args as unknown as Parameters<typeof lazy.findByProjectId>))
    ).resolves.toEqual(['list']);
    await expect(lazy.findById(...args)).resolves.toBe('detail');
    await expect(
      lazy.countSharedOriginals(
        ...(args as unknown as Parameters<typeof lazy.countSharedOriginals>)
      )
    ).resolves.toBe(2);
    await expect(lazy.create(...(args as unknown as Parameters<typeof lazy.create>))).resolves.toBe(
      'created'
    );

    expect(resolve).toHaveBeenCalledTimes(4);
    for (const method of [
      resolved.findByProjectId,
      resolved.findById,
      resolved.countSharedOriginals,
      resolved.create,
    ]) {
      expect(method).toHaveBeenCalledWith('a', 'b');
    }
  });

  it('保存先が無くて解決が投げれば、呼び出しの時点で例外になり、操作は内部の失敗を返す', async () => {
    const lazy = createLazyReceivedQuotationService(() => {
      throw new Error('Storage provider is not configured');
    });
    expect(() =>
      lazy.findByProjectId(...([PROJECT_ID] as unknown as Parameters<typeof lazy.findByProjectId>))
    ).toThrow('Storage provider is not configured');

    const tools = createConnectorTools({ ...minimalDeps(), receivedQuotationService: lazy });
    const deps = runDeps();
    const result = await toolNamed(tools, 'list_received_quotations').run(
      { projectId: PROJECT_ID },
      ctx,
      deps
    );

    expect(result.isError).toBe(true);
    const block = result.content[0];
    const error = (
      JSON.parse(block?.type === 'text' ? block.text : '') as {
        error: { code: string; retryable: boolean };
      }
    ).error;
    expect(error).toMatchObject({ code: 'INTERNAL', retryable: true });
    expect(deps.exportAudit.record).not.toHaveBeenCalled();
  });
});
