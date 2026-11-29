/**
 * @fileoverview アップロードの受け口の単体の試験（claude-connector タスク 5.3）
 *
 * 受け取りのサービスを偽物にし、`PUT /connector-uploads/:slotId` の順序と応答を確かめる
 * （実 DB・実 Redis・nginx の前提での確かめは connector-upload-routes の統合の試験）。
 * - 本文を読む前に、見出しから作ったトークン・種類（引数を除き小文字）・大きさの申告で照合する（9.5, 9.6）
 * - 照合の拒否は決まりの文の JSON で返し、401 には `WWW-Authenticate: Bearer` を付ける。本文の受け取りを呼ばない
 * - 受け取れたら SHA-256 と大きさを返す（9.4）。受け取りの拒否（400・413）も決まりの文で返す
 * - 本文の読み取りの失敗（圧縮・上限超え）は受け取り中を失敗に戻して 400・413 にする（9.6）
 * - 途中の例外は 500 にし、受け取り中を失敗にする。ログと Sentry にトークンも Authorization の値も出さない（3.6）
 * - 送信元 IP ごとに 1 分 10 回を超えると 429 で、本文の照合を呼ばない
 * - 読み出しの経路は置かない（9.7）
 * - 応答はすべて `Cache-Control: no-store`
 *
 * Requirements (claude-connector): 3.6, 9.4, 9.5, 9.6, 9.7
 */

import http from 'http';
import type { AddressInfo } from 'net';
import express, { type Express } from 'express';
import request from 'supertest';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../utils/sentry.js', () => ({ captureException: vi.fn() }));

import { captureException } from '../../../utils/sentry.js';
import {
  UPLOAD_RATE_LIMIT,
  UNREAD_BODY_DISCARD_MAX_BYTES,
  mountUploadRoutes,
  type UploadRouteDeps,
} from '../../../connector/upload/upload.routes.js';
import { UPLOAD_SLOT_MAX_BYTES } from '../../../connector/upload/upload-slot.service.js';

const SLOT_ID = '77777777-7777-4777-8777-777777777777';
const PATH = `/connector-uploads/${SLOT_ID}`;
const TOKEN = 'upload-token-secret-value';
const SHA256 = 'a'.repeat(64);

type FakeService = {
  beginReceive: ReturnType<typeof vi.fn>;
  completeReceive: ReturnType<typeof vi.fn>;
  abortReceive: ReturnType<typeof vi.fn>;
};

function setup() {
  const service: FakeService = {
    beginReceive: vi.fn().mockResolvedValue({ ok: true, slotId: SLOT_ID }),
    completeReceive: vi.fn(async (slotId: string, body: Buffer) => ({
      ok: true,
      slotId,
      sha256: SHA256,
      size: body.length,
    })),
    abortReceive: vi.fn().mockResolvedValue(undefined),
  };
  const logger = { warn: vi.fn(), error: vi.fn() };
  const app: Express = express();
  mountUploadRoutes(app, {
    uploadSlotService: service as unknown as UploadRouteDeps['uploadSlotService'],
    rateLimit: {
      runtimeMode: { isRateLimitBypassAllowed: () => false },
      getRedisClient: () => null,
    },
    logger,
  });
  return { app, service, logger };
}

function put(app: Express, body: string | Buffer = 'abc') {
  return request(app)
    .put(PATH)
    .set('Authorization', `Bearer ${TOKEN}`)
    .set('Content-Type', 'application/pdf')
    .send(body);
}

/** 記録・Sentry に渡した値にトークンが入っていない */
function expectNoTokenIn(value: unknown): void {
  const text = JSON.stringify(value, (_key, v: unknown) =>
    v instanceof Error ? { name: v.name, message: v.message, stack: v.stack } : v
  );
  expect(text).not.toContain(TOKEN);
  expect(text).not.toContain('Bearer');
}

