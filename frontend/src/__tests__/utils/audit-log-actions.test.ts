/**
 * 監査ログの対象の欄の表示のテスト
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  AUDIT_ACTION_GROUPS,
  AUDIT_ACTION_LABELS,
  CLAUDE_VISION_AUDIT_ACTIONS,
  CLAUDE_VISION_AUDIT_ACTION_LABELS,
  PROJECT_PURGE_AUDIT_ACTIONS,
  PROJECT_PURGE_AUDIT_ACTION_LABELS,
  TWO_FACTOR_BACKUP_CODE_AUDIT_ACTIONS,
  TWO_FACTOR_BACKUP_CODE_AUDIT_ACTION_LABELS,
  getAuditLogDetailItems,
  getAuditLogTargetLabel,
} from '../../utils/audit-log-actions';

describe('外部の AI での読み取りの送信の種別', () => {
  /**
   * @requirement estimate-request/REQ-49.7 送信の記録を監査ログ画面で種別の名前で表示できる
   */
  it('送信の記録の種別と表示名を持つ', () => {
    expect(CLAUDE_VISION_AUDIT_ACTIONS).toEqual(['CLAUDE_VISION_SENT']);
    expect(CLAUDE_VISION_AUDIT_ACTION_LABELS.CLAUDE_VISION_SENT).toBe('外部AIでの読み取りの送信');
  });

  it('送信の記録の対象の欄は機能（対象の ID）を表示する', () => {
    expect(
      getAuditLogTargetLabel({
        targetType: 'ClaudeVision',
        targetId: 'received_quotation',
        metadata: { feature: 'received_quotation', imageCount: 2, outcome: 'success' },
      })
    ).toBe('received_quotation');
  });
});

describe('プロジェクトの完全削除の種別', () => {
  /**
   * @requirement project-management/REQ-46.6 完全削除の記録を監査ログ画面で種別の名前で表示できる
   */
  it('完全削除の記録の種別と表示名を持つ', () => {
    expect(PROJECT_PURGE_AUDIT_ACTIONS).toContain('PROJECT_PURGED');
    expect(PROJECT_PURGE_AUDIT_ACTION_LABELS.PROJECT_PURGED).toBe('プロジェクトの完全削除');
  });
});

describe('プロジェクトの完全削除の失敗の扱いの種別', () => {
  /**
   * @requirement project-management/REQ-46.11 対象外化の記録を監査ログ画面で種別の名前で表示できる
   * @requirement project-management/REQ-46.14 対象への復帰の記録を監査ログ画面で種別の名前で表示できる
   * @requirement project-management/REQ-46.15 定期処理の結果の記録を監査ログ画面で種別の名前で表示できる
   */
  it('完全削除の種別の並びに失敗の扱いの 3 つの種別を足す', () => {
    expect(PROJECT_PURGE_AUDIT_ACTIONS).toEqual([
      'PROJECT_PURGED',
      'PROJECT_PURGE_EXCLUDED',
      'PROJECT_PURGE_REQUEUED',
      'PROJECT_PURGE_RUN_COMPLETED',
    ]);
  });

  it.each([
    ['PROJECT_PURGE_EXCLUDED', 'プロジェクトの完全削除の対象外化'],
    ['PROJECT_PURGE_REQUEUED', 'プロジェクトの完全削除の対象への復帰'],
    ['PROJECT_PURGE_RUN_COMPLETED', 'プロジェクトの完全削除の定期処理の結果'],
  ] as const)(
    '%s の表示名は「%s」で、未知の種別として種別のコードのままにならない',
    (action, label) => {
      expect(PROJECT_PURGE_AUDIT_ACTION_LABELS[action]).toBe(label);
      expect(PROJECT_PURGE_AUDIT_ACTION_LABELS[action]).not.toBe(action);
    }
  );

  it('定期処理の結果の記録の対象の欄は回の開始の日時（対象の ID）を表示する', () => {
    expect(
      getAuditLogTargetLabel({
        targetType: 'ProjectPurgeRun',
        targetId: '2026-11-11T03:00:00.000Z',
        metadata: { purged: 0, failed: 0, excluded: 0, remainingCandidates: 0 },
      })
    ).toBe('2026-11-11T03:00:00.000Z');
  });
});

