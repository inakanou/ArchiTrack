/**
 * 監査ログの種別の表示名と実行者の表示
 *
 * 要件40.1: セキュリティ是正（IPA注意喚起 2026-10-09）で加えた監査の種別と、
 * 実行者の無い記録（自動無効化・アーカイブ・存在しないメールアドレスのログイン失敗）の表示
 */

import type { AuditLog, AuditLogAction } from '../types/audit-log.types';

/**
 * セキュリティ是正で加えた監査の種別（backend の SECURITY_REMEDIATION_AUDIT_ACTIONS と一致させる）
 * 並びは監査ログ画面の絞り込みの一覧の表示順
 */
export const SECURITY_REMEDIATION_AUDIT_ACTIONS = [
  'LOGIN_LOCKED',
  'TWO_FACTOR_VERIFIED',
  'TWO_FACTOR_FAILED',
  'LOGOUT_ALL',
  'REFRESH_TOKEN_REUSE_DETECTED',
  'INVITATION_RESENT',
  'INVITATION_ACCEPTED',
  'USER_DEACTIVATED',
  'USER_REACTIVATED',
  'USER_AUTO_DEACTIVATED',
  'TWO_FACTOR_RESET_BY_ADMIN',
  'TWO_FACTOR_REENROLLED',
  'PROJECT_SCOPE_DENIED',
  'DATA_EXPORTED',
  'OPERATIONAL_SETTING_CHANGED',
  'AUDIT_ARCHIVE_CREATED',
  'AUDIT_ARCHIVE_FAILED',
  'AUDIT_ARCHIVE_RESTORED',
] as const satisfies readonly AuditLogAction[];

export type SecurityRemediationAuditAction = (typeof SECURITY_REMEDIATION_AUDIT_ACTIONS)[number];

/** セキュリティ是正で加えた監査の種別の表示名 */
export const SECURITY_REMEDIATION_AUDIT_ACTION_LABELS: Record<
  SecurityRemediationAuditAction,
  string
> = {
  LOGIN_LOCKED: 'アカウントロック',
  TWO_FACTOR_VERIFIED: '2FA検証成功',
  TWO_FACTOR_FAILED: '2FA検証失敗',
  LOGOUT_ALL: '全デバイスからログアウト',
  REFRESH_TOKEN_REUSE_DETECTED: 'リフレッシュトークン再利用検知',
  INVITATION_RESENT: '招待再送信',
  INVITATION_ACCEPTED: '招待経由の登録',
  USER_DEACTIVATED: 'ユーザー無効化',
  USER_REACTIVATED: 'ユーザー再有効化',
  USER_AUTO_DEACTIVATED: 'ユーザー自動無効化',
  TWO_FACTOR_RESET_BY_ADMIN: '2FA再設定（管理者）',
  TWO_FACTOR_REENROLLED: '2FA再登録',
  PROJECT_SCOPE_DENIED: '案件範囲外のアクセス',
  DATA_EXPORTED: 'データ出力',
  OPERATIONAL_SETTING_CHANGED: '運用設定変更',
  AUDIT_ARCHIVE_CREATED: '監査ログのアーカイブ',
  AUDIT_ARCHIVE_FAILED: '監査ログのアーカイブ失敗',
  AUDIT_ARCHIVE_RESTORED: '監査ログの復元',
};

/**
 * 招待の作成・取り消しの種別（要件40.5）
 *
 * backend では従来からある種別で、SECURITY_REMEDIATION_AUDIT_ACTIONS には含まれない。記録はタスク50.1 で
 * 始め、監査ログ画面の表示名と絞り込みはタスク50.4 で加えた。並びは監査ログ画面の絞り込みの一覧の表示順
 */
export const INVITATION_AUDIT_ACTIONS = [
  'INVITATION_CREATED',
  'INVITATION_REVOKED',
] as const satisfies readonly AuditLogAction[];

export type InvitationAuditAction = (typeof INVITATION_AUDIT_ACTIONS)[number];

