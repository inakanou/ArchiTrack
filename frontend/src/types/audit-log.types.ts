/**
 * AuditLog型定義ファイル
 *
 * 監査ログ機能に関する型定義を提供します。
 */

/**
 * 監査ログアクション種別
 */
export type AuditLogAction =
  | 'ROLE_CREATED'
  | 'ROLE_UPDATED'
  | 'ROLE_DELETED'
  | 'PERMISSION_ASSIGNED'
  | 'PERMISSION_REVOKED'
  | 'USER_ROLE_ASSIGNED'
  | 'USER_ROLE_REVOKED'
  | 'PERMISSION_CHECK_FAILED'
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILED'
  | 'LOGOUT'
  | 'PASSWORD_CHANGED'
  // 2FA の設定の開始（秘密鍵・QR コードの発行。backend の TwoFactorService.setupTwoFactor が記録する）
  | 'TWO_FACTOR_SETUP_STARTED'
  | 'TWO_FACTOR_ENABLED'
  | 'TWO_FACTOR_DISABLED'
  // 招待の作成・取り消し（要件40.5。表示名と絞り込みの並びは utils/audit-log-actions.ts）
  | 'INVITATION_CREATED'
  | 'INVITATION_REVOKED'
  // ユーザーの削除（要件40.6。表示名と絞り込みの並びは utils/audit-log-actions.ts）
  | 'USER_DELETED'
  // セキュリティ是正（要件40.1。表示名と絞り込みの並びは utils/audit-log-actions.ts）
  | 'LOGIN_LOCKED'
  | 'TWO_FACTOR_VERIFIED'
  | 'TWO_FACTOR_FAILED'
  | 'LOGOUT_ALL'
  | 'REFRESH_TOKEN_REUSE_DETECTED'
  | 'INVITATION_RESENT'
  | 'INVITATION_ACCEPTED'
  | 'USER_DEACTIVATED'
  | 'USER_REACTIVATED'
  | 'USER_AUTO_DEACTIVATED'
  | 'TWO_FACTOR_RESET_BY_ADMIN'
  | 'TWO_FACTOR_REENROLLED'
  // 2FA のバックアップコードの使用（要件40.3。backend の TwoFactorService が記録する。表示名は utils/audit-log-actions.ts）
  | 'TWO_FACTOR_BACKUP_CODE_USED'
  | 'PROJECT_SCOPE_DENIED'
  | 'DATA_EXPORTED'
  | 'OPERATIONAL_SETTING_CHANGED'
  | 'AUDIT_ARCHIVE_CREATED'
  | 'AUDIT_ARCHIVE_FAILED'
  | 'AUDIT_ARCHIVE_RESTORED'
  // 外部の AI での読み取り（Claude Vision）の送信（estimate-request の 49.7。表示名は utils/audit-log-actions.ts）
  | 'CLAUDE_VISION_SENT'
  // 論理削除から保持期間を過ぎたプロジェクトの完全削除（project-management 要件46.6。表示名は utils/audit-log-actions.ts）
  | 'PROJECT_PURGED'
  // 完全削除の失敗の扱い（対象外化・対象への復帰・定期処理の結果。project-management 要件46.11・46.14・46.15）
  | 'PROJECT_PURGE_EXCLUDED'
  | 'PROJECT_PURGE_REQUEUED'
  | 'PROJECT_PURGE_RUN_COMPLETED'
  // 外部アプリの接続（user-authentication 要件51.7。表示名は utils/audit-log-actions.ts）
  | 'CONSENT_GRANTED'
  | 'CONSENT_DENIED'
  | 'CONNECTION_REPLACED'
  | 'CONNECTION_ENDED'
  | 'TOKEN_REUSE_DETECTED'
  | 'REFRESH_GRACE_APPLIED'
  // Claude 向けの connector のアップロード先の発行（claude-connector 要件3.3。表示名は utils/audit-log-actions.ts）
  | 'CONNECTOR_UPLOAD_ISSUED'
  // 業務の操作の記録（要件53.1。表示名は utils/audit-log-actions.ts）
  | 'PERMISSION_CREATED'
  | 'PERMISSION_DELETED'
  | 'USER_CREATED'
  | 'USER_UPDATED'
  | 'PASSWORD_RESET_REQUESTED'
  | 'PASSWORD_RESET_COMPLETED'
  | 'PROJECT_CREATED'
  | 'PROJECT_UPDATED'
  | 'PROJECT_DELETED'
  | 'PROJECT_STATUS_CHANGED'
  | 'TRADING_PARTNER_CREATED'
  | 'TRADING_PARTNER_UPDATED'
  | 'TRADING_PARTNER_DELETED'
  | 'TRADING_PARTNER_PERSONAL_DATA_ERASED'
  | 'COMPANY_INFO_CREATED'
  | 'COMPANY_INFO_UPDATED'
  | 'SITE_SURVEY_CREATED'
  | 'SITE_SURVEY_UPDATED'
  | 'SITE_SURVEY_DELETED'
  | 'QUANTITY_TABLE_CREATED'
  | 'QUANTITY_TABLE_UPDATED'
  | 'QUANTITY_TABLE_DELETED'
  | 'QUANTITY_TABLE_COPIED'
  | 'QUANTITY_TABLE_BULK_SAVED'
  | 'QUANTITY_GROUP_CREATED'
  | 'QUANTITY_GROUP_UPDATED'
  | 'QUANTITY_GROUP_DELETED'
  | 'QUANTITY_GROUP_COPIED'
  | 'QUANTITY_GROUPS_CREATED_FROM_SURVEY'
  | 'QUANTITY_ITEM_CREATED'
  | 'QUANTITY_ITEM_UPDATED'
  | 'QUANTITY_ITEM_DELETED'
  | 'QUANTITY_ITEM_COPIED'
  | 'QUANTITY_ITEM_MOVED'
  | 'ITEMIZED_STATEMENT_CREATED'
  | 'ITEMIZED_STATEMENT_UPDATED'
  | 'ITEMIZED_STATEMENT_DELETED'
  | 'ESTIMATE_REQUEST_CREATED'
  | 'ESTIMATE_REQUEST_UPDATED'
  | 'ESTIMATE_REQUEST_DELETED'
  | 'ESTIMATE_REQUEST_ITEMS_UPDATED'
  | 'ESTIMATE_REQUEST_STATUS_CHANGED'
  | 'RECEIVED_QUOTATION_CREATED'
  | 'RECEIVED_QUOTATION_UPDATED'
  | 'RECEIVED_QUOTATION_DELETED'
  | 'ESTIMATE_CREATED'
  | 'ESTIMATE_UPDATED'
  | 'ESTIMATE_DELETED';

