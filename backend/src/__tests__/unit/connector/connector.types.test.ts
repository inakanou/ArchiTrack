/**
 * @fileoverview connector の要求の情報から、既存の記録の部品へ渡す形への変換の確かめ（claude-connector タスク 1.6）
 *
 * Requirements (claude-connector): 3.4（閲覧範囲の外の記録に要求の識別と外部アプリを残す）、3.6（記録に値を出さない）
 * Design: Connector / Core の共通の型（`toAuditRequestContext`・`toScopeDenialContext`）
 */

import { describe, expect, it } from 'vitest';
import {
  toAuditRequestContext,
  toScopeDenialContext,
  type ConnectorRequestInfo,
} from '../../../connector/connector.types.js';

const FULL_INFO: ConnectorRequestInfo = {
  requestId: 'req-123',
  method: 'POST',
  path: '/mcp',
  ipAddress: '203.0.113.10',
  userAgent: 'Claude-User/1.0',
};

const MISSING_INFO: ConnectorRequestInfo = {
  requestId: null,
  method: 'POST',
  path: '/mcp',
  ipAddress: null,
  userAgent: null,
};

describe('toAuditRequestContext', () => {
  it('送信元 IP と利用者の端末の情報を写す', () => {
    expect(toAuditRequestContext(FULL_INFO)).toEqual({
      ipAddress: '203.0.113.10',
      userAgent: 'Claude-User/1.0',
    });
  });

  it('欠けた送信元 IP と利用者の端末の情報は項目を置かない（出力の記録の metadata に入れない）', () => {
    const ctx = toAuditRequestContext(MISSING_INFO);
    expect(ctx).toEqual({});
    expect(Object.keys(ctx)).toEqual([]);
  });

  it('空の文字の送信元 IP と利用者の端末の情報も欠けたものとして扱う', () => {
    expect(toAuditRequestContext({ ...FULL_INFO, ipAddress: '', userAgent: '' })).toEqual({});
  });

  it('要求の ID・方法・経路を出力の記録の文脈に持ち込まない', () => {
    const ctx = toAuditRequestContext(FULL_INFO);
    expect(ctx).not.toHaveProperty('requestId');
    expect(ctx).not.toHaveProperty('method');
    expect(ctx).not.toHaveProperty('path');
  });
});

describe('toScopeDenialContext', () => {
  it('要求の ID・方法・経路・送信元 IP・利用者の端末の情報を写す', () => {
    expect(toScopeDenialContext(FULL_INFO)).toEqual({
      requestId: 'req-123',
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.10',
      userAgent: 'Claude-User/1.0',
    });
  });

  it('欠けた要求の ID は null のまま、送信元 IP と利用者の端末の情報は unknown にする', () => {
    expect(toScopeDenialContext(MISSING_INFO)).toEqual({
      requestId: null,
      method: 'POST',
      path: '/mcp',
      ipAddress: 'unknown',
      userAgent: 'unknown',
    });
  });

  it('外部アプリの識別子は付けない（ConnectorGuard が主体から足す）', () => {
    expect(toScopeDenialContext(FULL_INFO)).not.toHaveProperty('externalClientId');
  });

  it('空の文字の送信元 IP と利用者の端末の情報も unknown にする', () => {
    const ctx = toScopeDenialContext({ ...FULL_INFO, ipAddress: '', userAgent: '' });
    expect(ctx.ipAddress).toBe('unknown');
    expect(ctx.userAgent).toBe('unknown');
  });
});
