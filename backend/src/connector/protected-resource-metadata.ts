/**
 * @fileoverview 保護されたリソースの情報（RFC 9728。claude-connector タスク 3.1）
 *
 * 外部アプリが窓口の URL から認可サーバーと使える範囲を知るための本文を、認証なしで返す。
 *
 * Requirements (claude-connector): 1.2
 * Design: ProtectedResourceMetadata
 */

import type { RequestHandler } from 'express';

/** 保護されたリソースの情報の経路（窓口 `/mcp` に対する RFC 9728 の 3.1 の既知の場所） */
export const PROTECTED_RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/mcp';

/** 外部アプリが要求できる範囲。`offline_access` は認可サーバーの範囲で、資源の範囲ではないので入れない */
const SCOPES_SUPPORTED: readonly string[] = ['read', 'write'];

/** Claude が問い合わせを繰り返しても負荷にならないよう、5 分だけ保持させる */
const CACHE_CONTROL = 'max-age=300';

export interface ProtectedResourceMetadata {
  readonly resource: string;
  readonly authorization_servers: readonly string[];
  readonly scopes_supported: readonly string[];
  readonly bearer_methods_supported: readonly string[];
  readonly resource_name: string;
}

/**
 * 保護されたリソースの情報の本文を作る
 *
 * @param resource - 資源の識別子（`OAUTH_RESOURCE_URL` と完全に一致させる）
 * @param authorizationServer - 認可サーバーの識別子（`OAUTH_ISSUER`）
 * @returns 本文
 */
export function buildProtectedResourceMetadata(
  resource: string,
  authorizationServer: string
): ProtectedResourceMetadata {
  return {
    resource,
    authorization_servers: [authorizationServer],
    scopes_supported: SCOPES_SUPPORTED,
    bearer_methods_supported: ['header'],
    resource_name: 'ArchiTrack',
  };
}

/**
 * 保護されたリソースの情報を返す処理（認証を求めない）
 *
 * @param metadata - 本文（載せるときに 1 回だけ作る）
 * @returns 要求の処理
 */
export function createProtectedResourceMetadataHandler(
  metadata: ProtectedResourceMetadata
): RequestHandler {
  return (_req, res) => {
    res.set('Cache-Control', CACHE_CONTROL).json(metadata);
  };
}
