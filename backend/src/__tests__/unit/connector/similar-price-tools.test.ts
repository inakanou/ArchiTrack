/**
 * @fileoverview 似た過去単価の検索の操作の単体の試験（claude-connector タスク 4.5）
 *
 * - 候補を 1 件ずつ測って予算（145,000 文字）まで詰め、入らなかった候補は返さずに数を `omittedCount` で示す。
 *   出力の記録は実際に返した候補の明細行の ID と件数で行う（ResultBudget、3.1）
 * - 2,000 字を超える文字の欄は 2,000 字で切り、`truncatedFields` に欄の名前を示す
 * - 入力の前後の空白を除き、空の条件は指定なしとして、画面の API と同じ問い合わせでサービスを呼ぶ（8.1）
 * - 権限が無ければサービスを呼ばない
 *
 * Requirements (claude-connector): 8.1, 8.2, 8.4
 */

import { describe, it, expect, vi } from 'vitest';
import type { ConnectorGuard } from '../../../connector/connector-guard.js';
import type {
  ConnectorCallContext,
  RunToolDeps,
  ToolOutcome,
} from '../../../connector/connector.types.js';
import { createResultBudget, RESULT_MAX_CHARS } from '../../../connector/result-budget.js';
import { createToolError } from '../../../connector/tool-errors.js';
import {
  createSimilarPriceToolDefinitions,
  createSimilarPriceTools,
  type SearchSimilarPricesResult,
  type SimilarPriceToolDeps,
} from '../../../connector/tools/similar-price-tools.js';
import type { SimilarPriceCandidate } from '../../../services/unit-price-ledger/similar-price.service.js';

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

function guardOf(allowed: boolean): ConnectorGuard {
  return {
    requirePermission: vi
      .fn()
      .mockResolvedValue(
        allowed
          ? { allowed: true, projectId: null }
          : { allowed: false, error: createToolError('FORBIDDEN') }
      ),
    authorize: vi.fn(),
    hasPermission: vi.fn().mockResolvedValue(true),
    projectScopeWhere: vi.fn(),
  };
}

function candidate(index: number, textChars = 10): SimilarPriceCandidate {
  return {
    lineItemId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    vendorName: `業者${index}${'え'.repeat(textChars)}`,
    submittedAt: '2026-05-01',
    name: 'あ'.repeat(textChars),
    specification: 'い'.repeat(textChars),
    unit: '㎡',
    quantity: '1',
    category: 'DIRECT',
    classificationKeyMatched: false,
    adoption: 'UNKNOWN',
    readingStatus: 'UNCONFIRMED',
    isReference: false,
    referenceReason: null,
    allocation: {
      allocationStatus: 'ALLOCATED',
      unitPrice: '100',
      overheadAllocation: '0',
      discountAllocation: '0',
      appliedUnitPrice: '100',
      allocatable: true,
      applicable: true,
      unrounded: {
        unitPrice: '100',
        overheadAllocation: '0',
        discountAllocation: '0',
        appliedUnitPrice: '100',
      },
    },
    projectName: `案件${index}${'お'.repeat(textChars)}`,
    projectId: null,
    receivedQuotationId: null,
    ledgerSourcePath: 'う'.repeat(textChars),
  };
}

function depsOf(
  candidates: readonly SimilarPriceCandidate[],
  allowed = true
): SimilarPriceToolDeps & { similarPriceService: { search: ReturnType<typeof vi.fn> } } {
  return {
    guard: guardOf(allowed),
    similarPriceService: { search: vi.fn().mockResolvedValue([...candidates]) },
  };
}

function runDeps(): RunToolDeps {
  return {
    exportAudit: { record: vi.fn().mockResolvedValue({ ok: true, value: { recordId: 'r' } }) },
    budget: createResultBudget({ tool: 'run', target: {}, paging: 'packed' }),
    logger: { error: vi.fn() },
  };
}

function expectOk<T>(outcome: ToolOutcome<T>): Extract<ToolOutcome<T>, { ok: true }> {
  if (!outcome.ok) {
    throw new Error(`操作が失敗した: ${outcome.error.code}`);
  }
  return outcome;
}

