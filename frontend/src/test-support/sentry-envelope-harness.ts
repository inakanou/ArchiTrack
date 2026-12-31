/**
 * 本物の Sentry SDK を動かし、送る直前の内容を受け取るための道具（テスト用）
 *
 * 使う側のテストは `vi.mock('@sentry/react', ...)` でこの `withCapturingTransport` を当てる。
 */
import { vi } from 'vitest';
import type * as SentryReact from '@sentry/react';

/** SDK が送った内容（封筒ごとの文字列） */
export const sentEnvelopes: string[] = [];

/** 送った全ての内容を 1 つの文字列にしたもの */
export function allSent(): string {
  return sentEnvelopes.join('\n');
}

/** SDK を本物のまま、送信の出口だけを差し替える */
export function withCapturingTransport(actual: typeof SentryReact): typeof SentryReact {
  return {
    ...actual,
    // 録画は開始から 5 秒未満だと送らないため、下限を 0 にする
    replayIntegration: (options) => actual.replayIntegration({ ...options, minReplayDuration: 0 }),
    init: (options) =>
      actual.init({
        ...options,
        // 録画は抽出せず必ず始める（本番の設定は 10%）
        replaysSessionSampleRate: 1,
        transport: (transportOptions) =>
          actual.createTransport(transportOptions, async (request) => {
            sentEnvelopes.push(
              typeof request.body === 'string'
                ? request.body
                : new TextDecoder().decode(request.body)
            );
            return { statusCode: 200 };
          }),
      }),
  };
}

/**
 * 指定の URL でページを開いた状態から Sentry を始め、要求・遷移・エラー・メッセージを起こして送り切る
 */
export async function runSentryScenario(openedUrl: string, initSentry: () => void): Promise<void> {
  const Sentry = await import('@sentry/react');
  const { captureException, captureMessage } = await import('../utils/sentry');

  vi.stubEnv('VITE_SENTRY_DSN', 'https://public@o0.ingest.example.com/1');
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  // SDK はブラウザでは組み込みの fetch だけを計測するため、文字列にした形を組み込みと同じにする
  const fakeFetch = async (): Promise<Response> => new Response('{}', { status: 200 });
  fakeFetch.toString = () => 'function fetch() { [native code] }';
  vi.stubGlobal('fetch', fakeFetch);
  window.history.replaceState(null, '', openedUrl);

  // SDK は Node.js の上では録画を始めないため、初期化の間だけブラウザに見せる
  const nodeProcess = globalThis.process;
  vi.stubGlobal('process', { env: nodeProcess.env });
  try {
    initSentry();
  } finally {
    vi.stubGlobal('process', nodeProcess);
  }

  await fetch('/api/v1/invitations/verify?token=SECRET-FETCH');
  window.history.pushState(null, '', '/password-reset?token=SECRET-NAV');
  captureException(new Error('envelope-test-error'));
  captureMessage('envelope-test-message');
  Sentry.getActiveSpan()?.end();
  await Sentry.getReplay()?.flush();
  await Sentry.flush(5000);
}

/** 後片付け */
export async function closeSentryScenario(): Promise<void> {
  const Sentry = await import('@sentry/react');
  await Sentry.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
}