describe('getAuditLogTargetLabel', () => {
  describe('招待の記録', () => {
    /**
     * @requirement user-authentication/REQ-40.12
     */
    it.each(['INVITATION_CREATED', 'INVITATION_REVOKED', 'INVITATION_RESENT'])(
      '%s の記録は招待の ID でなく招待先のメールアドレスを返す',
      () => {
        expect(
          getAuditLogTargetLabel({
            targetType: 'Invitation',
            targetId: 'invitation-id-1',
            metadata: { email: 'invitee@example.com', inviterId: 'admin-1' },
          })
        ).toBe('invitee@example.com');
      }
    );

    /**
     * @requirement user-authentication/REQ-40.12
     */
    it('対象の名前があっても招待先のメールアドレスを返す', () => {
      expect(
        getAuditLogTargetLabel({
          targetType: 'Invitation',
          targetId: 'invitation-id-1',
          targetName: '別の名前',
          metadata: { email: 'invitee@example.com' },
        })
      ).toBe('invitee@example.com');
    });

    /**
     * @requirement user-authentication/REQ-40.12
     */
    it.each([
      ['付帯情報が無い', undefined],
      ['メールアドレスが無い', { inviterId: 'admin-1' }],
      ['メールアドレスが空', { email: '' }],
      ['メールアドレスが文字列でない', { email: 123 }],
    ])('%s記録は従来どおり招待の ID を返す', (_, metadata) => {
      expect(
        getAuditLogTargetLabel({
          targetType: 'Invitation',
          targetId: 'invitation-id-1',
          metadata,
        })
      ).toBe('invitation-id-1');
    });
  });

  describe('他の種別の記録', () => {
    /**
     * @requirement user-authentication/REQ-40.12
     */
    it('付帯情報にメールアドレスがあっても対象の名前を返す', () => {
      expect(
        getAuditLogTargetLabel({
          targetType: 'user',
          targetId: 'user-1',
          targetName: '山田太郎',
          metadata: { email: 'nobody@example.com' },
        })
      ).toBe('山田太郎');
    });

    /**
     * @requirement user-authentication/REQ-40.12
     */
    it('対象の名前が無ければ対象の ID を返す', () => {
      expect(
        getAuditLogTargetLabel({
          targetType: 'user',
          targetId: 'unknown-email',
          metadata: { email: 'nobody@example.com' },
        })
      ).toBe('unknown-email');
    });

    it('対象の名前も ID も無ければ「-」を返す', () => {
      expect(getAuditLogTargetLabel({})).toBe('-');
    });
  });
});

describe('監査ログの詳細の欄に出す付帯情報（要件40.13）', () => {
  /**
   * @requirement user-authentication/REQ-40.13
   */
  it('ユーザーエージェント・結果・理由・外部アプリ・範囲だけを決まった順で出し、メールアドレス等は出さない', () => {
    expect(
      getAuditLogDetailItems({
        metadata: {
          email: 'secret@example.com',
          scopes: ['read', 'write'],
          clientId: 'claude-connector',
          reason: 'USER_REVOKED',
          result: 'success',
          userAgent: 'Mozilla/5.0',
          ipAddress: '192.0.2.1',
          occurredAt: '2026-11-25T00:00:00.000Z',
          reuseKind: 'refresh',
        },
      })
    ).toEqual([
      { label: 'ユーザーエージェント', value: 'Mozilla/5.0' },
      { label: '結果', value: 'success' },
      { label: '理由', value: 'USER_REVOKED' },
      { label: '外部アプリ', value: 'claude-connector' },
      { label: '範囲', value: 'read write' },
    ]);
  });

  it('文字列か文字列の配列でない値・空の値と、付帯情報の無い記録は出さない', () => {
    expect(
      getAuditLogDetailItems({
        metadata: {
          userAgent: '',
          result: { nested: true },
          reason: null,
          clientId: 42,
          scopes: [],
        },
      })
    ).toEqual([]);
    expect(getAuditLogDetailItems({ metadata: { scopes: ['read', 1] } })).toEqual([]);
    expect(getAuditLogDetailItems({})).toEqual([]);
  });
});

