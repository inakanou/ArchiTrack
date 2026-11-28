/**
 * @fileoverview connector の設定の解決の確かめ（claude-connector タスク 1.7）
 *
 * Requirements (claude-connector): 1.6（設定が無効なら窓口を載せない）、9.3（本番・staging はアップロード先を HTTPS でだけ発行）、
 * 9.11（本番・staging で公開の URL が https でなければ起動を止める）
 * Design: mountConnector と ConnectorConfig（`resolveConnectorConfig`）
 *
 * @requirement claude-connector/REQ-9.3
 * @requirement claude-connector/REQ-9.11
 */

import { describe, expect, it } from 'vitest';
import {
  ConnectorConfigError,
  resolveConnectorConfig,
} from '../../../connector/connector-config.js';

function captureError(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('例外が投げられませんでした');
}

describe('resolveConnectorConfig', () => {
  it('資源の URL から公開の origin・許可するホスト名・認可サーバーを作る', () => {
    const config = resolveConnectorConfig(
      'https://api.example.com/mcp',
      'https://auth.example.com',
      'production'
    );

    expect(config.resourceUrl).toBeInstanceOf(URL);
    expect(config.resourceUrl.href).toBe('https://api.example.com/mcp');
    expect(config.publicOrigin).toBe('https://api.example.com');
    expect(config.allowedHosts).toEqual(['api.example.com']);
    expect(config.authorizationServer).toBe('https://auth.example.com');
  });

  it('ポートのある URL では origin にポートを残し、ホスト名からは外す', () => {
    const config = resolveConnectorConfig(
      'http://localhost:3000/mcp',
      'http://localhost:3000',
      'test'
    );

    expect(config.publicOrigin).toBe('http://localhost:3000');
    expect(config.allowedHosts).toEqual(['localhost']);
    expect(config.authorizationServer).toBe('http://localhost:3000');
  });

  it('IPv6 のホスト名は角括弧つきで許可する（Host の検査の形に合わせる）', () => {
    const config = resolveConnectorConfig('http://[::1]:3000/mcp', 'http://[::1]:3000', 'test');

    expect(config.allowedHosts).toEqual(['[::1]']);
    expect(config.publicOrigin).toBe('http://[::1]:3000');
  });

  it('本番（NODE_ENV=production）で origin が http なら ConnectorConfigError を投げて起動を止める', () => {
    const error = captureError(() =>
      resolveConnectorConfig('http://api.example.com/mcp', 'https://auth.example.com', 'production')
    );

    expect(error).toBeInstanceOf(ConnectorConfigError);
    expect((error as ConnectorConfigError).issues).toEqual([
      'OAUTH_RESOURCE_URL: NODE_ENV が development・test 以外では https の URL にしてください',
    ]);
  });

  it('試験の環境では http の origin でも解決する', () => {
    expect(() =>
      resolveConnectorConfig('http://backend:3000/mcp', 'http://backend:3000', 'test')
    ).not.toThrow();
  });

  it('開発の環境では http の origin でも解決する', () => {
    expect(() =>
      resolveConnectorConfig('http://localhost:3000/mcp', 'http://localhost:3000', 'development')
    ).not.toThrow();
  });

  it('NODE_ENV が開発・試験のどちらでもないとき（未設定を含む）は本番と同じく http を拒む', () => {
    for (const nodeEnv of ['', 'staging']) {
      expect(() =>
        resolveConnectorConfig('http://api.example.com/mcp', 'https://auth.example.com', nodeEnv)
      ).toThrow(ConnectorConfigError);
    }
  });

  it('URL として読めない資源の URL は ConnectorConfigError を投げる', () => {
    const error = captureError(() =>
      resolveConnectorConfig('not a url', 'http://localhost:3000', 'test')
    );

    expect(error).toBeInstanceOf(ConnectorConfigError);
    expect((error as ConnectorConfigError).issues).toEqual([
      'OAUTH_RESOURCE_URL: http または https の URL にしてください',
    ]);
  });

  it('http・https でない資源の URL は ConnectorConfigError を投げる', () => {
    expect(() =>
      resolveConnectorConfig('ftp://api.example.com/mcp', 'http://localhost:3000', 'test')
    ).toThrow(ConnectorConfigError);
  });

  it('URL として読めない認可サーバーは ConnectorConfigError を投げる', () => {
    const error = captureError(() =>
      resolveConnectorConfig('http://localhost:3000/mcp', 'not a url', 'test')
    );

    expect(error).toBeInstanceOf(ConnectorConfigError);
    expect((error as ConnectorConfigError).issues).toEqual([
      'OAUTH_ISSUER: http または https の URL にしてください',
    ]);
  });

  it('エラーの文に設定の値を含めない', () => {
    const error = captureError(() =>
      resolveConnectorConfig('http://secret-host.example.com/mcp', 'not a url', 'production')
    );

    expect(error).toBeInstanceOf(ConnectorConfigError);
    const text = [(error as Error).message, ...(error as ConnectorConfigError).issues].join('\n');
    expect(text).not.toContain('secret-host');
    expect(text).not.toContain('not a url');
  });
});
