import * as Sentry from '@sentry/node';
import { nodeProfilingIntegration } from '@sentry/profiling-node';
import logger from './logger.js';
import { sanitizeLogFields } from './log-error-serializer.js';
import {
  hasRequestBodyParseError,
  redactSensitiveText,
  redactUrlQuery,
} from './url-query-redaction.js';

/** 伏せた値の表記（Sentry の既定の伏せ字と同じ） */
const FILTERED = '[Filtered]';

/** 値を伏せる要求ヘッダー（小文字で比べる。要件42.4） */
const SENSITIVE_HEADERS: ReadonlySet<string> = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-csrf-token',
  // 認可の戻り先と同意の URL は認可コードと state を含む（要件48.8）
  'referer',
  'location',
]);

/** クエリの文字列（先頭の `?` なし）を HttpLogger と同じ規則で伏せる */
function redactQueryString(query: string): string {
  return (redactUrlQuery(`?${query}`) ?? '').slice(1);
}

/**
 * 事象の文と例外の文から外部アプリの認可の値を伏せる（要件48.8）
 *
 * 要求本文の JSON の解析の失敗は、例外の文が本文の断片を引用するため文ごと送らない。
 */
function scrubEventText(event: Sentry.Event, originalException?: unknown): void {
  if (typeof event.message === 'string') {
    event.message = redactSensitiveText(event.message);
  }
  const bodyParseFailed = hasRequestBodyParseError(originalException);
  for (const exception of event.exception?.values ?? []) {
    if (typeof exception.value !== 'string') continue;
    exception.value = bodyParseFailed ? FILTERED : redactSensitiveText(exception.value);
  }
}

/**
 * エラー監視へ送る事象から機密を除く（要件42.4、48.8）
 *
 * 要求本文・Cookie を消し、認証ヘッダー・Cookie ヘッダー・CSRF トークンを伏せ、
 * URL とクエリの機密の値を HttpLogger と同じ規則で伏せる。事象の文と例外の文の認可の値も伏せる。
 */
export function scrubSentryEvent<T extends Sentry.Event>(event: T, originalException?: unknown): T {
  scrubEventText(event, originalException);
  // 呼び出し元が付ける付帯の情報（要件52.6）
  if (event.extra) event.extra = sanitizeLogFields(event.extra);
  if (event.contexts)
    event.contexts = sanitizeLogFields(event.contexts) as Sentry.Event['contexts'];

  const request = event.request;
  if (!request) return event;

  delete request.data;
  delete request.cookies;

  if (request.headers) {
    for (const name of Object.keys(request.headers)) {
      if (SENSITIVE_HEADERS.has(name.toLowerCase())) {
        request.headers[name] = FILTERED;
      }
    }
  }

  if (typeof request.url === 'string') {
    request.url = redactUrlQuery(request.url);
  }

  if (typeof request.query_string === 'string') {
    request.query_string = redactQueryString(request.query_string);
  } else if (request.query_string !== undefined) {
    // 文字列でない形（キーと値の組）は規則を当てずに送らない
    delete request.query_string;
  }

  return event;
}

/**
 * 出ていく HTTP の記録（breadcrumb）の URL とクエリの機密の値を伏せる（要件42.4）
 */
export function scrubSentryBreadcrumb(breadcrumb: Sentry.Breadcrumb): Sentry.Breadcrumb {
  if (typeof breadcrumb.message === 'string') {
    breadcrumb.message = redactSensitiveText(breadcrumb.message);
  }
  const data = breadcrumb.data;
  if (!data) return breadcrumb;
  if (typeof data.url === 'string') {
    data.url = redactUrlQuery(data.url);
  }
  if (typeof data['http.query'] === 'string') {
    const query = data['http.query'].replace(/^\?/, '');
    data['http.query'] = `?${redactQueryString(query)}`;
  }
  if (typeof data['http.fragment'] === 'string' && data['http.fragment'] !== '') {
    data['http.fragment'] = '#[REDACTED]';
  }
  breadcrumb.data = sanitizeLogFields(data);
  return breadcrumb;
}

