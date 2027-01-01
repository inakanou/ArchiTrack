/**
 * @fileoverview エラー監視へ実際に送る内容の検証（実物の SDK を通す）
 *
 * Requirements (user-authentication):
 * - REQ-42.4: 想定外のエラーをエラー監視サービスへ送信するとき、要求本文、Cookie、認証ヘッダーの機密値を送信しない
 * - REQ-48.8: 外部アプリの認可の値（認可コード・state など）を記録・エラー監視へ出さない
 *
 * sentry-scrubber.test.ts は SDK をモックにするため、SDK の既定の変化（集める情報が増える、
 * beforeSendTransaction が呼ばれなくなる）を検出できない。ここでは SDK をモックにせず、送信の直前
 * （transport）だけを差し替えて、送られる内容の全体を確かめる。
 */

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { ErrorRequestHandler } from 'express';
import * as Sentry from '@sentry/node';
import { captureException, captureMessage, initSentry } from '../../../utils/sentry.js';

const sent = vi.hoisted(() => ({ bodies: [] as string[] }));

vi.mock('@sentry/node', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@sentry/node')>();
  return {
    ...actual,
    init: (options: Parameters<typeof actual.init>[0]) =>
      actual.init({
        ...options,
        transport: (transportOptions) =>
          actual.createTransport(transportOptions, async (request) => {
            sent.bodies.push(
              typeof request.body === 'string'
                ? request.body
                : new TextDecoder().decode(request.body)
            );
            return { statusCode: 200 };
          }),
      }),
  };
});

vi.mock('../../../utils/logger.js', () => ({
  default: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

/**
 * 送信内容から探す目印の値。例外のスタックはこのファイルの文面を引用するため、
 * 組み立てた値がソースにそのまま現れない形にする
 */
const secret = (name: string): string => ['leak', name, 'value'].join('-');
const SECRET_PATTERN = /leak-[a-z]+-value/g;
const CLIENT_IP = ['203', '0', '113', '9'].join('.');

interface EnvelopeItem {
  type: string;
  body: Record<string, unknown>;
}

/** 送られた封筒を項目（種類と中身）に分ける */
function sentItems(): EnvelopeItem[] {
  return sent.bodies.flatMap((body) => {
    const lines = body.split('\n').filter((line) => line !== '');
    const items: EnvelopeItem[] = [];
    for (let index = 1; index + 1 < lines.length; index += 2) {
      const header = JSON.parse(lines[index]!) as { type: string };
      items.push({
        type: header.type,
        body: JSON.parse(lines[index + 1]!) as Record<string, unknown>,
      });
    }
    return items;
  });
}

function itemsOf(type: string): Record<string, unknown>[] {
  return sentItems()
    .filter((item) => item.type === type)
    .map((item) => item.body);
}

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

/** 機密を持つ要求を送り、応答を読み終えるまで待つ */
function post(port: number, path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${secret('authorization')}`,
          cookie: `refreshToken=${secret('cookie')}; theme=${secret('plaincookie')}`,
          'x-csrf-token': secret('csrf'),
          'x-forwarded-for': CLIENT_IP,
          referer: `https://app.example.com/callback?code=${secret('referer')}`,
        },
      },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode ?? 0));
      }
    );
    request.on('error', reject);
    request.end(JSON.stringify({ email: secret('email'), password: secret('password') }));
  });
}