describe('search_similar_prices の詰め方', () => {
  it('候補が予算に入りきらなければ、入る所まで返して入らなかった数を示す', async () => {
    // 1 件は 5 欄が 2,000 字で約 10,600 字。20 件で 145,000 文字を超える
    const all = Array.from({ length: 20 }, (_, i) => candidate(i, 5_000));
    const deps = depsOf(all);
    const { searchSimilarPrices } = createSimilarPriceToolDefinitions(deps);

    const outcome = expectOk(await searchSimilarPrices.execute({ name: '天井下地' }, ctx));
    const taken = outcome.data.candidates;
    expect(taken.length).toBeGreaterThan(0);
    expect(taken.length).toBeLessThan(20);
    expect(outcome.data.omittedCount).toBe(20 - taken.length);
    // 先頭から順に詰める（並び順を崩さない）
    expect(taken.map((c) => c.lineItemId)).toEqual(
      all.slice(0, taken.length).map((c) => c.lineItemId)
    );
    expect(JSON.stringify(outcome.data).length).toBeLessThanOrEqual(145_000);
    expect(outcome.export).toEqual({
      kind: 'connector_similar_prices',
      projectId: null,
      targetIds: taken.map((c) => c.lineItemId),
      itemCount: taken.length,
    });
  });

  it('2,000 字を超える文字の欄を切り、truncatedFields で示す', async () => {
    const deps = depsOf([candidate(0, 2_001), candidate(1)]);
    const { searchSimilarPrices } = createSimilarPriceToolDefinitions(deps);
    const outcome = expectOk(await searchSimilarPrices.execute({ name: '天井下地' }, ctx));
    const [first, second] = outcome.data.candidates;
    expect(first?.name).toHaveLength(2_000);
    expect(first?.truncatedFields).toEqual([
      'vendorName',
      'name',
      'specification',
      'projectName',
      'ledgerSourcePath',
    ]);
    expect(second).not.toHaveProperty('truncatedFields');
    expect(second).toEqual(candidate(1));
    expect(outcome.data.omittedCount).toBe(0);
  });

  it('共通の手順を通しても結果の上限を超えず、記録は返した件数になる', async () => {
    const all = Array.from({ length: 20 }, (_, i) => candidate(i, 5_000));
    const [tool] = createSimilarPriceTools(depsOf(all));
    const deps = runDeps();
    const result = await tool!.run({ name: '天井下地' }, ctx, deps);
    expect(result.isError).toBeUndefined();
    const block = result.content[0];
    const text = block?.type === 'text' ? block.text : '';
    expect(text.length).toBeLessThanOrEqual(RESULT_MAX_CHARS);
    const data = JSON.parse(text) as SearchSimilarPricesResult;
    expect(data.omittedCount).toBeGreaterThan(0);
    expect(vi.mocked(deps.exportAudit.record)).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        kind: 'connector_similar_prices',
        itemCount: data.candidates.length,
        externalClientId: 'client-1',
      }),
      expect.anything()
    );
  });
});

describe('search_similar_prices の問い合わせ', () => {
  it('前後の空白を除き、空の条件は指定なしにして、画面と同じ問い合わせでサービスを呼ぶ', async () => {
    const deps = depsOf([]);
    const [tool] = createSimilarPriceTools(deps);
    const result = await tool!.run(
      {
        name: '  天井下地 ',
        specification: '',
        unit: ' ㎡ ',
        classificationKey: '   ',
        workType: '内装',
        constructionKind: 'RENOVATION',
        siteLocation: '',
      },
      ctx,
      runDeps()
    );
    expect(result.isError).toBeUndefined();
    expect(deps.similarPriceService.search).toHaveBeenCalledWith(
      { name: '天井下地', unit: '㎡', workType: '内装', constructionKind: 'RENOVATION' },
      'user-1'
    );
  });

  it('権限が無ければ FORBIDDEN にし、サービスを呼ばない', async () => {
    const deps = depsOf([candidate(0)], false);
    const { searchSimilarPrices } = createSimilarPriceToolDefinitions(deps);
    const outcome = await searchSimilarPrices.execute({ name: '天井下地' }, ctx);
    expect(outcome).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(deps.guard.requirePermission).toHaveBeenCalledWith(ctx, 'estimate:update');
    expect(deps.similarPriceService.search).not.toHaveBeenCalled();
  });
});