/**
 * 監査ログ情報
 */
export interface AuditLog {
  /** 監査ログID */
  id: string;
  /**
   * 実行者ID。実行者の無い処理（自動無効化・アーカイブ・存在しないメールアドレスの
   * ログイン失敗）の記録では null（画面では「システム」と表示する。要件40.1）
   */
  actorId: string | null;
  /** 実行者メールアドレス */
  actorEmail?: string;
  /** 対象リソースタイプ */
  targetType?: string;
  /** 対象リソースID */
  targetId?: string;
  /** 対象リソース名 */
  targetName?: string;
  /** アクション種別 */
  action: AuditLogAction;
  /** 変更前の値 */
  before?: Record<string, unknown>;
  /** 変更後の値 */
  after?: Record<string, unknown>;
  /** メタデータ */
  metadata?: Record<string, unknown>;
  /** IPアドレス */
  ipAddress?: string;
  /** ユーザーエージェント */
  userAgent?: string;
  /** 作成日時 */
  createdAt: string;
}

/**
 * 監査ログフィルター
 */
export interface AuditLogFilter {
  /** 実行者ID（オプション） */
  actorId?: string;
  /** 対象リソースID（オプション） */
  targetId?: string;
  /** アクション種別（オプション） */
  action?: AuditLogAction;
  /** 開始日時（オプション） */
  startDate?: string;
  /** 終了日時（オプション） */
  endDate?: string;
  /** ページネーション: スキップ */
  skip?: number;
  /** ページネーション: 取得数 */
  take?: number;
}

/**
 * 監査ログ一覧結果
 */
export interface AuditLogListResult {
  /** 成功フラグ */
  success: boolean;
  /** 監査ログリスト */
  logs: AuditLog[];
  /** 合計数 */
  total?: number;
  /** エラーメッセージ */
  error?: string;
}

/**
 * 監査ログエクスポート結果
 */
export interface AuditLogExportResult {
  /** 成功フラグ */
  success: boolean;
  /** JSONデータ */
  data?: string;
  /** エラーメッセージ */
  error?: string;
}

/**
 * APIエラーレスポンス
 */
export interface ApiErrorResponse {
  /** エラーメッセージ */
  message: string;
  /** エラーコード */
  code?: string;
}
