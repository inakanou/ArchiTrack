/**
 * @fileoverview connector の載せ方を実際の app.ts で確かめる（外部アプリの設定あり。claude-connector タスク 3.1）
 *
 * - 保護されたリソースの情報（PRM）が認証なしで期待どおりの本文で返る（1.2）
 * - 本番（NODE_ENV=production）で資源の URL が http なら、connector の載せ方の呼び出しが
 *   設定のエラーを投げて起動を止める（1.6, 9.3, 9.11 の起動の経路）
 *
 * Design: mountConnector と ConnectorConfig、ProtectedResourceMetadata
 *
 * @requirement claude-connector/REQ-1.2
 * @requirement claude-connector/REQ-1.6
 * @requirement claude-connector/REQ-9.3
 * @requirement claude-connector/REQ-9.11
 */

import { generateKeyPairSync, randomBytes } from 'crypto';
import express, { type Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConnectorConfigError } from '../../connector/connector-config.js';
import { mountConnector } from '../../connector/mount-connector.js';
import getPrismaClient from '../../db.js';
import { mountExternalAppOAuth, type MountedExternalAppOAuth } from '../../oauth/provider.js';
import { createConnectorUploadDeps } from './connector-mcp-client.js';

const ISSUER = 'http://localhost:5174';
const RESOURCE = `${ISSUER}/mcp`;
const PRM_PATH = '/.well-known/oauth-protected-resource/mcp';
const OAUTH_KEYS = [
  'OAUTH_ALLOWED_CLIENTS',
  'OAUTH_ISSUER',
  'OAUTH_RESOURCE_URL',
  'OAUTH_JWKS',
  'OAUTH_COOKIE_KEYS',
  'OAUTH_TOKEN_HMAC_KEY',
] as const;

describe('connector の載せ方（外部アプリの設定あり）', () => {
  let app: Express;
  const saved = new Map<string, string | undefined>();

  beforeAll(async () => {
    for (const key of OAUTH_KEYS) {
      saved.set(key, process.env[key]);
    }
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.OAUTH_ALLOWED_CLIENTS = JSON.stringify([
      {
        clientId: 'test-connector31-client',
        clientSecret: randomBytes(24).toString('hex'),
        displayName: 'Connector Test App',
        redirectUris: ['https://client.example/callback'],
      },
    ]);
    process.env.OAUTH_ISSUER = ISSUER;
    process.env.OAUTH_RESOURCE_URL = RESOURCE;
    process.env.OAUTH_JWKS = JSON.stringify({
      keys: [{ ...privateKey.export({ format: 'jwk' }), kid: 'conn-k1', use: 'sig', alg: 'RS256' }],
    });
    process.env.OAUTH_COOKIE_KEYS = JSON.stringify([randomBytes(32).toString('hex')]);
    process.env.OAUTH_TOKEN_HMAC_KEY = randomBytes(32).toString('hex');
    ({ default: app } = await import('../../app.js'));
  });

  afterAll(() => {
    for (const [key, value] of saved) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  describe('保護されたリソースの情報（要件1.2）', () => {
    it('認証なしで、資源の URL・認可サーバー・範囲・トークンの渡し方・資源の名前を返す', async () => {
      const response = await request(app).get(PRM_PATH);

      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toMatch(/^application\/json/);
      expect(response.body).toEqual({
        resource: RESOURCE,
        authorization_servers: [ISSUER],
        scopes_supported: ['read', 'write'],
        bearer_methods_supported: ['header'],
        resource_name: 'ArchiTrack',
      });
      expect(response.body.scopes_supported).not.toContain('offline_access');
      expect(response.headers['cache-control']).toBe('max-age=300');
      expect(response.headers['www-authenticate']).toBeUndefined();
    });

    it('無効な Bearer を付けても認証を求めずに同じ本文を返す', async () => {
      const response = await request(app)
        .get(PRM_PATH)
        .set('Authorization', 'Bearer invalid-token');

      expect(response.status).toBe(200);
      expect(response.body.resource).toBe(RESOURCE);
      expect(response.headers['www-authenticate']).toBeUndefined();
    });

    it('資源の URL の挑戦が示す場所（resource_metadata）と同じ経路で返る', async () => {
      // 窓口の 401 の挑戦（user-authentication タスク75.2）が示す URL の経路で取り出せること
      const challenge = await request(app).get('/oauth/resource/whoami');
      const match = /resource_metadata="([^"]+)"/.exec(challenge.headers['www-authenticate'] ?? '');
      expect(match).not.toBeNull();
      const metadataUrl = new URL(match?.[1] ?? '');
      expect(metadataUrl.pathname).toBe(PRM_PATH);

      const response = await request(app).get(metadataUrl.pathname);
      expect(response.status).toBe(200);
    });
  });

  describe('本番の https の検査（起動の経路。要件1.6, 9.3, 9.11）', () => {
    let mounted: MountedExternalAppOAuth;

    beforeAll(() => {
      // 試験の環境の設定（http の資源の URL）で外部アプリの設定を載せる
      const host = mountExternalAppOAuth(express(), getPrismaClient());
      if (host === null) {
        throw new Error('外部アプリの設定が載らなかった（試験の前提の誤り）');
      }
      mounted = host;
    });

    it('NODE_ENV=production で資源の URL が http なら、設定のエラーを投げて何も載せない', async () => {
      const target = express();

      expect(() =>
        mountConnector(target, mounted, {
          nodeEnv: 'production',
          tools: [],
          prisma: getPrismaClient(),
          upload: createConnectorUploadDeps(getPrismaClient(), ISSUER),
        })
      ).toThrow(ConnectorConfigError);
      const response = await request(target).get(PRM_PATH);
      expect(response.status).toBe(404);
    });

    it('NODE_ENV が未設定でも本番と同じく https を求めて起動を止める', () => {
      expect(() =>
        mountConnector(express(), mounted, {
          nodeEnv: undefined,
          tools: [],
          prisma: getPrismaClient(),
          upload: createConnectorUploadDeps(getPrismaClient(), ISSUER),
        })
      ).toThrow(ConnectorConfigError);
    });

    it('試験の環境（NODE_ENV=test）では http の資源の URL でも載る', async () => {
      const target = express();

      mountConnector(target, mounted, {
        nodeEnv: 'test',
        tools: [],
        prisma: getPrismaClient(),
        upload: createConnectorUploadDeps(getPrismaClient(), ISSUER),
      });

      const response = await request(target).get(PRM_PATH);
      expect(response.status).toBe(200);
      expect(response.body.resource).toBe(RESOURCE);
    });
  });
});
