/**
 * @fileoverview 保護されたリソースの情報（RFC 9728）の単体の試験（claude-connector タスク 3.1）
 *
 * - 本文は資源の識別子（OAUTH_RESOURCE_URL）を文字のまま返し、認可サーバー（OAUTH_ISSUER）と範囲 read・write を示す（1.2）
 * - `offline_access` は資源の範囲ではないので示さない
 * - 処理は認証を求めず、5 分の保持の見出しを付けて JSON で返す
 *
 * Requirements (claude-connector): 1.2
 */

import { describe, it, expect, vi } from 'vitest';
import type { Request, Response } from 'express';
import {
  PROTECTED_RESOURCE_METADATA_PATH,
  buildProtectedResourceMetadata,
  createProtectedResourceMetadataHandler,
} from '../../../connector/protected-resource-metadata.js';

const RESOURCE = 'https://architrack.example/mcp';
const ISSUER = 'https://architrack.example';

describe('保護されたリソースの情報（1.2）', () => {
  it('経路は窓口 /mcp に対する既知の場所である', () => {
    expect(PROTECTED_RESOURCE_METADATA_PATH).toBe('/.well-known/oauth-protected-resource/mcp');
  });

  it('資源の識別子を文字のまま返し、認可サーバーと範囲 read・write を示す', () => {
    const metadata = buildProtectedResourceMetadata(`${RESOURCE}`, ISSUER);

    expect(metadata).toEqual({
      resource: RESOURCE,
      authorization_servers: [ISSUER],
      scopes_supported: ['read', 'write'],
      bearer_methods_supported: ['header'],
      resource_name: 'ArchiTrack',
    });
    expect(metadata.scopes_supported).not.toContain('offline_access');
  });

  it('処理は認証を見ずに、5 分の保持の見出しを付けて本文を JSON で返す', () => {
    const metadata = buildProtectedResourceMetadata(RESOURCE, ISSUER);
    const handler = createProtectedResourceMetadataHandler(metadata);
    const res = { set: vi.fn(), json: vi.fn() };
    res.set.mockReturnValue(res);
    const next = vi.fn();

    handler({ headers: {} } as Request, res as unknown as Response, next);

    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'max-age=300');
    expect(res.json).toHaveBeenCalledWith(metadata);
    expect(next).not.toHaveBeenCalled();
  });
});