/** 招待の作成・取り消しの種別の表示名 */
export const INVITATION_AUDIT_ACTION_LABELS: Record<InvitationAuditAction, string> = {
  INVITATION_CREATED: '招待作成',
  INVITATION_REVOKED: '招待取り消し',
};

/**
 * ユーザーの削除の種別（要件40.6）
 *
 * backend では従来からある種別で、SECURITY_REMEDIATION_AUDIT_ACTIONS には含まれない。記録はタスク53.2 で
 * 始め、監査ログ画面の表示名と絞り込みはタスク53.5 で加えた。並びは監査ログ画面の絞り込みの一覧の表示順
 */
export const USER_DELETION_AUDIT_ACTIONS = [
  'USER_DELETED',
] as const satisfies readonly AuditLogAction[];

export type UserDeletionAuditAction = (typeof USER_DELETION_AUDIT_ACTIONS)[number];

/** ユーザーの削除の種別の表示名 */
export const USER_DELETION_AUDIT_ACTION_LABELS: Record<UserDeletionAuditAction, string> = {
  USER_DELETED: 'ユーザー削除',
};

/**
 * 2FA のバックアップコードの使用の種別（要件40.3）
 *
 * backend の TwoFactorService がバックアップコードでの検証の成功ごとに記録する。backend では
 * SECURITY_REMEDIATION_AUDIT_ACTIONS に含まれないため別の並びとする。並びは監査ログ画面の絞り込みの一覧の表示順
 */
export const TWO_FACTOR_BACKUP_CODE_AUDIT_ACTIONS = [
  'TWO_FACTOR_BACKUP_CODE_USED',
] as const satisfies readonly AuditLogAction[];

export type TwoFactorBackupCodeAuditAction = (typeof TWO_FACTOR_BACKUP_CODE_AUDIT_ACTIONS)[number];

/** 2FA のバックアップコードの使用の種別の表示名 */
export const TWO_FACTOR_BACKUP_CODE_AUDIT_ACTION_LABELS: Record<
  TwoFactorBackupCodeAuditAction,
  string
> = {
  TWO_FACTOR_BACKUP_CODE_USED: '2FAバックアップコード使用',
};

/**
 * 外部の AI での読み取り（Claude Vision）の送信の種別（estimate-request の 49.7）
 *
 * backend は送信のたびに利用者・機能・画像の枚数・結果を記録する（画像と読み取りの結果は入れない）。
 * 並びは監査ログ画面の絞り込みの一覧の表示順
 */
export const CLAUDE_VISION_AUDIT_ACTIONS = [
  'CLAUDE_VISION_SENT',
] as const satisfies readonly AuditLogAction[];

export type ClaudeVisionAuditAction = (typeof CLAUDE_VISION_AUDIT_ACTIONS)[number];

/** 外部の AI での読み取りの送信の種別の表示名 */
export const CLAUDE_VISION_AUDIT_ACTION_LABELS: Record<ClaudeVisionAuditAction, string> = {
  CLAUDE_VISION_SENT: '外部AIでの読み取りの送信',
};

/**
 * 論理削除したプロジェクトの完全削除の種別（project-management 要件46.6）と、
 * その失敗の扱いの種別（対象外化・対象への復帰・定期処理の結果。要件46.11・46.14・46.15）
 *
 * backend の定期処理と運用の手順が実行者なしで記録する。並びは監査ログ画面の絞り込みの一覧の表示順
 */
export const PROJECT_PURGE_AUDIT_ACTIONS = [
  'PROJECT_PURGED',
  'PROJECT_PURGE_EXCLUDED',
  'PROJECT_PURGE_REQUEUED',
  'PROJECT_PURGE_RUN_COMPLETED',
] as const satisfies readonly AuditLogAction[];

export type ProjectPurgeAuditAction = (typeof PROJECT_PURGE_AUDIT_ACTIONS)[number];