describe('アップロードの受け口', () => {
  beforeEach(() => {
    vi.mocked(captureException).mockReset();
  });

  describe('受け取り（9.4）', () => {
    it('見出しから作った照合の入力で照合し、読み切った本文を受け取って SHA-256 と大きさを返す', async () => {
      const { app, service } = setup();

      const response = await request(app)
        .put(PATH)
        .set('Authorization', `bearer   ${TOKEN}  `)
        .set('Content-Type', ' Application/PDF ; charset=binary')
        .send(Buffer.from('%PDF-1.7'));

      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({ slotId: SLOT_ID, sha256: SHA256, size: 8 });
      expect(service.beginReceive).toHaveBeenCalledWith({
        slotId: SLOT_ID,
        token: TOKEN,
        contentType: 'application/pdf',
        contentLength: 8,
      });
      expect(service.completeReceive).toHaveBeenCalledWith(SLOT_ID, Buffer.from('%PDF-1.7'), 8);
      expect(JSON.stringify(response.body)).not.toContain(TOKEN);
    });

    it('Bearer でない資格・形の違うトークンは null として照合に渡す', async () => {
      const { app, service } = setup();
      service.beginReceive.mockResolvedValue({ ok: false, status: 401 });

      await request(app).put(PATH).set('Authorization', `Basic ${TOKEN}`).send('a');
      await request(app).put(PATH).set('Authorization', 'Bearer two tokens').send('a');
      await request(app).put(PATH).send('a');

      expect(service.beginReceive.mock.calls.map(([input]) => input.token)).toEqual([
        null,
        null,
        null,
      ]);
    });

    it('受け取りの拒否（申告と違う大きさ）は決まりの文で返す', async () => {
      const { app, service } = setup();
      service.completeReceive.mockResolvedValue({ ok: false, status: 400 });

      const response = await put(app);

      expect(response.status).toBe(400);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body.error).toBe('invalid_request');
      expect(service.abortReceive).not.toHaveBeenCalled();
    });
  });

  describe('本文を読む前の照合の拒否（9.5, 9.6）', () => {
    it('トークンが無ければ 401 と WWW-Authenticate: Bearer を返し、本文を受け取らない', async () => {
      const { app, service } = setup();
      service.beginReceive.mockResolvedValue({ ok: false, status: 401 });

      const response = await request(app)
        .put(PATH)
        .set('Content-Type', 'application/pdf')
        .send('abc');

      expect(response.status).toBe(401);
      expect(response.headers['www-authenticate']).toBe('Bearer');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        error: 'unauthorized',
        message: 'アップロードのトークンを Authorization: Bearer で送ってください',
      });
      expect(service.completeReceive).not.toHaveBeenCalled();
    });

    it.each([
      [404, 'not_found'],
      [409, 'upload_slot_unavailable'],
      [411, 'length_required'],
      [413, 'payload_too_large'],
      [415, 'unsupported_media_type'],
    ] as const)(
      '照合が %i なら決まりの文（%s）で返し、本文を受け取らない',
      async (status, error) => {
        const { app, service } = setup();
        service.beginReceive.mockResolvedValue({ ok: false, status });

        const response = await put(app);

        expect(response.status).toBe(status);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers['www-authenticate']).toBeUndefined();
        expect(response.body.error).toBe(error);
        expect(typeof response.body.message).toBe('string');
        expect(JSON.stringify(response.body)).not.toContain(TOKEN);
        expect(service.completeReceive).not.toHaveBeenCalled();
      }
    );

    it('上限を超える申告は 413 と示し、10MB を上限の文に出す', async () => {
      const { app, service } = setup();
      service.beginReceive.mockResolvedValue({ ok: false, status: 413 });

      const response = await put(app);

      expect(response.body.message).toContain(`${UPLOAD_SLOT_MAX_BYTES / (1024 * 1024)}MB`);
    });

    it('読み捨ての上限を超える申告では、本文を読み捨てずに接続を切る', async () => {
      const { app, service } = setup();
      service.beginReceive.mockResolvedValue({ ok: false, status: 413 });
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const { port } = server.address() as AddressInfo;
        const outcome = await new Promise<string>((resolve) => {
          const req = http.request({
            host: '127.0.0.1',
            port,
            method: 'PUT',
            path: PATH,
            headers: {
              Authorization: `Bearer ${TOKEN}`,
              'Content-Type': 'application/pdf',
              'Content-Length': String(UNREAD_BODY_DISCARD_MAX_BYTES + 1),
            },
          });
          req.on('response', (res) => resolve(`response:${res.statusCode}`));
          req.on('error', () => resolve('closed'));
          // 本文は送らない（申告だけで切られる）
          req.flushHeaders();
        });
        expect(outcome).toBe('closed');
        expect(service.completeReceive).not.toHaveBeenCalled();
      } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('大きさの申告と種類の無い要求（chunked）は、どちらも null として照合に渡す', async () => {
      const { app, service } = setup();
      service.beginReceive.mockResolvedValue({ ok: false, status: 411 });
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const { port } = server.address() as AddressInfo;
        const status = await new Promise<number | undefined>((resolve, reject) => {
          const req = http.request({
            host: '127.0.0.1',
            port,
            method: 'PUT',
            path: PATH,
            headers: { Authorization: `Bearer ${TOKEN}`, 'Transfer-Encoding': 'chunked' },
          });
          req.on('response', (res) => {
            res.resume();
            resolve(res.statusCode);
          });
          req.on('error', reject);
          req.write('ab');
          req.end('cd');
        });
        expect(status).toBe(411);
        expect(service.beginReceive).toHaveBeenCalledWith({
          slotId: SLOT_ID,
          token: TOKEN,
          contentType: null,
          contentLength: null,
        });
      } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });

  describe('本文の読み取りの失敗（9.6）', () => {
    it('圧縮した本文は受けず、受け取り中を失敗に戻して 400 にする', async () => {
      const { app, service } = setup();

      const response = await put(app).set('Content-Encoding', 'gzip');

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('invalid_request');
      expect(service.abortReceive).toHaveBeenCalledWith(SLOT_ID);
      expect(service.completeReceive).not.toHaveBeenCalled();
    });

    it('上限を超える本文は読み切らずに受け取り中を失敗に戻して 413 にする', async () => {
      const { app, service } = setup();

      const response = await put(app, Buffer.alloc(UPLOAD_SLOT_MAX_BYTES + 1));

      expect(response.status).toBe(413);
      expect(response.body.error).toBe('payload_too_large');
      expect(service.abortReceive).toHaveBeenCalledWith(SLOT_ID);
      expect(service.completeReceive).not.toHaveBeenCalled();
    });
  });

  describe('途中の例外（3.6）', () => {
    it('受け取りの途中の例外は受け取り中を失敗にして 500 にし、ログと Sentry にトークンを出さない', async () => {
      const { app, service, logger } = setup();
      service.completeReceive.mockRejectedValue(new Error('storage down'));
      service.abortReceive.mockRejectedValue(new Error('db down'));

      const response = await put(app);

      expect(response.status).toBe(500);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body.error).toBe('internal_error');
      expect(service.abortReceive).toHaveBeenCalledWith(SLOT_ID);
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ slotId: SLOT_ID, requestId: null }),
        'Connector upload receive failed'
      );
      expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
        slotId: SLOT_ID,
        requestId: null,
      });
      expectNoTokenIn(logger.error.mock.calls);
      expectNoTokenIn(vi.mocked(captureException).mock.calls);
    });

    it('照合の前の例外は受け取り中にしていないので戻さず、Error でない値も Error にして Sentry へ送る', async () => {
      const { app, service } = setup();
      service.beginReceive.mockRejectedValue('not an error');

      const response = await put(app);

      expect(response.status).toBe(500);
      expect(service.abortReceive).not.toHaveBeenCalled();
      const [error] = vi.mocked(captureException).mock.calls[0] ?? [];
      expect(error).toBeInstanceOf(Error);
      expect(error?.message).toBe('Non-Error thrown in connector upload');
    });
  });

  describe('送信元 IP ごとの回数制限', () => {
    it(`1 分に ${UPLOAD_RATE_LIMIT.max} 回を超えると 429 と待つ秒数を返し、照合を呼ばない`, async () => {
      const { app, service, logger } = setup();

      for (let i = 0; i < UPLOAD_RATE_LIMIT.max; i += 1) {
        expect((await put(app)).status).toBe(200);
      }
      const limited = await put(app);

      expect(limited.status).toBe(429);
      expect(limited.headers['cache-control']).toBe('no-store');
      expect(limited.body.error).toBe('rate_limited');
      expect(limited.body.retryAfterSeconds).toBeGreaterThan(0);
      expect(service.beginReceive).toHaveBeenCalledTimes(UPLOAD_RATE_LIMIT.max);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ ip: expect.any(String) }),
        'Connector upload rate limit exceeded'
      );
      expectNoTokenIn(logger.warn.mock.calls);
    });
  });

  describe('読み出しの経路（9.7）', () => {
    it('GET などの読み出しの経路は置かない', async () => {
      const { app } = setup();
      for (const method of ['get', 'post', 'delete'] as const) {
        const response = await request(app)[method](PATH).set('Authorization', `Bearer ${TOKEN}`);
        expect(response.status).toBe(404);
      }
    });
  });
});