describe('監査ログの詳細の外部アプリの欄（claude-connector 要件3.7）', () => {
  /**
   * @requirement claude-connector/REQ-3.7
   */
  it.each([
    ['externalClientId', { externalClientId: 'claude-connector', externalAppName: 'Claude' }],
    ['clientId', { clientId: 'claude-connector', externalAppName: 'Claude' }],
  ])('%s と名称があれば「名称（識別子）」を 1 つの欄で出す', (_key, metadata) => {
    expect(getAuditLogDetailItems({ metadata })).toEqual([
      { label: '外部アプリ', value: 'Claude（claude-connector）' },
    ]);
  });

  /**
   * @requirement claude-connector/REQ-3.7
   */
  it.each([
    ['externalClientId', { externalClientId: 'removed-app' }],
    ['clientId', { clientId: 'removed-app' }],
  ])('名称が無ければ %s の識別子だけを出す', (_key, metadata) => {
    expect(getAuditLogDetailItems({ metadata })).toEqual([
      { label: '外部アプリ', value: 'removed-app' },
    ]);
  });

  /**
   * @requirement claude-connector/REQ-3.7
   */
  it('外部アプリの欄は他の欄と同じ順の位置に 1 つだけ出す', () => {
    expect(
      getAuditLogDetailItems({
        metadata: {
          userAgent: 'Mozilla/5.0',
          externalClientId: 'claude-connector',
          clientId: 'claude-connector',
          externalAppName: 'Claude',
          scopes: ['read'],
        },
      })
    ).toEqual([
      { label: 'ユーザーエージェント', value: 'Mozilla/5.0' },
      { label: '外部アプリ', value: 'Claude（claude-connector）' },
      { label: '範囲', value: 'read' },
    ]);
  });

  it('識別子の無い記録は名称だけがあっても外部アプリの欄を出さない', () => {
    expect(getAuditLogDetailItems({ metadata: { externalAppName: 'Claude' } })).toEqual([]);
  });
});

describe('原寸の URL の発行の記録の期限（claude-connector 要件3.3・7.2。2026-11-28 の利用者の判断）', () => {
  const connectorKinds = [
    'connector_project_list',
    'connector_project_detail',
    'connector_site_survey_list',
    'connector_site_survey_detail',
    'connector_survey_images',
    'connector_similar_prices',
    'connector_received_quotation_list',
    'connector_received_quotation_detail',
  ] as const;

  /**
   * @requirement claude-connector/REQ-3.3
   */
  it('原寸の URL の発行の記録は、出力の種別の次に期限 900 秒を出す（記録の形は変えない）', () => {
    expect(
      getAuditLogDetailItems({
        metadata: {
          kind: 'connector_original_image_urls',
          projectId: 'project-1',
          externalClientId: 'claude-connector',
          externalAppName: 'Claude',
        },
      })
    ).toEqual([
      { label: '出力の種別', value: '外部アプリでの調査写真の原寸のURL' },
      { label: '期限', value: '900 秒' },
      { label: '外部アプリ', value: 'Claude（claude-connector）' },
    ]);
  });

  /**
   * @requirement claude-connector/REQ-3.3
   */
  it.each(connectorKinds)('%s の出力の記録には期限を出さない', (kind) => {
    expect(
      getAuditLogDetailItems({ metadata: { kind, externalClientId: 'claude-connector' } })
    ).not.toContainEqual(expect.objectContaining({ label: '期限' }));
  });

  it('connector でない出力の記録には期限を出さない', () => {
    expect(getAuditLogDetailItems({ metadata: { kind: 'site_survey_report_pdf' } })).toEqual([]);
  });
});