/** プロジェクトの完全削除の種別の表示名 */
export const PROJECT_PURGE_AUDIT_ACTION_LABELS: Record<ProjectPurgeAuditAction, string> = {
  PROJECT_PURGED: 'プロジェクトの完全削除',
  PROJECT_PURGE_EXCLUDED: 'プロジェクトの完全削除の対象外化',
  PROJECT_PURGE_REQUEUED: 'プロジェクトの完全削除の対象への復帰',
  PROJECT_PURGE_RUN_COMPLETED: 'プロジェクトの完全削除の定期処理の結果',
};

/**
 * 外部アプリの接続の種別（user-authentication 要件51.7。backend の EXTERNAL_APP_AUDIT_ACTIONS と
 * 一致させる）。並びは監査ログ画面の絞り込みの一覧の表示順
 */
export const EXTERNAL_APP_AUDIT_ACTIONS = [
  'CONSENT_GRANTED',
  'CONSENT_DENIED',
  'CONNECTION_REPLACED',
  'CONNECTION_ENDED',
  'TOKEN_REUSE_DETECTED',
  'REFRESH_GRACE_APPLIED',
] as const satisfies readonly AuditLogAction[];

export type ExternalAppAuditAction = (typeof EXTERNAL_APP_AUDIT_ACTIONS)[number];

/** 外部アプリの接続の種別の表示名 */
export const EXTERNAL_APP_AUDIT_ACTION_LABELS: Record<ExternalAppAuditAction, string> = {
  CONSENT_GRANTED: '外部アプリの接続の同意',
  CONSENT_DENIED: '外部アプリの接続の拒否',
  CONNECTION_REPLACED: '外部アプリの接続の置き換え',
  CONNECTION_ENDED: '外部アプリの接続の終了（取り消し・失効）',
  TOKEN_REUSE_DETECTED: '外部アプリのトークン再利用検知',
  REFRESH_GRACE_APPLIED: '外部アプリのトークン更新の猶予の適用',
};

/**
 * Claude 向けの connector の種別（claude-connector 要件3.3。backend の CONNECTOR_AUDIT_ACTIONS と
 * 一致させる）。並びは監査ログ画面の絞り込みの一覧の表示順
 */
export const CONNECTOR_AUDIT_ACTIONS = [
  'CONNECTOR_UPLOAD_ISSUED',
] as const satisfies readonly AuditLogAction[];

export type ConnectorAuditAction = (typeof CONNECTOR_AUDIT_ACTIONS)[number];

/** Claude 向けの connector の種別の表示名 */
export const CONNECTOR_AUDIT_ACTION_LABELS: Record<ConnectorAuditAction, string> = {
  CONNECTOR_UPLOAD_ISSUED: '外部アプリのアップロード先の発行',
};

/**
 * connector の出力の種別（backend の CONNECTOR_EXPORT_KINDS と一致させる。claude-connector 要件3.1）
 *
 * サーバーの内部だけが記録する種別で、記録の API（api/export-audit.ts の ExportKind）には含めない
 */
export const CONNECTOR_EXPORT_KIND_LABELS = {
  connector_project_list: '外部アプリでの案件の一覧',
  connector_project_detail: '外部アプリでの案件の詳細',
  connector_site_survey_list: '外部アプリでの現場調査の一覧',
  connector_site_survey_detail: '外部アプリでの現場調査の詳細',
  connector_survey_images: '外部アプリでの調査写真',
  connector_original_image_urls: '外部アプリでの調査写真の原寸のURL',
  connector_similar_prices: '外部アプリでの似た単価の検索',
  connector_received_quotation_list: '外部アプリでの受領見積書の一覧',
  connector_received_quotation_detail: '外部アプリでの受領見積書の詳細',
} as const satisfies Record<`connector_${string}`, string>;

export type ConnectorExportKind = keyof typeof CONNECTOR_EXPORT_KIND_LABELS;

