/**
 * @fileoverview 外部アプリの設定が無い環境の app.ts で connector を載せないことを確かめる（claude-connector タスク 3.1）
 *
 * Design: mountConnector と ConnectorConfig
 *
 * @requirement claude-connector/REQ-1.6
 */

import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const OAUTH_KEYS = [
  'OAUTH_ALLOWED_CLIENTS',
  'OAUTH_ISSUER',
  'OAUTH_RESOURCE_URL',
  'OAUTH_JWKS',
  'OAUTH_COOKIE_KEYS',
  'OAUTH_TOKEN_HMAC_KEY',
] as const;

describe('connector の載せ方（外部アプリの設定なし。要件1.6）', () => {
  let app: Express;
  const saved = new Map<string, string | undefined>();

  beforeAll(async () => {
    for (const key of OAUTH_KEYS) {
      saved.set(key, process.env[key]);
      delete process.env[key];
    }
    ({ default: app } = await import('../../app.js'));
  });

  afterAll(() => {
    for (const [key, value] of saved) {
      if (value !== undefined) {
        process.env[key] = value;
      }
    }
  });

  it.each(['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource'])(
    'GET %s は 404 のまま',
    async (path) => {
      const response = await request(app).get(path);
      expect(response.status).toBe(404);
      expect(response.body.resource).toBeUndefined();
    }
  );
});
