/**
 * データ出力の記録の要求の検証スキーマ（exportRecordSchema）のテスト
 *
 * claude-connector タスク1.3:
 * - REQ-3.1: connector の出力の種別はサーバーの内部だけが記録し、`POST /api/v1/audit-logs/exports` の本文では受け付けない
 *
 * @module tests/unit/schemas/export-audit.schema
 */
import { describe, it, expect } from 'vitest';
import { exportRecordSchema } from '../../../schemas/export-audit.schema.js';
import { CONNECTOR_EXPORT_KINDS } from '../../../services/export-audit.service.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';

describe('exportRecordSchema - connector の出力の種別', () => {
  /**
   * @requirement claude-connector/REQ-3.1
   */
  it.each([
    'connector_project_list',
    'connector_project_detail',
    'connector_site_survey_list',
    'connector_site_survey_detail',
    'connector_survey_images',
    'connector_original_image_urls',
    'connector_similar_prices',
    'connector_received_quotation_list',
    'connector_received_quotation_detail',
  ])('本文の種別 %s を案件の有無によらず拒む', (kind) => {
    for (const projectId of [PROJECT_ID, null]) {
      const result = exportRecordSchema.safeParse({
        kind,
        projectId,
        targetIds: ['data-1'],
        itemCount: 1,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((issue) => issue.path[0] === 'kind')).toBe(true);
      }
    }
  });

  it('connector の種別の一覧の全てを拒む', () => {
    expect(CONNECTOR_EXPORT_KINDS).toHaveLength(9);
    for (const kind of CONNECTOR_EXPORT_KINDS) {
      expect(
        exportRecordSchema.safeParse({ kind, projectId: PROJECT_ID, targetIds: [], itemCount: 0 })
          .success
      ).toBe(false);
    }
  });

  it('画面で生成する出力の種別は従来どおり受け付ける', () => {
    expect(
      exportRecordSchema.safeParse({
        kind: 'site_survey_report_pdf',
        projectId: PROJECT_ID,
        targetIds: ['survey-1'],
        itemCount: 1,
      }).success
    ).toBe(true);
    expect(
      exportRecordSchema.safeParse({
        kind: 'audit_log_json',
        projectId: null,
        targetIds: ['log-1'],
        itemCount: 1,
      }).success
    ).toBe(true);
  });
});