/**
 * 期限を固定した URL を発行する connector の出力の種別と、その期限（秒）
 *
 * 記録の metadata に期限の欄は無く、種別で期限が決まる（claude-connector design.md の「Connector / Tools」節の get_survey_photo_original_urls の項。記録の形は変えない）。
 * 監査ログの画面は、この種別の記録に期限を表示する（claude-connector 要件3.3。2026-11-28 の利用者の判断）。
 * 値は backend の ORIGINAL_URL_EXPIRES_IN_SECONDS（backend/src/connector/tools/site-survey-tools.ts。
 * 画面の写真の URL と同じ 900 秒。要件7.2）と同じにする。backend の値を変えるときはここも変える
 */
const CONNECTOR_EXPORT_KIND_EXPIRES_IN_SECONDS: Partial<Record<ConnectorExportKind, number>> = {
  connector_original_image_urls: 900,
};

/** connector の出力の種別の期限の表示（例: 「900 秒」）。期限を固定した種別でなければ null */
function connectorExportKindExpiry(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    !Object.prototype.hasOwnProperty.call(CONNECTOR_EXPORT_KIND_EXPIRES_IN_SECONDS, value)
  ) {
    return null;
  }
  const seconds = CONNECTOR_EXPORT_KIND_EXPIRES_IN_SECONDS[value as ConnectorExportKind];
  return seconds === undefined ? null : `${seconds} 秒`;
}

/** connector の出力の種別の表示名。connector の種別でなければ null */
function connectorExportKindLabel(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    !Object.prototype.hasOwnProperty.call(CONNECTOR_EXPORT_KIND_LABELS, value)
  ) {
    return null;
  }
  return CONNECTOR_EXPORT_KIND_LABELS[value as ConnectorExportKind];
}

/**
 * 監査ログの全種別の表示名（要件53.1）
 *
 * 型が `Record<AuditLogAction, string>` なので、種別を型に足して表示名を忘れると型の検査が失敗する
 */
