/**
 * 監査ログの画面に connector のアップロード先の発行の種別と、connector の出力の種別の表示名が出ること
 * （claude-connector タスク1.3。要件3.1・3.3）
 */

import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AuditLogViewer from '../../components/AuditLogViewer';
import { apiClient } from '../../api/client';
import { AuditLogs } from '../../pages/AuditLogs';
import type { AuditLog } from '../../types/audit-log.types';
import {
  CONNECTOR_AUDIT_ACTIONS,
  CONNECTOR_AUDIT_ACTION_LABELS,
  CONNECTOR_EXPORT_KIND_LABELS,
  getAuditLogDetailItems,
  getAuditLogTargetLabel,
} from '../../utils/audit-log-actions';

vi.mock('../../api/client', () => ({
  apiClient: {
    get: vi.fn(),
  },
}));

const UPLOAD_LABEL = '外部アプリのアップロード先の発行';

const expectedKindLabels = {
  connector_project_list: '外部アプリでの案件の一覧',
  connector_project_detail: '外部アプリでの案件の詳細',
  connector_site_survey_list: '外部アプリでの現場調査の一覧',
  connector_site_survey_detail: '外部アプリでの現場調査の詳細',
  connector_survey_images: '外部アプリでの調査写真',
  connector_original_image_urls: '外部アプリでの調査写真の原寸のURL',
  connector_similar_prices: '外部アプリでの似た単価の検索',
  connector_received_quotation_list: '外部アプリでの受領見積書の一覧',
  connector_received_quotation_detail: '外部アプリでの受領見積書の詳細',
} as const;

const kinds = Object.keys(expectedKindLabels) as (keyof typeof expectedKindLabels)[];

const uploadLog: AuditLog = {
  id: 'log-upload',
  actorId: 'user-1',
  actorEmail: 'user@example.com',
  action: 'CONNECTOR_UPLOAD_ISSUED',
  targetType: 'Project',
  targetId: 'project-1',
  ipAddress: '192.0.2.1',
  createdAt: '2026-11-28T00:00:00.000Z',
};

describe('connector のアップロード先の発行の種別（要件3.3）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /**
   * @requirement claude-connector/REQ-3.3
   */
  it('種別と日本語の表示名を持つ', () => {
    expect([...CONNECTOR_AUDIT_ACTIONS]).toEqual(['CONNECTOR_UPLOAD_ISSUED']);
    expect(CONNECTOR_AUDIT_ACTION_LABELS).toEqual({ CONNECTOR_UPLOAD_ISSUED: UPLOAD_LABEL });
  });

  /**
   * @requirement claude-connector/REQ-3.3
   */
  it('監査ログの画面の一覧と絞り込みに表示名が出る', async () => {
    vi.mocked(apiClient.get).mockResolvedValue([uploadLog]);

    render(<AuditLogs />);

    const table = await screen.findByRole('table');
    expect(within(table).getByText(UPLOAD_LABEL)).toBeInTheDocument();
    const option = screen.getByRole('option', { name: UPLOAD_LABEL });
    expect(option).toHaveValue('CONNECTOR_UPLOAD_ISSUED');
  });

  /**
   * @requirement claude-connector/REQ-3.3
   */
  it('監査ログの閲覧の部品に表示名が出る', () => {
    render(<AuditLogViewer logs={[uploadLog]} loading={false} />);

    const table = screen.getByRole('table');
    expect(within(table).getByText(UPLOAD_LABEL)).toBeInTheDocument();
  });
});

describe('connector の出力の種別の表示名（要件3.1）', () => {
  /**
   * @requirement claude-connector/REQ-3.1
   */
  it('9 種の出力の種別の日本語の表示名を過不足なく持つ', () => {
    expect(CONNECTOR_EXPORT_KIND_LABELS).toEqual(expectedKindLabels);
  });

  /**
   * @requirement claude-connector/REQ-3.1
   */
  it.each(['connector_project_list', 'connector_similar_prices'] as const)(
    '案件の無い %s の出力の記録の対象の欄は種別のコードでなく表示名を出す',
    (kind) => {
      expect(
        getAuditLogTargetLabel({
          targetType: 'DataExport',
          targetId: kind,
          metadata: { kind, projectId: null },
        })
      ).toBe(expectedKindLabels[kind]);
    }
  );

  it('connector でない案件の無い出力の対象の欄は従来どおり種別のコードを出す', () => {
    expect(
      getAuditLogTargetLabel({
        targetType: 'DataExport',
        targetId: 'audit_log_json',
        metadata: { kind: 'audit_log_json', projectId: null },
      })
    ).toBe('audit_log_json');
  });

  /**
   * @requirement claude-connector/REQ-3.1
   */
  it.each(kinds)('%s の出力の記録の詳細の欄に出力の種別の表示名を出す', (kind) => {
    expect(
      getAuditLogDetailItems({
        metadata: { kind, projectId: 'project-1', externalClientId: 'claude-connector' },
      })
    ).toContainEqual({ label: '出力の種別', value: expectedKindLabels[kind] });
  });

  it('connector でない出力の種別は詳細の欄に出さない（従来どおり）', () => {
    expect(getAuditLogDetailItems({ metadata: { kind: 'site_survey_report_pdf' } })).toEqual([]);
  });
});
