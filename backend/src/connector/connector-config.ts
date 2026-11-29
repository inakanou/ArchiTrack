/**
 * @fileoverview connector の設定の解決（claude-connector タスク 1.7）
 *
 * 外部アプリの資源の URL（`OAUTH_RESOURCE_URL`）から、公開の origin・許可するホスト名・認可サーバーを作る。
 * NODE_ENV が development・test 以外（本番と staging の production も、未設定も含む）で公開の origin が https でなければ、
 * 起動を止める（アップロード先の URL はこの origin から作るため。要件9.3・9.11）。
 * 資源の URL の経路が窓口の `/mcp`（`MCP_PATH`）でなければ、環境によらず起動を止める。窓口と保護されたリソースの情報は
 * 固定の経路に載り、401 の `resource_metadata` は資源の URL の経路から作るため、食い違うと Claude が窓口を見つけられない（要件9.11 に関連する設計の補い。要件の本文は https の検査だけ）。
 *
 * Requirements (claude-connector): 1.6, 9.3, 9.11
 * Design: mountConnector と ConnectorConfig
 */

/** http を許す環境。既存の外部アプリの設定の検査（client-registry）と同じ区別にする */
const NON_PRODUCTION_ENVS: readonly string[] = ['development', 'test'];

const ALLOWED_PROTOCOLS: readonly string[] = ['http:', 'https:'];

/**
 * 窓口の経路。資源の URL の経路はこれと完全に一致させる（末尾の / も付けない）。
 * 問い合わせとフラグメントは、外部アプリの設定の検査（client-registry の正規形の検査）が先に拒む
 */
export const MCP_PATH = '/mcp';

/**
 * connector の設定が不正なときのエラー。値は文に含めない（設定の名前と直し方だけを持つ）
 */
export class ConnectorConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super('Invalid claude connector configuration');
    this.name = 'ConnectorConfigError';
    this.issues = issues;
  }
}

export interface ConnectorConfig {
  /** `OAUTH_RESOURCE_URL`。PRM の `resource` と想定利用者の照合に使う */
  readonly resourceUrl: URL;
  /** 公開の origin。アップロード先の URL はここから作る */
  readonly publicOrigin: string;
  /** Host・Origin の検査で許すホスト名（ポートなし。IPv6 は角括弧つき） */
  readonly allowedHosts: readonly string[];
  /** `OAUTH_ISSUER`。PRM の `authorization_servers` に載せる */
  readonly authorizationServer: string;
}

function parseHttpUrl(value: string): URL | null {
  if (!URL.canParse(value)) {
    return null;
  }
  const url = new URL(value);
  return ALLOWED_PROTOCOLS.includes(url.protocol) ? url : null;
}

/**
 * connector の設定を解決する
 *
 * @param resourceUrl - 外部アプリの資源の URL（`OAUTH_RESOURCE_URL`）
 * @param issuer - 認可サーバーの識別子（`OAUTH_ISSUER`）
 * @param nodeEnv - `NODE_ENV` の値
 * @returns 解決した設定
 * @throws {ConnectorConfigError} URL が読めないとき、NODE_ENV が development・test 以外で公開の origin が https でないとき、
 *   または資源の URL の経路が `MCP_PATH` でないとき
 */
export function resolveConnectorConfig(
  resourceUrl: string,
  issuer: string,
  nodeEnv: string
): ConnectorConfig {
  const requireHttps = !NON_PRODUCTION_ENVS.includes(nodeEnv);
  const issues: string[] = [];

  const resource = parseHttpUrl(resourceUrl);
  if (resource === null) {
    issues.push('OAUTH_RESOURCE_URL: http または https の URL にしてください');
  } else {
    if (requireHttps && resource.protocol !== 'https:') {
      issues.push(
        'OAUTH_RESOURCE_URL: NODE_ENV が development・test 以外では https の URL にしてください'
      );
    }
    if (resource.pathname !== MCP_PATH) {
      issues.push(
        'OAUTH_RESOURCE_URL: 経路を窓口の /mcp にしてください（保護されたリソースの情報と窓口の経路がこの経路に固定されているため）'
      );
    }
  }
  if (parseHttpUrl(issuer) === null) {
    issues.push('OAUTH_ISSUER: http または https の URL にしてください');
  }

  if (issues.length > 0 || resource === null) {
    throw new ConnectorConfigError(issues);
  }
  return {
    resourceUrl: resource,
    publicOrigin: resource.origin,
    allowedHosts: [resource.hostname],
    authorizationServer: issuer,
  };
}