export const AUDIT_ACTION_LABELS: Record<AuditLogAction, string> = {
  ROLE_CREATED: 'ロール作成',
  ROLE_UPDATED: 'ロール更新',
  ROLE_DELETED: 'ロール削除',
  PERMISSION_ASSIGNED: '権限割り当て',
  PERMISSION_REVOKED: '権限削除',
  USER_ROLE_ASSIGNED: 'ユーザーロール割り当て',
  USER_ROLE_REVOKED: 'ユーザーロール削除',
  PERMISSION_CHECK_FAILED: '権限チェック失敗',
  LOGIN_SUCCESS: 'ログイン成功',
  LOGIN_FAILED: 'ログイン失敗',
  LOGOUT: 'ログアウト',
  PASSWORD_CHANGED: 'パスワード変更',
  TWO_FACTOR_SETUP_STARTED: '2FA設定開始',
  TWO_FACTOR_ENABLED: '2FA有効化',
  TWO_FACTOR_DISABLED: '2FA無効化',
  PERMISSION_CREATED: '権限の定義の作成',
  PERMISSION_DELETED: '権限の定義の削除',
  USER_CREATED: 'ユーザー作成',
  USER_UPDATED: 'ユーザー更新',
  PASSWORD_RESET_REQUESTED: 'パスワード再設定の要求',
  PASSWORD_RESET_COMPLETED: 'パスワード再設定の完了',
  PROJECT_CREATED: 'プロジェクト作成',
  PROJECT_UPDATED: 'プロジェクト更新',
  PROJECT_DELETED: 'プロジェクト削除',
  PROJECT_STATUS_CHANGED: 'プロジェクトのステータス変更',
  TRADING_PARTNER_CREATED: '取引先作成',
  TRADING_PARTNER_UPDATED: '取引先更新',
  TRADING_PARTNER_DELETED: '取引先削除',
  TRADING_PARTNER_PERSONAL_DATA_ERASED: '取引先の個人情報の消去',
  COMPANY_INFO_CREATED: '自社情報の登録',
  COMPANY_INFO_UPDATED: '自社情報の更新',
  SITE_SURVEY_CREATED: '現場調査作成',
  SITE_SURVEY_UPDATED: '現場調査更新',
  SITE_SURVEY_DELETED: '現場調査削除',
  QUANTITY_TABLE_CREATED: '数量表作成',
  QUANTITY_TABLE_UPDATED: '数量表更新',
  QUANTITY_TABLE_DELETED: '数量表削除',
  QUANTITY_TABLE_COPIED: '数量表の複製',
  QUANTITY_TABLE_BULK_SAVED: '数量表の一括保存',
  QUANTITY_GROUP_CREATED: '数量グループ作成',
  QUANTITY_GROUP_UPDATED: '数量グループ更新',
  QUANTITY_GROUP_DELETED: '数量グループ削除',
  QUANTITY_GROUP_COPIED: '数量グループの複製',
  QUANTITY_GROUPS_CREATED_FROM_SURVEY: '現場調査からの数量グループ作成',
  QUANTITY_ITEM_CREATED: '数量項目作成',
  QUANTITY_ITEM_UPDATED: '数量項目更新',
  QUANTITY_ITEM_DELETED: '数量項目削除',
  QUANTITY_ITEM_COPIED: '数量項目の複製',
  QUANTITY_ITEM_MOVED: '数量項目の移動',
  ITEMIZED_STATEMENT_CREATED: '内訳書作成',
  ITEMIZED_STATEMENT_UPDATED: '内訳書更新',
  ITEMIZED_STATEMENT_DELETED: '内訳書削除',
  ESTIMATE_REQUEST_CREATED: '見積依頼作成',
  ESTIMATE_REQUEST_UPDATED: '見積依頼更新',
  ESTIMATE_REQUEST_DELETED: '見積依頼削除',
  ESTIMATE_REQUEST_ITEMS_UPDATED: '見積依頼の項目の更新',
  ESTIMATE_REQUEST_STATUS_CHANGED: '見積依頼のステータス変更',
  RECEIVED_QUOTATION_CREATED: '受領見積書の登録',
  RECEIVED_QUOTATION_UPDATED: '受領見積書の更新',
  RECEIVED_QUOTATION_DELETED: '受領見積書の削除',
  ESTIMATE_CREATED: '見積書作成',
  ESTIMATE_UPDATED: '見積書更新',
  ESTIMATE_DELETED: '見積書削除',
  ...INVITATION_AUDIT_ACTION_LABELS,
  ...USER_DELETION_AUDIT_ACTION_LABELS,
  ...SECURITY_REMEDIATION_AUDIT_ACTION_LABELS,
  ...TWO_FACTOR_BACKUP_CODE_AUDIT_ACTION_LABELS,
  ...CLAUDE_VISION_AUDIT_ACTION_LABELS,
  ...PROJECT_PURGE_AUDIT_ACTION_LABELS,
  ...EXTERNAL_APP_AUDIT_ACTION_LABELS,
  ...CONNECTOR_AUDIT_ACTION_LABELS,
};

/**
 * 監査ログ画面の絞り込みの分類と種別の並び（要件53.2）。全種別を 1 回ずつ持つ
 */
