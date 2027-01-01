/**
 * 本物の SDK が実際に送る内容の検査（user-authentication 要件37.3, 42.4）
 *
 * `sentry.test.ts` は SDK をモックして伏せ字の関数を直接呼ぶため、SDK がその関数を呼ばなくても
 * 成功する。ここでは SDK を本物のまま動かし、送る直前の内容を確かめる。
 * ここはトークン付きのリンクで開いた場合。
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import {
  allSent,
  closeSentryScenario,
  runSentryScenario,
  sentEnvelopes,
} from '../test-support/sentry-envelope-harness';
import { initSentry } from './sentry';

vi.mock('@sentry/react', async (importOriginal) => {
  const { withCapturingTransport } = await import('../test-support/sentry-envelope-harness');
  return withCapturingTransport(await importOriginal<typeof import('@sentry/react')>());
});

describe('Sentry が実際に送る内容（トークン付きの URL で開いた場合）', () => {
  beforeAll(async () => {
    await runSentryScenario('/invite?token=SECRET-QUERY#token=SECRET-HASH', initSentry);
  });

  afterAll(closeSentryScenario);

  it('エラー・メッセージ・トレースを送る', () => {
    expect(allSent()).toContain('envelope-test-error');
    expect(allSent()).toContain('envelope-test-message');
    expect(allSent()).toContain('"type":"transaction"');
  });

  it('URL のトークンを送らない', () => {
    // 伏せ字の対象の URL が実際に載っていること（載らなければ下の検査は意味を持たない）
    expect(allSent()).toContain('/api/v1/invitations/verify?token=[REDACTED]');
    expect(allSent()).toContain('/password-reset?token=[REDACTED]');
    expect(allSent().match(/SECRET-[A-Z]+/g)).toBeNull();
  });

  it('利用者の情報を送らず、送信元の IP の推定を求めない', () => {
    expect(sentEnvelopes.length).toBeGreaterThan(0);
    expect(allSent()).not.toContain('"user":{');
    expect(allSent()).not.toContain('"infer_ip":"auto"');
  });

  it('メッセージに呼び出し元の情報（スタックトレース）を付けない', () => {
    const message = sentEnvelopes.find((envelope) =>
      envelope.includes('"message":"envelope-test-message"')
    );
    expect(message).toBeDefined();
    expect(message).not.toContain('"stacktrace"');
  });

  it('画面の録画（リプレイ）を始めない', () => {
    expect(sentEnvelopes.length).toBeGreaterThan(0);
    expect(allSent()).not.toContain('"type":"replay_');
  });
});
