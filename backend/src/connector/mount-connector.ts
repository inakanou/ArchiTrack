/**
 * @fileoverview connector の経路を Express へ載せる（claude-connector タスク 3.1）
 *
 * app.ts が、外部アプリの設定が有効なとき（`mountExternalAppOAuth` の戻り値があるとき）だけ、
 * 全体の本文の解析（`express.json`）より前に呼ぶ。設定が無効な環境では呼ばれず、何も載らない（1.6）。
 *
 * 載せる経路：
 * - `GET /.well-known/oauth-protected-resource/mcp`：保護されたリソースの情報（認証なし。1.2）
 *
 * 設定の解決（`resolveConnectorConfig`）が失敗すれば例外を投げ、何も載せずに起動を止める（9.3, 9.11）。
 *
 * Requirements: 1.2, 1.6
 * Design: mountConnector と ConnectorConfig
 */

import type { Express } from 'express';
import type { MountedExternalAppOAuth } from '../oauth/provider.js';
import { resolveConnectorConfig } from './connector-config.js';
import {
  buildProtectedResourceMetadata,
  createProtectedResourceMetadataHandler,
  PROTECTED_RESOURCE_METADATA_PATH,
} from './protected-resource-metadata.js';

/**
 * connector の載せ方の依存。操作の一覧（3.2）やアップロードの受け口の依存（5.3）は、
 * ここへ項目を足して引数で渡す
 */
export interface ConnectorDeps {
  /** 実行環境（`NODE_ENV`）。development と test 以外（未設定を含む）は公開の origin に https を求める */
  readonly nodeEnv: string | undefined;
}

/**
 * connector の経路を載せる
 *
 * @param app - Express のアプリ
 * @param mounted - 載せた外部アプリの認可サーバー
 * @param deps - 依存
 * @throws {ConnectorConfigError} 本番と staging で資源の URL が https でないときなど、設定が不正なとき（起動を止める）
 */
export function mountConnector(
  app: Express,
  mounted: MountedExternalAppOAuth,
  deps: ConnectorDeps
): void {
  // 経路を載せる前に解決し、設定の誤りでは何も載せない
  const config = resolveConnectorConfig(mounted.resourceUrl, mounted.issuer, deps.nodeEnv ?? '');

  // `resource` は URL の正規化を挟まず、OAUTH_RESOURCE_URL の文字のまま返す（想定利用者との完全一致）
  const metadata = buildProtectedResourceMetadata(mounted.resourceUrl, config.authorizationServer);
  app.get(PROTECTED_RESOURCE_METADATA_PATH, createProtectedResourceMetadataHandler(metadata));
}