export const AUDIT_ACTION_GROUPS: readonly {
  label: string;
  actions: readonly AuditLogAction[];
}[] = [
  {
    label: '認証',
    actions: [
      'LOGIN_SUCCESS',
      'LOGIN_FAILED',
      'LOGIN_LOCKED',
      'LOGOUT',
      'LOGOUT_ALL',
      'PASSWORD_CHANGED',
      'PASSWORD_RESET_REQUESTED',
      'PASSWORD_RESET_COMPLETED',
      'TWO_FACTOR_SETUP_STARTED',
      'TWO_FACTOR_ENABLED',
      'TWO_FACTOR_DISABLED',
      'TWO_FACTOR_VERIFIED',
      'TWO_FACTOR_FAILED',
      'TWO_FACTOR_BACKUP_CODE_USED',
      'TWO_FACTOR_RESET_BY_ADMIN',
      'TWO_FACTOR_REENROLLED',
      'REFRESH_TOKEN_REUSE_DETECTED',
    ],
  },
  {
    label: '利用者・招待',
    actions: [
      'USER_CREATED',
      'USER_UPDATED',
      'USER_DELETED',
      'USER_DEACTIVATED',
      'USER_REACTIVATED',
      'USER_AUTO_DEACTIVATED',
      'INVITATION_CREATED',
      'INVITATION_REVOKED',
      'INVITATION_RESENT',
      'INVITATION_ACCEPTED',
    ],
  },
  {
    label: 'ロール・権限',
    actions: [
      'ROLE_CREATED',
      'ROLE_UPDATED',
      'ROLE_DELETED',
      'USER_ROLE_ASSIGNED',
      'USER_ROLE_REVOKED',
      'PERMISSION_CREATED',
      'PERMISSION_DELETED',
      'PERMISSION_ASSIGNED',
      'PERMISSION_REVOKED',
      'PERMISSION_CHECK_FAILED',
      'PROJECT_SCOPE_DENIED',
    ],
  },
  {
    label: 'プロジェクト',
    actions: [
      'PROJECT_CREATED',
      'PROJECT_UPDATED',
      'PROJECT_DELETED',
      'PROJECT_STATUS_CHANGED',
      'PROJECT_PURGED',
      'PROJECT_PURGE_EXCLUDED',
      'PROJECT_PURGE_REQUEUED',
      'PROJECT_PURGE_RUN_COMPLETED',
    ],
  },
  {
    label: '取引先・会社情報',
    actions: [
      'TRADING_PARTNER_CREATED',
      'TRADING_PARTNER_UPDATED',
      'TRADING_PARTNER_DELETED',
      'TRADING_PARTNER_PERSONAL_DATA_ERASED',
      'COMPANY_INFO_CREATED',
      'COMPANY_INFO_UPDATED',
    ],
  },
  {
    label: '現場調査',
    actions: ['SITE_SURVEY_CREATED', 'SITE_SURVEY_UPDATED', 'SITE_SURVEY_DELETED'],
  },
  {
    label: '数量表',
    actions: [
      'QUANTITY_TABLE_CREATED',
      'QUANTITY_TABLE_UPDATED',
      'QUANTITY_TABLE_DELETED',
      'QUANTITY_TABLE_COPIED',
      'QUANTITY_TABLE_BULK_SAVED',
      'QUANTITY_GROUP_CREATED',
      'QUANTITY_GROUP_UPDATED',
      'QUANTITY_GROUP_DELETED',
      'QUANTITY_GROUP_COPIED',
      'QUANTITY_GROUPS_CREATED_FROM_SURVEY',
      'QUANTITY_ITEM_CREATED',
      'QUANTITY_ITEM_UPDATED',
      'QUANTITY_ITEM_DELETED',
      'QUANTITY_ITEM_COPIED',
      'QUANTITY_ITEM_MOVED',
    ],
  },
  {
    label: '内訳書・見積',
    actions: [
      'ITEMIZED_STATEMENT_CREATED',
      'ITEMIZED_STATEMENT_UPDATED',
      'ITEMIZED_STATEMENT_DELETED',
      'ESTIMATE_REQUEST_CREATED',
      'ESTIMATE_REQUEST_UPDATED',
      'ESTIMATE_REQUEST_DELETED',
      'ESTIMATE_REQUEST_ITEMS_UPDATED',
      'ESTIMATE_REQUEST_STATUS_CHANGED',
      'RECEIVED_QUOTATION_CREATED',
      'RECEIVED_QUOTATION_UPDATED',
      'RECEIVED_QUOTATION_DELETED',
      'ESTIMATE_CREATED',
      'ESTIMATE_UPDATED',
      'ESTIMATE_DELETED',
      'CLAUDE_VISION_SENT',
    ],
  },
  {
    label: 'データ出力・運用',
    actions: [
      'DATA_EXPORTED',
      'OPERATIONAL_SETTING_CHANGED',
      'AUDIT_ARCHIVE_CREATED',
      'AUDIT_ARCHIVE_FAILED',
      'AUDIT_ARCHIVE_RESTORED',
    ],
  },
  {
    label: '外部アプリ',
    actions: [
      'CONSENT_GRANTED',
      'CONSENT_DENIED',
      'CONNECTION_REPLACED',
      'CONNECTION_ENDED',
      'TOKEN_REUSE_DETECTED',
      'REFRESH_GRACE_APPLIED',
      'CONNECTOR_UPLOAD_ISSUED',
    ],
  },
];

