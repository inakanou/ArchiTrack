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

  it.each(['post', 'get'] as const)(
    '%s /mcp は窓口を載せないので、載っていない経路と同じ形の 404 を返す',
    async (method) => {
      // 載っていない経路の 404 の形（notFoundHandler）を基準にする
      const baseline = await request(app)[method]('/no-such-connector-endpoint');
      expect(baseline.status).toBe(404);

      const response = await request(app)
        [method]('/mcp')
        .set('Accept', 'application/json, text/event-stream')
        .set('Content-Type', 'application/json')
        .set('Authorization', 'Bearer not-a-real-token')
        .send(method === 'post' ? { jsonrpc: '2.0', id: 1, method: 'tools/list' } : undefined);

      expect(response.status).toBe(404);
      // 窓口の 401 の挑戦も、JSON-RPC の応答も返さない
      expect(response.headers['www-authenticate']).toBeUndefined();
      expect(response.body.jsonrpc).toBeUndefined();
      // 本文が載っていない経路の 404（問題の詳細）と同じ形。経路を含む instance だけが違う
      expect(baseline.body.instance).toBe('/no-such-connector-endpoint');
      expect(response.body).toEqual({ ...baseline.body, instance: '/mcp' });
    }
  );
});
