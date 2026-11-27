/**
 * @fileoverview 受領見積書の監査ログの metadata の出所（source）の型の単体試験（unit-price-ledger タスク1.4、
 * claude-connector タスク1.5）
 *
 * 取り込みは `ledger_import`、台帳の画面での修正・削除は `unit_price_ledger` を metadata の source に書く
 * （design.md の LedgerImportService・LedgerEditService）。Claude のコネクタからの登録は `claude_connector` と
 * 外部アプリの識別子（`externalClientId`）を書く（claude-connector の design.md の ReceivedQuotationService）。
 */
import { describe, it, expect, expectTypeOf } from 'vitest';
import type { Prisma } from '../../../generated/prisma/client.js';
import {
  RECEIVED_QUOTATION_AUDIT_SOURCES,
  type ReceivedQuotationAuditMetadata,
  type ReceivedQuotationAuditSource,
} from '../../../types/audit-log.types.js';

describe('受領見積書の監査ログの出所', () => {
  it('出所は取り込みと台帳の画面と Claude のコネクタの 3 つ', () => {
    expect(RECEIVED_QUOTATION_AUDIT_SOURCES).toEqual([
      'ledger_import',
      'unit_price_ledger',
      'claude_connector',
    ]);
    expectTypeOf<ReceivedQuotationAuditSource>().toEqualTypeOf<
      'ledger_import' | 'unit_price_ledger' | 'claude_connector'
    >();
  });

  it('metadata は監査ログの metadata（JSON）として渡せる', () => {
    const metadata: ReceivedQuotationAuditMetadata = { source: 'ledger_import' };
    const asJson: Prisma.InputJsonValue = metadata;

    expect(asJson).toEqual({ source: 'ledger_import' });
  });

  /**
   * @requirement claude-connector/REQ-3.2
   */
  it('Claude のコネクタの metadata は外部アプリの識別子を必ず持ち、単価台帳の出所は外部アプリを持たない', () => {
    const connector: ReceivedQuotationAuditMetadata = {
      source: 'claude_connector',
      externalClientId: 'client-abc',
    };
    const asJson: Prisma.InputJsonValue = connector;

    expect(asJson).toEqual({ source: 'claude_connector', externalClientId: 'client-abc' });
    expectTypeOf<ReceivedQuotationAuditMetadata>().toEqualTypeOf<
      | { source: 'ledger_import' | 'unit_price_ledger' }
      | { source: 'claude_connector'; externalClientId: string }
    >();
  });
});