describe('エラー監視へ実際に送る内容（実物の SDK）', () => {
  const originalEnv = { ...process.env };
  const servers: http.Server[] = [];

  beforeAll(async () => {
    process.env.SENTRY_DSN = 'https://public@sentry.example.com/1';
    // 全ての要求をトレースの対象にする
    process.env.NODE_ENV = 'development';
    initSentry();

    const external = http.createServer((request, response) => {
      request.resume();
      response.setHeader('set-cookie', `sid=${secret('externalcookie')}`);
      response.end(JSON.stringify({ token: secret('externalbody') }));
    });
    const externalPort = await listen(external);

    const app = express();
    app.use(express.json());
    app.post('/api/v1/login', async (request, response) => {
      const query = `token=${secret('outgoing')}&state=${secret('outgoingstate')}&page=2`;
      await fetch(`http://127.0.0.1:${externalPort}/fetch?${query}`, {
        method: 'POST',
        body: secret('outgoingbody'),
        headers: { authorization: `Bearer ${secret('outgoingauth')}` },
      }).then((result) => result.text());
      await new Promise<void>((resolve, reject) => {
        http
          .get(`http://127.0.0.1:${externalPort}/get?${query}`, (result) => {
            result.resume();
            result.on('end', () => resolve());
          })
          .on('error', reject);
      });
      if (request.query.fail) throw new Error(`failed: ?token=${secret('message')}`);
      response.setHeader('set-cookie', `refreshToken=${secret('responsecookie')}`);
      response.json({ accessToken: secret('responsebody') });
    });
    const onError: ErrorRequestHandler = (error: Error, _request, response, _next) => {
      captureException(error, { note: `?token=${secret('extra')}` });
      response.status(500).json({ accessToken: secret('errorbody') });
    };
    app.use(onError);
    const server = http.createServer(app);
    const port = await listen(server);
    servers.push(external, server);

    const query = `token=${secret('query')}&code=${secret('code')}&state=${secret('state')}`;
    expect(await post(port, `/api/v1/login?${query}`)).toBe(200);
    expect(await post(port, `/api/v1/login?${query}&fail=1`)).toBe(500);
    captureMessage('お知らせ', 'warning');
    await Sentry.flush(5000);
  });

  afterAll(async () => {
    await Sentry.close(1000);
    await Promise.all(
      servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve())))
    );
    process.env = originalEnv;
  });

  /**
   * @requirement user-authentication/REQ-42.4
   */
  it('エラー・メッセージ・トレースが送られている（以下の検証が空振りしない）', () => {
    const errors = itemsOf('event').filter((event) => event.exception);
    const messages = itemsOf('event').filter((event) => event.message);
    const transactions = itemsOf('transaction');

    expect(errors).toHaveLength(1);
    expect(messages).toHaveLength(1);
    const incoming = transactions.filter((event) =>
      String(event.transaction).includes('/api/v1/login')
    );
    expect(incoming).toHaveLength(2);
    for (const event of incoming) {
      const spans = event.spans as { op?: string; data: Record<string, unknown> }[];
      // 外への要求 2 件（fetch と http）の記録があり、機密でない値は残る
      const outgoing = spans.filter((span) => span.op === 'http.client');
      expect(outgoing).toHaveLength(2);
      for (const span of outgoing) {
        expect(span.data['url.full']).toContain('page=2');
      }
    }
  });

  /**
   * @requirement user-authentication/REQ-42.4
   * @requirement user-authentication/REQ-48.8
   */
  it('本文・Cookie・認証ヘッダー・URL の機密の値を、どの種類の送信にも含めない', () => {
    const leaks = sentItems().flatMap((item) =>
      [...new Set(JSON.stringify(item.body).match(SECRET_PATTERN) ?? [])].map(
        (value) => `${item.type}: ${value}`
      )
    );

    expect(leaks).toEqual([]);
  });

  /**
   * @requirement user-authentication/REQ-42.4
   */
  it('利用者の IP アドレスを含めない', () => {
    for (const item of sentItems()) {
      expect(JSON.stringify(item.body), item.type).not.toContain(CLIENT_IP);
    }
    for (const event of [...itemsOf('event'), ...itemsOf('transaction')]) {
      expect(event.user).toBeUndefined();
    }
  });

  it('メッセージに呼び出し元の情報（スタックトレース）を付けない', () => {
    const message = itemsOf('event').find((event) => event.message);

    expect(message).toBeDefined();
    expect(message?.exception).toBeUndefined();
    expect(message?.threads).toBeUndefined();
    expect(message?.stacktrace).toBeUndefined();
  });

  it('性能の計測（プロファイル）が送られる', () => {
    expect(itemsOf('profile_chunk').length).toBeGreaterThan(0);
  });
});