/** 案件に属さない出力の記録の対象の種別（backend の ExportAuditService。対象の ID は出力の種別） */
const PROJECTLESS_EXPORT_TARGET_TYPE = 'DataExport';

/** 招待の記録の対象の種別（backend の InvitationService.recordAudit と register の記録の targetType） */
const INVITATION_TARGET_TYPE = 'Invitation';

/** 実行者の無い記録の実行者の表示 */
export const SYSTEM_ACTOR_LABEL = 'システム';

/**
 * 監査ログの実行者の表示。実行者の無い記録（actorId が null）は「システム」とする
 */
export function getAuditLogActorLabel(log: Pick<AuditLog, 'actorId' | 'actorEmail'>): string {
  if (log.actorId === null) {
    return SYSTEM_ACTOR_LABEL;
  }
  return log.actorEmail || log.actorId;
}

/**
 * 監査ログの対象の欄の表示（要件40.12）
 *
 * 招待の記録（targetType が Invitation）は対象の ID が招待の ID なので、記録の付帯情報の
 * 招待先のメールアドレス（metadata.email）を表示する。メールアドレスの無い記録と他の種別の
 * 記録は従来どおり対象の名前、無ければ対象の ID を表示する
 */
export function getAuditLogTargetLabel(
  log: Pick<AuditLog, 'targetType' | 'targetId' | 'targetName' | 'metadata'>
): string {
  if (log.targetType === INVITATION_TARGET_TYPE) {
    const email = log.metadata?.email;
    if (typeof email === 'string' && email !== '') {
      return email;
    }
  }
  // 案件の無い connector の出力（案件の一覧・似た単価）は対象の ID が種別のコードなので表示名にする
  if (log.targetType === PROJECTLESS_EXPORT_TARGET_TYPE) {
    const kindLabel = connectorExportKindLabel(log.targetId);
    if (kindLabel !== null) {
      return kindLabel;
    }
  }
  return log.targetName || log.targetId || '-';
}

/** 詳細の欄の 1 項目 */
export interface AuditLogDetailItem {
  label: string;
  value: string;
}

/** 付帯情報の値を表示の文字列にする（空でない文字列か、空でない文字列の配列だけ） */
function detailValue(value: unknown): string | null {
  if (typeof value === 'string') {
    return value === '' ? null : value;
  }
  if (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string')) {
    return value.join(' ');
  }
  return null;
}

/** 付帯情報の文字列の値（空でない文字列だけ） */
function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * 外部アプリの欄の値（claude-connector 要件3.7）
 *
 * 識別子は、出力の記録・受領見積書の登録・権限の拒否・閲覧範囲の外・アップロード先の発行では
 * `externalClientId`、接続の出来事では `clientId` にある。一覧の API が許可の一覧から引いた名称
 * （`externalAppName`）があれば「名称（識別子）」、無ければ識別子だけを出す。識別子が無ければ出さない
 */
function externalAppDetailValue(metadata: Record<string, unknown>): string | null {
  const clientId = nonEmptyString(metadata.externalClientId) ?? nonEmptyString(metadata.clientId);
  if (clientId === null) {
    return null;
  }
  const name = nonEmptyString(metadata.externalAppName);
  return name === null ? clientId : `${name}（${clientId}）`;
}