/**
 * トレースの事象から機密を除く（要件42.4、48.8）
 *
 * 要求の情報に加えて、外への要求などの各区間（span）が持つ URL とクエリも同じ規則で伏せる。
 */
export function scrubSentryTransaction<T extends Sentry.Event>(event: T): T {
  for (const span of event.spans ?? []) {
    if (typeof span.description === 'string') {
      span.description = redactSensitiveText(span.description);
    }
    span.data = sanitizeLogFields(span.data) as typeof span.data;
  }
  return scrubSentryEvent(event);
}

/** 利用者や接続元を示すヘッダー・クエリのキー（SDK 10 が既定で除いていたもの） */
const IDENTIFYING_KEYS = { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] };

/**
 * 収集する情報の範囲（要件42.4）
 *
 * SDK 11 は指定が無いと、利用者の IP・Cookie・要求本文（パスワードを含む）なども集める。
 * 指定しない欄は「集める」になるので、使わない欄も明示して閉じる。
 */
const DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: IDENTIFYING_KEYS, response: IDENTIFYING_KEYS },
  httpBodies: [],
  urlQueryParams: IDENTIFYING_KEYS,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  frameContextLines: 7,
} satisfies Sentry.NodeOptions['dataCollection'];

/**
 * Sentryの初期化
 * SENTRY_DSNが設定されている場合のみ有効化
 */
export function initSentry(): void {
  const dsn = process.env.SENTRY_DSN;

  if (!dsn) {
    logger.info('Sentry DSN not configured, skipping Sentry initialization');
    return;
  }

  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV || 'development',

    // パフォーマンストレーシング
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0, // 本番10%, 開発100%

    // プロファイリング（オプション）。対象にするかは起動ごとに決まり、トレースの間だけ計測する
    profileSessionSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    profileLifecycle: 'trace',
    integrations: [nodeProfilingIntegration()],

    // 利用者の IP・Cookie・要求本文などを集めない（要件42.4）
    dataCollection: DATA_COLLECTION,

    // トレースを 1 つの事象として送り、`beforeSendTransaction` の伏せ字を通す（要件42.4）。
    // SDK 11 の既定（stream）ではこの関数が呼ばれない。static は次のメジャー版で廃止される予定のため、
    // そのときは `beforeSendSpan` の伏せ字に作り直す
    traceLifecycle: 'static',

    // メッセージに呼び出し元の情報を付けない（SDK 10 の既定と同じ）
    attachStacktrace: false,

    beforeBreadcrumb(breadcrumb) {
      return scrubSentryBreadcrumb(breadcrumb);
    },

    // エラーフィルタリング
    beforeSend(rawEvent, hint) {
      // 機密を除いてから記録・送信する（要件42.4）
      const event = scrubSentryEvent(rawEvent, hint?.originalException);

      // 開発環境では詳細ログを出力
      if (process.env.NODE_ENV === 'development') {
        logger.debug({ event, hint }, 'Sentry event captured');
      }

      // 特定のエラーを除外（例: 404エラーなど）
      if (event.exception?.values?.[0]?.value?.includes('Not found')) {
        return null; // 送信しない
      }

      return event;
    },

    // トレースの事象も要求の情報を持つため、同じ規則で除く（要件42.4）
    beforeSendTransaction(event) {
      return scrubSentryTransaction(event);
    },
  });

  logger.info({ environment: process.env.NODE_ENV }, 'Sentry initialized successfully');
}

/**
 * エラーをSentryに送信
 */
export function captureException(error: Error, context?: Record<string, unknown>): void {
  if (!process.env.SENTRY_DSN) {
    return; // Sentryが設定されていない場合は何もしない
  }

  Sentry.captureException(error, {
    extra: context,
  });
}

/**
 * メッセージをSentryに送信（警告レベル）
 */
export function captureMessage(
  message: string,
  level: Sentry.SeverityLevel = 'info',
  context?: Record<string, unknown>
): void {
  if (!process.env.SENTRY_DSN) {
    return;
  }

  Sentry.captureMessage(message, {
    level,
    extra: context,
  });
}

export default Sentry;