describe('アップロード先の発行の記録の期限（claude-connector 要件3.3。2026-11-28 の利用者の判断）', () => {
  const expiresAt = '2026-11-28T03:05:00.000Z';
  const uploadIssuedMetadata = {
    externalClientId: 'claude-connector',
    externalAppName: 'Claude',
    projectId: 'project-1',
    purpose: 'received_quotation_original',
    expiresAt,
    slotId: 'slot-1',
  };

  /**
   * @requirement claude-connector/REQ-3.3
   */
  it('アップロード先の発行の記録は、metadata.expiresAt を画面の日時の表示の形で期限として出す', () => {
    const items = getAuditLogDetailItems({
      action: 'CONNECTOR_UPLOAD_ISSUED',
      metadata: uploadIssuedMetadata,
    });
    // 画面の日時の欄（記録の日時）と同じ形（toLocaleString('ja-JP')）
    const shown = new Date(expiresAt).toLocaleString('ja-JP');
    expect(items).toEqual([
      { label: '期限', value: shown },
      { label: '外部アプリ', value: 'Claude（claude-connector）' },
    ]);
    expect(shown).not.toBe(expiresAt);
    expect(shown).toMatch(/^2026\/11\/2[78] \d{1,2}:\d{2}:\d{2}$/);
  });

  /**
   * @requirement claude-connector/REQ-3.3
   */
  it('ほかの種別の記録は、metadata.expiresAt があっても期限を出さない', () => {
    for (const action of ['DATA_EXPORTED', 'CONSENT_GRANTED', 'PERMISSION_CHECK_FAILED'] as const) {
      expect(
        getAuditLogDetailItems({ action, metadata: uploadIssuedMetadata }),
        action
      ).not.toContainEqual(expect.objectContaining({ label: '期限' }));
    }
    expect(getAuditLogDetailItems({ metadata: uploadIssuedMetadata })).not.toContainEqual(
      expect.objectContaining({ label: '期限' })
    );
  });

  /**
   * @requirement claude-connector/REQ-3.3
   */
  it('アップロード先の発行の記録でも、expiresAt が日時として読めなければ期限を出さない', () => {
    for (const value of [undefined, '', 'not-a-date', 1234]) {
      expect(
        getAuditLogDetailItems({
          action: 'CONNECTOR_UPLOAD_ISSUED',
          metadata: { ...uploadIssuedMetadata, expiresAt: value },
        }),
        String(value)
      ).toEqual([{ label: '外部アプリ', value: 'Claude（claude-connector）' }]);
    }
  });
});

describe('2FA のバックアップコードの使用の種別', () => {
  /**
   * @requirement user-authentication/REQ-40.3: 2FA検証（バックアップコード）の成功を記録し監査ログ画面で種別の名前で表示できる
   */
  it('backend が記録する種別と表示名を持つ', () => {
    expect(TWO_FACTOR_BACKUP_CODE_AUDIT_ACTIONS).toEqual(['TWO_FACTOR_BACKUP_CODE_USED']);
    expect(TWO_FACTOR_BACKUP_CODE_AUDIT_ACTION_LABELS.TWO_FACTOR_BACKUP_CODE_USED).toBe(
      '2FAバックアップコード使用'
    );
  });
});

/**
 * 全種別の表示名と絞り込みの並び（user-authentication タスク83.1）
 *
 * @requirement user-authentication/REQ-53.1
 * @requirement user-authentication/REQ-53.3
 */
describe('監査ログの全種別の定義', () => {
  /** ソースの `export type AuditLogAction` の型の定義から種別を読む（注釈は除く） */
  const actionsOf = (relativePath: string): string[] => {
    const source = readFileSync(join(__dirname, relativePath), 'utf-8').replace(
      /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
      ''
    );
    const body = source.slice(source.indexOf('export type AuditLogAction'));
    return [...body.slice(0, body.indexOf(';')).matchAll(/'([A-Z0-9_]+)'/g)].map((m) => m[1]!);
  };
  const backendActions = actionsOf('../../../../backend/src/types/audit-log.types.ts');
  const groupedActions: string[] = AUDIT_ACTION_GROUPS.flatMap((group) => [...group.actions]);

  it('backend の種別と frontend の型の種別が同じ集合である', () => {
    expect(backendActions.length).toBeGreaterThan(90);
    expect(actionsOf('../../types/audit-log.types.ts').sort()).toEqual([...backendActions].sort());
  });

  it('絞り込みの分類は backend の全種別を 1 回ずつ持つ', () => {
    expect([...groupedActions].sort()).toEqual([...backendActions].sort());
  });

  it('全種別に日本語を含む表示名があり、重ならない', () => {
    const labels = backendActions.map(
      (action) => (AUDIT_ACTION_LABELS as Record<string, string>)[action] ?? ''
    );
    expect(labels.filter((label) => !/[\u3040-\u30ff\u4e00-\u9fff]/.test(label))).toEqual([]);
    expect(new Set(labels).size).toBe(labels.length);
  });
});