/**
 * 詳細の欄に出してよい付帯情報の表示名と値の取り出し方（要件40.13。並びは表示の順）
 *
 * 送信元 IP アドレスは一覧の応答の ipAddress で出すため含めない。ここに無い鍵（email など個人に関わる値、
 * 内部の識別子）は出さない。外部アプリの欄は識別子と名称から 1 つにまとめる（claude-connector 要件3.7）
 */
const AUDIT_LOG_DETAIL_FIELDS: readonly {
  label: string;
  value: (metadata: Record<string, unknown>) => string | null;
}[] = [
  { label: 'ユーザーエージェント', value: (metadata) => detailValue(metadata.userAgent) },
  { label: '結果', value: (metadata) => detailValue(metadata.result) },
  { label: '理由', value: (metadata) => detailValue(metadata.reason) },
  { label: '外部アプリ', value: externalAppDetailValue },
  { label: '範囲', value: (metadata) => detailValue(metadata.scopes) },
];

/**
 * アップロード先の発行の記録の期限の表示（claude-connector 要件3.3。2026-11-28 の利用者の判断）
 *
 * 発行の記録（CONNECTOR_UPLOAD_ISSUED）は metadata.expiresAt（ISO 8601）に期限を持つ。画面の日時の欄と同じ形
 * （`toLocaleString('ja-JP')`）で出す。ほかの種別と、日時として読めない値は null
 */
function connectorUploadExpiry(log: { action?: AuditLogAction; metadata: unknown }): string | null {
  if (log.action !== 'CONNECTOR_UPLOAD_ISSUED') {
    return null;
  }
  const metadata = log.metadata as Record<string, unknown>;
  const value = nonEmptyString(metadata.expiresAt);
  if (value === null) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString('ja-JP');
}

/**
 * 監査ログの詳細の欄に出す付帯情報（要件40.13）
 *
 * 付帯情報をそのまま出さず、表示してよい項目（ユーザーエージェント・結果・理由・外部アプリ・範囲）だけを返す。
 * connector の出力の記録は、先頭に出力の種別の表示名を加える（claude-connector 要件3.1）。
 * 期限を固定した URL の発行の記録は、その次に期限を加える（claude-connector 要件3.3）。
 * アップロード先の発行の記録（CONNECTOR_UPLOAD_ISSUED）は、metadata.expiresAt を期限として加える
 * （claude-connector 要件3.3。2026-11-28 の利用者の判断）。
 * 外部アプリは「名称（識別子）」か識別子の 1 つの欄で出す（claude-connector 要件3.7）
 */
export function getAuditLogDetailItems(
  log: Pick<AuditLog, 'metadata'> & Partial<Pick<AuditLog, 'action'>>
): AuditLogDetailItem[] {
  const metadata = log.metadata;
  if (!metadata) {
    return [];
  }
  const items: AuditLogDetailItem[] = [];
  // connector の出力の記録は出力の種別を表示名で出す（claude-connector 要件3.1）
  const connectorKindLabel = connectorExportKindLabel(metadata.kind);
  if (connectorKindLabel !== null) {
    items.push({ label: '出力の種別', value: connectorKindLabel });
  }
  // 期限を固定した URL の発行の記録は、種別で決まる期限を出す（claude-connector 要件3.3）
  const connectorExpiry = connectorExportKindExpiry(metadata.kind);
  if (connectorExpiry !== null) {
    items.push({ label: '期限', value: connectorExpiry });
  }
  const uploadExpiry = connectorUploadExpiry({ action: log.action, metadata });
  if (uploadExpiry !== null) {
    items.push({ label: '期限', value: uploadExpiry });
  }
  for (const { label, value: toValue } of AUDIT_LOG_DETAIL_FIELDS) {
    const value = toValue(metadata);
    if (value !== null) {
      items.push({ label, value });
    }
  }
  return items;
}
