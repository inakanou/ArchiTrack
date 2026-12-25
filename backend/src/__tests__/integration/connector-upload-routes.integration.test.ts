/**
 * @fileoverview アップロードの受け口の経路と受け取りの統合検証（claude-connector タスク 5.3）
 *
 * テスト用の実データベース・実 Redis・ローカルのストレージで、connector の載せ方（`mountConnector`）が載せた
 * `PUT /connector-uploads/:slotId` を通して確かめる。中継の段数は 1（app.ts と同じ `configureTrustProxy`）。
 * - 受け取れたら、ArchiTrack が計算した SHA-256（16 進の小文字 64 文字）と大きさを返し、上げ済みにする（9.4）
 * - 2 度目の受け取り・期限の後は受け取らずに 409（9.5）
 * - 10MB 超は 413、違う種類は 415 で、どちらも保存しない（9.6）
 * - トークンなしは 401、違うトークンは 404
 * - 上の拒否は本文を読む前に返す（本文を 1 バイトも送らずに応答が届く）
 * - 受け口から上げたファイルを読み出せない（9.7）
 * - 送信元 IP ごとの回数制限（1 分に 10 回）は信頼する中継が付けた値で数え、本番では無効にできない。
 *   試験の環境と、開発の環境の明示の無効化では外れる（E2E のため）
 * - エラーの応答・ログ・Sentry に、トークンも `Authorization` の値も無い（3.6）
 * - app.ts が受け口の部品（回数制限の保存先・ファイルの保存先・アップロード先のサービス）を connector に渡している
 *
 * Requirements (claude-connector): 3.6, 9.4, 9.5, 9.6, 9.7
 * Design: UploadRoutes、UploadSlotService（受け取り）、mountConnector と ConnectorConfig
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';

// 共通の準備（vitest.setup.ts）が伏せたログと要求のログを本物に戻し、実際に書き出される行を確かめる
vi.mock('../../utils/logger.js', async (importOriginal) => importOriginal());
vi.mock('../../middleware/logger.middleware.js', async (importOriginal) => importOriginal());
vi.mock('../../utils/sentry.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/sentry.js')>();
  return { ...actual, captureException: vi.fn() };
});

import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'crypto';
import { mkdtemp, readdir, rm } from 'fs/promises';
import http from 'http';
import net, { type AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import express, { type Express } from 'express';
import pino from 'pino';
import request from 'supertest';
import type Redis from 'ioredis';
import { validateEnv } from '../../config/env.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

// 環境変数を初期化（サービスのインポート前に実行）
validateEnv();

import getPrismaClient from '../../db.js';
import redis, { initRedis } from '../../redis.js';
import { createRuntimeMode } from '../../config/runtime-mode.js';
import { configureTrustProxy } from '../../middleware/client-ip.js';
import { httpLogger } from '../../middleware/logger.middleware.js';
import { mountExternalAppOAuth } from '../../oauth/provider.js';
import { mountConnector } from '../../connector/mount-connector.js';
import type { ConnectorCallContext } from '../../connector/connector.types.js';
import {
  UPLOAD_ROUTE_PREFIX,
  UPLOAD_SLOT_MAX_BYTES,
  UploadSlotService,
  stagingKeyOf,
  type IssuedUploadSlot,
} from '../../connector/upload/upload-slot.service.js';
import { UPLOAD_RATE_LIMIT_PREFIX } from '../../connector/upload/upload.routes.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { LocalStorageProvider } from '../../storage/local-storage.provider.js';
import { getStorageProvider } from '../../storage/index.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import logger from '../../utils/logger.js';
import { captureException } from '../../utils/sentry.js';

const MARK = 'test-cc53-upload-routes';
const CLIENT_ID = `${MARK}-client`;
const OWNER_ID = `${MARK}-owner`;
const PROJECT_ID = `${MARK}-project`;
const PURPOSE = 'received_quotation_original';
const PDF = 'application/pdf';
const PNG = 'image/png';
const ISSUER = 'http://localhost:5174';
const RESOURCE = `${ISSUER}/mcp`;
const OAUTH_KEYS = [
  'OAUTH_ALLOWED_CLIENTS',
  'OAUTH_ISSUER',
  'OAUTH_RESOURCE_URL',
  'OAUTH_JWKS',
  'OAUTH_COOKIE_KEYS',
  'OAUTH_TOKEN_HMAC_KEY',
] as const;

/** 信頼する中継の段数（app.ts と同じ configureTrustProxy に与える） */
const TRUST_PROXY_HOPS = 1;
/** 回数制限の検証の送信元（信頼する中継が付けた値。文書用のアドレス帯 RFC 5737） */
const IP = {
  production: '203.0.113.131',
  productionOther: '203.0.113.132',
  productionDisableIgnored: '203.0.113.133',
  developmentBypass: '203.0.113.134',
  testBypass: '203.0.113.135',
} as const;
/** 利用者が X-Forwarded-For の先頭に足す偽の送信元 */
const SPOOFED_IPS = Array.from({ length: 12 }, (_, i) => `198.51.100.${131 + i}`);
const MISSING_SLOT_ID = '00000000-0000-4000-8000-000000000000';

function oauthEnv(): Record<(typeof OAUTH_KEYS)[number], string> {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    OAUTH_ALLOWED_CLIENTS: JSON.stringify([
      {
        clientId: CLIENT_ID,
        clientSecret: randomBytes(24).toString('hex'),
        displayName: 'Connector Upload Test App',
        redirectUris: ['https://client.example/callback'],
      },
    ]),
    OAUTH_ISSUER: ISSUER,
    OAUTH_RESOURCE_URL: RESOURCE,
    OAUTH_JWKS: JSON.stringify({
      keys: [
        { ...privateKey.export({ format: 'jwk' }), kid: 'conn53-k1', use: 'sig', alg: 'RS256' },
      ],
    }),
    OAUTH_COOKIE_KEYS: JSON.stringify([randomBytes(32).toString('hex')]),
    OAUTH_TOKEN_HMAC_KEY: randomBytes(32).toString('hex'),
  };
}

function contextAt(now: Date): ConnectorCallContext {
  return {
    principal: {
      userId: OWNER_ID,
      clientId: CLIENT_ID,
      connectionId: `${MARK}-conn`,
      scopes: ['read', 'write'],
    },
    request: {
      requestId: `${MARK}-req`,
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.130',
      userAgent: 'Claude-User/1.0',
    },
    now,
  };
}

function sha256Hex(value: Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function forwardedFor(clientIp: string, spoofed?: string): string {
  return spoofed === undefined ? clientIp : `${spoofed}, ${clientIp}`;
}

function uploadPath(slotId: string): string {
  return `${UPLOAD_ROUTE_PREFIX}/${slotId}`;
}

interface RawResponse {
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly text: string;
}

/**
 * 見出しだけを送り、本文を 1 バイトも送らずに応答を待つ。
 * 応答が届けば、受け口は本文を読む前に返した（本文を待っていない）
 */
async function sendHeadersOnly(
  app: Express,
  path: string,
  headers: Record<string, string>,
  waitMs = 5000
): Promise<RawResponse | 'waiting'> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    return await new Promise<RawResponse | 'waiting'>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method: 'PUT', path, headers });
      const timer = setTimeout(() => {
        req.destroy();
        resolve('waiting');
      }, waitMs);
      req.on('response', (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          clearTimeout(timer);
          req.destroy();
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      });
      req.on('error', (error: NodeJS.ErrnoException) => {
        // 応答の後にこちらから切った分は無視する
        if (error.code !== 'ECONNRESET') {
          clearTimeout(timer);
          reject(error);
        }
      });
      req.flushHeaders();
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

/** nginx の受け口の本文の上限（frontend/nginx.conf の client_max_body_size 11m） */
const PROXY_BODY_LIMIT = 11 * 1024 * 1024;

/** 試験の間だけ受け口を聞く HTTP サーバー */
async function listen(
  app: Express,
  options: { keepAliveTimeout?: number } = {}
): Promise<{ port: number; close: () => Promise<void> }> {
  const server = http.createServer(app);
  if (options.keepAliveTimeout !== undefined) {
    server.keepAliveTimeout = options.keepAliveTimeout;
  }
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

interface StreamedResult {
  readonly status: number | null;
  readonly connection: string | undefined;
  /** 送っている間・応答を読む間に起きた接続の誤り（ECONNRESET・EPIPE など）。送りきる前に閉じられたら CLOSED */
  readonly error: string | null;
}

/**
 * nginx の `proxy_http_version 1.1`・`Connection ""`・`proxy_request_buffering off` と同じ形で、
 * keep-alive の接続（素の TCP）で見出しを送り、応答が届いた後も本文を最後まで送り続ける。
 * 送りきったらこちらから送信を閉じ（FIN）、サーバーが接続を閉じるのを待つ。
 * 接続が reset されると、nginx は届いていた応答を捨てて 502 にする（RFC 9112 §9.6）ので、誤りの有無も返す
 */
async function putStreaming(
  port: number,
  path: string,
  headers: Record<string, string>,
  bodyBytes: number,
  options: { chunked?: boolean } = {}
): Promise<StreamedResult> {
  const chunk = Buffer.alloc(64 * 1024, 0x61);
  const socket = net.connect(port, '127.0.0.1');
  return new Promise<StreamedResult>((resolve) => {
    const received: Buffer[] = [];
    let error: string | null = null;
    let bodySent = false;
    // 応答も誤りも届かないまま止まったら、待ち続けずに誤りとして返す
    const timer = setTimeout(() => {
      error ??= 'TIMEOUT';
      socket.destroy();
    }, 15_000);
    socket.on('data', (data: Buffer) => received.push(data));
    socket.on('error', (e: NodeJS.ErrnoException) => {
      error ??= e.code ?? e.message;
    });
    socket.on('close', () => {
      clearTimeout(timer);
      if (!bodySent) {
        error ??= 'CLOSED';
      }
      const text = Buffer.concat(received).toString('latin1');
      const head = text.slice(0, Math.max(text.indexOf('\r\n\r\n'), 0));
      const statusMatch = /^HTTP\/1\.1 (\d{3})/.exec(head);
      const connectionMatch = /\r\nconnection: *([^\r\n]*)/i.exec(head);
      resolve({
        status: statusMatch?.[1] === undefined ? null : Number(statusMatch[1]),
        connection: connectionMatch?.[1]?.trim().toLowerCase(),
        error,
      });
    });
    socket.on('connect', () => {
      const lines = [`PUT ${path} HTTP/1.1`, 'Host: 127.0.0.1'];
      const allHeaders: Record<string, string> = options.chunked
        ? { ...headers, 'Transfer-Encoding': 'chunked' }
        : { ...headers, 'Content-Length': String(bodyBytes) };
      for (const [name, value] of Object.entries(allHeaders)) {
        lines.push(`${name}: ${value}`);
      }
      socket.write(`${lines.join('\r\n')}\r\n\r\n`);
      let remaining = bodyBytes;
      const pump = () => {
        while (remaining > 0 && error === null && !socket.destroyed) {
          const size = Math.min(remaining, chunk.length);
          remaining -= size;
          const piece = size === chunk.length ? chunk : chunk.subarray(0, size);
          const flushed = options.chunked
            ? socket.write(
                Buffer.concat([Buffer.from(`${size.toString(16)}\r\n`), piece, Buffer.from('\r\n')])
              )
            : socket.write(piece);
          if (!flushed) {
            socket.once('drain', pump);
            return;
          }
        }
        if (remaining === 0 && !socket.destroyed) {
          // 送りきった（書き込みがカーネルへ渡ったら、送信を閉じてサーバーの応答の終わりを待つ）
          socket.end(options.chunked ? '0\r\n\r\n' : '', () => {
            bodySent = true;
          });
        }
      };
      pump();
    });
  });
}

/**
 * 素の TCP で見出しを送り、応答が届いてから本文を送りきって黙る。
 * サーバーが接続を閉じるまでの、本文を送りきってからの時間（ミリ秒）を返す。waitMs のうちに閉じなければ 'open'
 */
async function sendBodyAfterResponseThenIdle(
  port: number,
  path: string,
  headers: Record<string, string>,
  bodyBytes: number,
  waitMs: number
): Promise<{ status: number | null; closedAfterMs: number | null } | 'open'> {
  const socket = net.connect(port, '127.0.0.1');
  return new Promise((resolve) => {
    const received: Buffer[] = [];
    let bodyWrittenAt: number | null = null;
    let bodyStarted = false;
    let timer: NodeJS.Timeout | undefined;
    socket.on('error', () => undefined);
    socket.on('data', (data: Buffer) => {
      received.push(data);
      if (bodyStarted) return;
      bodyStarted = true;
      // 応答の後に本文の終わりが来る形にする（読み捨ての終わりが応答の後になる）
      socket.write(Buffer.alloc(bodyBytes, 0x61), () => {
        bodyWrittenAt = Date.now();
        timer = setTimeout(() => {
          socket.removeAllListeners('close');
          socket.destroy();
          resolve('open');
        }, waitMs);
      });
    });
    socket.on('close', () => {
      clearTimeout(timer);
      const statusMatch = /^HTTP\/1\.1 (\d{3})/.exec(Buffer.concat(received).toString('latin1'));
      resolve({
        status: statusMatch?.[1] === undefined ? null : Number(statusMatch[1]),
        closedAfterMs: bodyWrittenAt === null ? null : Date.now() - bodyWrittenAt,
      });
    });
    socket.on('connect', () => {
      const lines = [`PUT ${path} HTTP/1.1`, 'Host: 127.0.0.1'];
      for (const [name, value] of Object.entries({
        ...headers,
        'Content-Length': String(bodyBytes),
      })) {
        lines.push(`${name}: ${value}`);
      }
      socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    });
  });
}

/** 見出しだけを素の TCP で送り、サーバーが接続を閉じるまでに届いたバイトを返す。閉じなければ 'open' */
async function headersThenWaitClose(
  port: number,
  path: string,
  headers: Record<string, string>,
  body: Buffer = Buffer.alloc(0),
  waitMs = 3000
): Promise<{ received: string } | 'open'> {
  const socket = net.connect(port, '127.0.0.1');
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      socket.destroy();
      resolve('open');
    }, waitMs);
    socket.on('data', (data: Buffer) => chunks.push(data));
    socket.on('error', () => undefined);
    socket.on('close', () => {
      clearTimeout(timer);
      resolve({ received: Buffer.concat(chunks).toString('utf8') });
    });
    socket.on('connect', () => {
      const lines = [`PUT ${path} HTTP/1.1`, 'Host: 127.0.0.1'];
      for (const [name, value] of Object.entries(headers)) {
        lines.push(`${name}: ${value}`);
      }
      socket.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (body.length > 0) {
        socket.write(body);
      }
    });
  });
}

/** 実際のログの出力先（pino の stream）へ書かれた行。試験の出力を汚さないよう、書き出さずに集める */
const logLines: string[] = [];

function interceptLogOutput(): void {
  const stream: unknown = Reflect.get(logger, pino.symbols.streamSym);
  if (typeof stream !== 'object' || stream === null || !('write' in stream)) {
    throw new Error('ログの出力先が見つからない（試験の前提の誤り）');
  }
  vi.spyOn(stream as { write: (chunk: string) => boolean }, 'write').mockImplementation(
    (chunk: string) => {
      logLines.push(String(chunk));
      return true;
    }
  );
}

/** 今から書かれる行を集め、読む関数を返す */
function captureLogOutput(): () => string {
  logLines.length = 0;
  return () => logLines.join('\n');
}

describe('アップロードの受け口（統合・実 DB・実 Redis）', () => {
  let prisma: PrismaClient;
  let redisClient: Redis;
  let storageRoot: string;
  let storage: LocalStorageProvider;
  let service: UploadSlotService;
  let oauth: NodeJS.ProcessEnv;
  let app: Express;

  function buildApp(
    runtimeEnv: NodeJS.ProcessEnv,
    slotService: UploadSlotService = service
  ): Express {
    const target = express();
    configureTrustProxy(target, TRUST_PROXY_HOPS);
    target.use(httpLogger);
    const mounted = mountExternalAppOAuth(target, prisma, oauth);
    if (mounted === null) {
      throw new Error('外部アプリの設定が載らなかった（試験の前提の誤り）');
    }
    mountConnector(target, mounted, {
      nodeEnv: 'test',
      tools: [],
      prisma,
      upload: {
        uploadSlotService: slotService,
        rateLimit: {
          runtimeMode: createRuntimeMode(runtimeEnv),
          getRedisClient: () => redis.getClient(),
        },
      },
    });
    return target;
  }

  async function issueSlot(
    overrides: { contentType?: string; now?: Date } = {}
  ): Promise<IssuedUploadSlot> {
    const result = await service.issue(contextAt(overrides.now ?? new Date()), {
      projectId: PROJECT_ID,
      purpose: PURPOSE,
      fileName: '見積書.pdf',
      contentType: overrides.contentType ?? PDF,
    });
    if (!result.ok) {
      throw new Error(`発行に失敗した: ${result.error.code}`);
    }
    return result.value;
  }

  function put(target: Express, slotId: string, clientIp = '203.0.113.140') {
    return request(target).put(uploadPath(slotId)).set('X-Forwarded-For', forwardedFor(clientIp));
  }

  async function rowOf(slotId: string) {
    return prisma.connectorUploadSlot.findUnique({ where: { id: slotId } });
  }

  function rateLimitKeys(): string[] {
    return [...Object.values(IP), ...SPOOFED_IPS].map((ip) => `${UPLOAD_RATE_LIMIT_PREFIX}${ip}`);
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    await initRedis();
    const client = redis.getClient();
    expect(client?.status).toBe('ready');
    redisClient = client as Redis;
    await redisClient.del(...rateLimitKeys());
    interceptLogOutput();
    oauth = { ...process.env, ...oauthEnv() };

    storageRoot = await mkdtemp(join(tmpdir(), 'cc53-upload-routes-'));
    storage = new LocalStorageProvider({ basePath: storageRoot });
    await storage.initialize();
    service = new UploadSlotService({
      prisma,
      storage,
      auditLogService: new AuditLogService({ prisma }),
      publicOrigin: ISSUER,
    });
    // 試験の環境の設定（回数制限は外れる）
    app = buildApp({ NODE_ENV: 'test' });
  });

  afterEach(async () => {
    vi.mocked(captureException).mockClear();
    await prisma.connectorUploadSlot.deleteMany({ where: { clientId: CLIENT_ID } });
    await deleteAuditLogsWithArchivePermission(prisma, { actorId: OWNER_ID });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await redisClient.del(...rateLimitKeys());
    await rm(storageRoot, { recursive: true, force: true });
  });

  describe('受け取り（9.4）', () => {
    /**
     * @requirement claude-connector/REQ-9.4
     */
    it('ファイルを受け取り、ArchiTrack が計算した SHA-256 と大きさを返して上げ済みにする', async () => {
      const issued = await issueSlot();
      const body = Buffer.from(`%PDF-1.4 ${randomUUID()}`);

      const response = await put(app, issued.slotId)
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(body);

      expect(response.status, response.text).toBe(200);
      expect(response.body).toEqual({
        slotId: issued.slotId,
        sha256: sha256Hex(body),
        size: body.length,
      });
      expect(response.body.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(response.headers['cache-control']).toBe('no-store');

      const row = await rowOf(issued.slotId);
      expect(row).toMatchObject({
        status: 'UPLOADED',
        sizeBytes: body.length,
        sha256: sha256Hex(body),
        storageKey: stagingKeyOf(issued.slotId),
      });
      expect(row?.uploadedAt).toBeInstanceOf(Date);
      expect(await storage.get(stagingKeyOf(issued.slotId))).toEqual(body);
    });

    /**
     * @requirement claude-connector/REQ-9.4
     * @requirement claude-connector/REQ-9.6
     */
    it('大きさの上限（10MB）ちょうどは受け取る', async () => {
      const issued = await issueSlot();
      const body = Buffer.alloc(UPLOAD_SLOT_MAX_BYTES, 0x41);

      const response = await put(app, issued.slotId)
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(body);

      expect(response.status, response.text).toBe(200);
      expect(response.body.size).toBe(UPLOAD_SLOT_MAX_BYTES);
      expect(response.body.sha256).toBe(sha256Hex(body));
    });

    it('Content-Type の引数（charset など）は種類の比較で無視する', async () => {
      const issued = await issueSlot();
      const body = Buffer.from('%PDF-1.4 params');

      const response = await put(app, issued.slotId)
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', 'Application/PDF; charset=binary')
        .send(body);

      expect(response.status, response.text).toBe(200);
    });
  });

  describe('一度使った・期限を過ぎたアップロード先（9.5）', () => {
    /**
     * @requirement claude-connector/REQ-9.5
     */
    it('2 度目の受け取りは 409 で、最初のファイルを上書きしない', async () => {
      const issued = await issueSlot();
      const first = Buffer.from('%PDF-1.4 first');
      const second = Buffer.from('%PDF-1.4 second-body');

      const ok = await put(app, issued.slotId)
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(first);
      expect(ok.status).toBe(200);

      const again = await put(app, issued.slotId)
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(second);

      expect(again.status).toBe(409);
      expect(again.body.error).toBe('upload_slot_unavailable');
      expect(again.body).not.toHaveProperty('sha256');
      expect(await storage.get(stagingKeyOf(issued.slotId))).toEqual(first);
      expect((await rowOf(issued.slotId))?.sha256).toBe(sha256Hex(first));
    });

    /**
     * @requirement claude-connector/REQ-9.5
     */
    it('期限の後は 409 で受け取らず、保存しない', async () => {
      const issued = await issueSlot({ now: new Date(Date.now() - 6 * 60 * 1000) });

      const response = await put(app, issued.slotId)
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(Buffer.from('%PDF-1.4 late'));

      expect(response.status).toBe(409);
      expect(response.body.error).toBe('upload_slot_unavailable');
      expect((await rowOf(issued.slotId))?.status).toBe('ISSUED');
      expect(await storage.exists(stagingKeyOf(issued.slotId))).toBe(false);
    });
  });

  describe('大きさと種類（9.6）', () => {
    /**
     * @requirement claude-connector/REQ-9.6
     */
    it('10MB を超える大きさの申告は、本文を読まずに 413 で拒み、保存しない', async () => {
      const issued = await issueSlot();

      const response = await sendHeadersOnly(app, uploadPath(issued.slotId), {
        Authorization: `Bearer ${issued.token}`,
        'Content-Type': PDF,
        'Content-Length': String(UPLOAD_SLOT_MAX_BYTES + 1),
      });

      expect(response).not.toBe('waiting');
      if (response === 'waiting') return;
      expect(response.status).toBe(413);
      expect(JSON.parse(response.text).error).toBe('payload_too_large');
      // 状態を変えない（受け取り中にもしない）
      expect((await rowOf(issued.slotId))?.status).toBe('ISSUED');
      expect(await storage.exists(stagingKeyOf(issued.slotId))).toBe(false);
    });

    /**
     * @requirement claude-connector/REQ-9.6
     */
    it('発行の時と違う種類は 415 で拒み、保存しない', async () => {
      const issued = await issueSlot();

      const response = await put(app, issued.slotId)
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PNG)
        .send(Buffer.from('not a png'));

      expect(response.status).toBe(415);
      expect(response.body.error).toBe('unsupported_media_type');
      expect((await rowOf(issued.slotId))?.status).toBe('ISSUED');
      expect(await storage.exists(stagingKeyOf(issued.slotId))).toBe(false);
    });

    it('種類の申告が無ければ 415 で拒む', async () => {
      const issued = await issueSlot();

      const response = await sendHeadersOnly(app, uploadPath(issued.slotId), {
        Authorization: `Bearer ${issued.token}`,
        'Content-Length': '10',
      });

      expect(response).not.toBe('waiting');
      if (response === 'waiting') return;
      expect(response.status).toBe(415);
    });

    it('大きさの申告が無い（chunked）ときは、本文を読まずに 411 で拒む', async () => {
      const issued = await issueSlot();

      const response = await sendHeadersOnly(app, uploadPath(issued.slotId), {
        Authorization: `Bearer ${issued.token}`,
        'Content-Type': PDF,
        'Transfer-Encoding': 'chunked',
      });

      expect(response).not.toBe('waiting');
      if (response === 'waiting') return;
      expect(response.status).toBe(411);
      expect(JSON.parse(response.text).error).toBe('length_required');
      expect((await rowOf(issued.slotId))?.status).toBe('ISSUED');
    });

    /**
     * @requirement claude-connector/REQ-9.6
     */
    it('読み切った本文が上限を超える・申告と違うときは、保存せずに失敗にする（受け取りの関数を直に呼ぶ）', async () => {
      const tooLarge = await issueSlot();
      const begun = await service.beginReceive({
        slotId: tooLarge.slotId,
        token: tooLarge.token,
        contentType: PDF,
        contentLength: UPLOAD_SLOT_MAX_BYTES,
      });
      expect(begun).toEqual({ ok: true, slotId: tooLarge.slotId });
      expect((await rowOf(tooLarge.slotId))?.status).toBe('RECEIVING');
      const large = Buffer.alloc(UPLOAD_SLOT_MAX_BYTES + 1);
      expect(await service.completeReceive(tooLarge.slotId, large, large.length)).toEqual({
        ok: false,
        status: 413,
      });
      expect((await rowOf(tooLarge.slotId))?.status).toBe('FAILED');
      expect(await storage.exists(stagingKeyOf(tooLarge.slotId))).toBe(false);

      const mismatch = await issueSlot();
      await service.beginReceive({
        slotId: mismatch.slotId,
        token: mismatch.token,
        contentType: PDF,
        contentLength: 20,
      });
      expect(await service.completeReceive(mismatch.slotId, Buffer.alloc(10), 20)).toEqual({
        ok: false,
        status: 400,
      });
      expect((await rowOf(mismatch.slotId))?.status).toBe('FAILED');
      expect(await storage.exists(stagingKeyOf(mismatch.slotId))).toBe(false);
    });
  });

  describe('トークン', () => {
    it('トークンが無ければ 401 で、Bearer 以外の形も 401', async () => {
      const issued = await issueSlot();

      const missing = await put(app, issued.slotId)
        .set('Content-Type', PDF)
        .send(Buffer.from('%PDF-1.4'));
      expect(missing.status).toBe(401);
      expect(missing.body.error).toBe('unauthorized');
      expect(missing.headers['www-authenticate']).toBe('Bearer');

      const basic = await put(app, issued.slotId)
        .set('Authorization', `Basic ${issued.token}`)
        .set('Content-Type', PDF)
        .send(Buffer.from('%PDF-1.4'));
      expect(basic.status).toBe(401);
      expect((await rowOf(issued.slotId))?.status).toBe('ISSUED');
    });

    it('違うトークン・知らない識別子・形の違う識別子は 404 で、正しいトークンの受け取りを妨げない', async () => {
      const issued = await issueSlot();
      const other = await issueSlot();
      const body = Buffer.from('%PDF-1.4 after-wrong-token');

      const wrong = await put(app, issued.slotId)
        .set('Authorization', `Bearer ${randomBytes(32).toString('base64url')}`)
        .set('Content-Type', PDF)
        .send(body);
      expect(wrong.status).toBe(404);
      expect(wrong.body.error).toBe('not_found');

      // 別のアップロード先のトークン
      const crossed = await put(app, issued.slotId)
        .set('Authorization', `Bearer ${other.token}`)
        .set('Content-Type', PDF)
        .send(body);
      expect(crossed.status).toBe(404);

      const unknown = await put(app, MISSING_SLOT_ID)
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(body);
      expect(unknown.status).toBe(404);

      const malformed = await put(app, 'not-a-uuid')
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(body);
      expect(malformed.status).toBe(404);

      expect((await rowOf(issued.slotId))?.status).toBe('ISSUED');
      const ok = await put(app, issued.slotId)
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(body);
      expect(ok.status).toBe(200);
    });
  });

  describe('本文を読む前の拒否', () => {
    it('トークンなし・違うトークン・違う種類・使用済み・期限切れは、本文を 1 バイトも送らないうちに返る', async () => {
      const used = await issueSlot();
      const usedResponse = await put(app, used.slotId)
        .set('Authorization', `Bearer ${used.token}`)
        .set('Content-Type', PDF)
        .send(Buffer.from('%PDF-1.4 used'));
      expect(usedResponse.status).toBe(200);
      const expired = await issueSlot({ now: new Date(Date.now() - 6 * 60 * 1000) });
      const fresh = await issueSlot();
      const declared = String(5 * 1024 * 1024);

      const cases: Array<{ slotId: string; headers: Record<string, string>; status: number }> = [
        { slotId: fresh.slotId, headers: { 'Content-Type': PDF }, status: 401 },
        {
          slotId: fresh.slotId,
          headers: { Authorization: `Bearer ${used.token}`, 'Content-Type': PDF },
          status: 404,
        },
        {
          slotId: fresh.slotId,
          headers: { Authorization: `Bearer ${fresh.token}`, 'Content-Type': PNG },
          status: 415,
        },
        {
          slotId: used.slotId,
          headers: { Authorization: `Bearer ${used.token}`, 'Content-Type': PDF },
          status: 409,
        },
        {
          slotId: expired.slotId,
          headers: { Authorization: `Bearer ${expired.token}`, 'Content-Type': PDF },
          status: 409,
        },
      ];
      for (const testCase of cases) {
        const response = await sendHeadersOnly(app, uploadPath(testCase.slotId), {
          ...testCase.headers,
          'Content-Length': declared,
        });
        expect(response, `${testCase.status} の場合に本文を待った`).not.toBe('waiting');
        if (response === 'waiting') return;
        expect(response.status).toBe(testCase.status);
      }
      expect((await rowOf(fresh.slotId))?.status).toBe('ISSUED');
    });

    it('照合が通れば本文を待ち、本文の途中で切れたら失敗にしてもう受け取らない', async () => {
      const issued = await issueSlot();

      const response = await sendHeadersOnly(
        app,
        uploadPath(issued.slotId),
        {
          Authorization: `Bearer ${issued.token}`,
          'Content-Type': PDF,
          'Content-Length': '1024',
        },
        500
      );

      expect(response).toBe('waiting');
      await vi.waitFor(
        async () => {
          expect((await rowOf(issued.slotId))?.status).toBe('FAILED');
        },
        { timeout: 3000, interval: 50 }
      );
      expect(await storage.exists(stagingKeyOf(issued.slotId))).toBe(false);

      const retry = await put(app, issued.slotId)
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(Buffer.from('%PDF-1.4 retry'));
      expect(retry.status).toBe(409);
    });
  });

  describe('照合の失敗と同時の受け取り', () => {
    it('本文を読む前の照合が例外で失敗したら、見出しだけの要求にも 500 を返し、接続は閉じずに残りの本文を読み捨てる', async () => {
      const failing = new UploadSlotService({
        prisma,
        storage,
        auditLogService: new AuditLogService({ prisma }),
        publicOrigin: ISSUER,
      });
      vi.spyOn(failing, 'beginReceive').mockRejectedValue(new Error('database unavailable'));
      const target = buildApp({ NODE_ENV: 'test' }, failing);
      const issued = await issueSlot();

      const response = await sendHeadersOnly(target, uploadPath(issued.slotId), {
        Authorization: `Bearer ${issued.token}`,
        'Content-Type': PDF,
        'Content-Length': String(5 * 1024 * 1024),
      });

      expect(response).not.toBe('waiting');
      if (response === 'waiting') return;
      expect(response.status).toBe(500);
      // Connection: close で閉じると、送られてくる本文で接続が reset され、中継（nginx）が応答を 502 にする
      expect(response.headers.connection).not.toBe('close');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(JSON.parse(response.text).error).toBe('internal_error');
      expect(response.text).not.toContain(issued.token);
      expect((await rowOf(issued.slotId))?.status).toBe('ISSUED');
    });

    /**
     * @requirement claude-connector/REQ-9.5
     */
    it('同じアップロード先へ正しいトークンで同時に 2 つ送ると、1 つだけが 200 で、もう 1 つは 409、保存は 1 つだけ', async () => {
      const issued = await issueSlot();
      const bodies = [Buffer.from('%PDF-1.4 concurrent-a'), Buffer.from('%PDF-1.4 concurrent-bb')];

      const responses = await Promise.all(
        bodies.map((body) =>
          put(app, issued.slotId)
            .set('Authorization', `Bearer ${issued.token}`)
            .set('Content-Type', PDF)
            .send(body)
        )
      );

      expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
      const winnerIndex = responses.findIndex((r) => r.status === 200);
      const winner = bodies[winnerIndex] as Buffer;
      expect(responses[winnerIndex]?.body).toEqual({
        slotId: issued.slotId,
        sha256: sha256Hex(winner),
        size: winner.length,
      });

      const stagedNames = (await readdir(join(storageRoot, 'connector-uploads'))).filter((name) =>
        name.startsWith(issued.slotId)
      );
      expect(stagedNames).toEqual([issued.slotId]);
      expect(await storage.get(stagingKeyOf(issued.slotId))).toEqual(winner);
      const row = await rowOf(issued.slotId);
      expect(row).toMatchObject({ status: 'UPLOADED', sha256: sha256Hex(winner) });
    });
  });

  describe('本文を読む前に拒んだ後の接続（nginx の proxy_request_buffering off の中継）', () => {
    /** 競り合いで起きる reset を拾えるよう、大きな本文で繰り返す回数 */
    const ROUNDS = 5;
    const LARGE = 8 * 1024 * 1024;

    /**
     * @requirement claude-connector/REQ-9.6
     */
    it('本文を読む前に拒んだ後も本文が送られ続けるとき、接続を reset せずに応答を届ける（401・404・409・411・413・415・429・500）', async () => {
      const used = await issueSlot();
      const usedResponse = await put(app, used.slotId)
        .set('Authorization', `Bearer ${used.token}`)
        .set('Content-Type', PDF)
        .send(Buffer.from('%PDF-1.4 used'));
      expect(usedResponse.status).toBe(200);
      const fresh = await issueSlot();
      const wrongToken = randomBytes(32).toString('base64url');

      const failing = new UploadSlotService({
        prisma,
        storage,
        auditLogService: new AuditLogService({ prisma }),
        publicOrigin: ISSUER,
      });
      vi.spyOn(failing, 'beginReceive').mockRejectedValue(new Error('database unavailable'));
      // 回数制限は本番の判定で、この送信元は 10 回を使い切ってから送る
      const limitedIp = '203.0.113.137';
      await redisClient.del(`${UPLOAD_RATE_LIMIT_PREFIX}${limitedIp}`);
      const limited = buildApp({ NODE_ENV: 'production' });

      const servers = {
        app: await listen(app),
        failing: await listen(buildApp({ NODE_ENV: 'test' }, failing)),
        limited: await listen(limited),
      };
      try {
        for (let i = 0; i < 10; i++) {
          const warmUp = await put(limited, MISSING_SLOT_ID, limitedIp)
            .set('Authorization', `Bearer ${wrongToken}`)
            .set('Content-Type', PDF)
            .send(Buffer.from('x'));
          expect(warmUp.status).toBe(404);
        }

        const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
        const cases: Array<{
          readonly status: number;
          readonly port: number;
          readonly slotId: string;
          readonly headers: Record<string, string>;
          readonly bytes: number;
          readonly chunked?: boolean;
        }> = [
          {
            status: 401,
            port: servers.app.port,
            slotId: fresh.slotId,
            headers: { 'Content-Type': PDF },
            bytes: LARGE,
          },
          {
            status: 404,
            port: servers.app.port,
            slotId: fresh.slotId,
            headers: { ...auth(wrongToken), 'Content-Type': PDF },
            bytes: LARGE,
          },
          {
            status: 409,
            port: servers.app.port,
            slotId: used.slotId,
            headers: { ...auth(used.token), 'Content-Type': PDF },
            bytes: LARGE,
          },
          {
            status: 411,
            port: servers.app.port,
            slotId: fresh.slotId,
            headers: { ...auth(fresh.token), 'Content-Type': PDF },
            bytes: LARGE,
            chunked: true,
          },
          {
            status: 413,
            port: servers.app.port,
            slotId: fresh.slotId,
            headers: { ...auth(fresh.token), 'Content-Type': PDF },
            bytes: UPLOAD_SLOT_MAX_BYTES + 1,
          },
          {
            status: 415,
            port: servers.app.port,
            slotId: fresh.slotId,
            headers: { ...auth(fresh.token), 'Content-Type': PNG },
            bytes: LARGE,
          },
          {
            status: 429,
            port: servers.limited.port,
            slotId: MISSING_SLOT_ID,
            headers: { ...auth(wrongToken), 'Content-Type': PDF, 'X-Forwarded-For': limitedIp },
            bytes: LARGE,
          },
          {
            status: 500,
            port: servers.failing.port,
            slotId: fresh.slotId,
            headers: { ...auth(fresh.token), 'Content-Type': PDF },
            bytes: LARGE,
          },
        ];

        const results: string[] = [];
        for (let round = 0; round < ROUNDS; round++) {
          for (const testCase of cases) {
            const result = await putStreaming(
              testCase.port,
              uploadPath(testCase.slotId),
              testCase.headers,
              testCase.bytes,
              { chunked: testCase.chunked }
            );
            results.push(
              `${testCase.status}: status=${String(result.status)} connection=${String(result.connection)} error=${String(result.error)}`
            );
          }
        }
        const expected = Array.from({ length: ROUNDS }, () =>
          cases.map(
            (testCase) =>
              `${testCase.status}: status=${testCase.status} connection=keep-alive error=null`
          )
        ).flat();
        expect(results).toEqual(expected);
        // 拒んだアップロード先は受け取り中にもならない
        expect((await rowOf(fresh.slotId))?.status).toBe('ISSUED');
      } finally {
        await Promise.all(Object.values(servers).map((server) => server.close()));
        await redisClient.del(`${UPLOAD_RATE_LIMIT_PREFIX}${limitedIp}`);
      }
    }, 120_000);

    /**
     * @requirement claude-connector/REQ-9.6
     */
    it('nginx の上限（11MB）を超える申告や本文は、読み捨てずに接続を閉じる', async () => {
      const issued = await issueSlot();
      const wrongToken = randomBytes(32).toString('base64url');
      const server = await listen(app);
      try {
        // 申告が 11MB を超える: 本文を 1 バイトも送らないうちに閉じる
        const declared = await headersThenWaitClose(server.port, uploadPath(issued.slotId), {
          Authorization: `Bearer ${wrongToken}`,
          'Content-Type': PDF,
          'Content-Length': String(PROXY_BODY_LIMIT + 1),
        });
        expect(declared).not.toBe('open');
        if (declared === 'open') return;
        expect(declared.received).toBe('');

        // 申告が上限の内なら、拒んだ後も接続を残して本文を読み捨てる（閉じない）
        const withinLimit = await headersThenWaitClose(
          server.port,
          uploadPath(issued.slotId),
          {
            Authorization: `Bearer ${wrongToken}`,
            'Content-Type': PDF,
            'Content-Length': String(PROXY_BODY_LIMIT),
          },
          Buffer.alloc(1024, 0x61),
          1000
        );
        expect(withinLimit).toBe('open');

        // 申告の無い（chunked）本文が 11MB を超えたら閉じ、送りきらせない
        const chunked = await putStreaming(
          server.port,
          uploadPath(issued.slotId),
          { Authorization: `Bearer ${wrongToken}`, 'Content-Type': PDF },
          PROXY_BODY_LIMIT * 3,
          { chunked: true }
        );
        expect(chunked.status).toBe(404);
        expect(chunked.error).not.toBeNull();
        expect((await rowOf(issued.slotId))?.status).toBe('ISSUED');
      } finally {
        await server.close();
      }
    });
  });

  describe('読み捨ての後の接続の待ちと、本文を読まない body-parser の誤り', () => {
    /** 試験のサーバーの keep-alive の待ちの上限（短くして試験を速くする） */
    const KEEP_ALIVE_TIMEOUT_MS = 1000;

    /**
     * @requirement claude-connector/REQ-9.6
     */
    it('本文を読む前に拒み、本文を送りきった後に黙る接続は、keep-alive の待ちの上限のうちに閉じる（404・429）', async () => {
      const issued = await issueSlot();
      const wrongToken = randomBytes(32).toString('base64url');
      const limitedIp = '203.0.113.138';
      await redisClient.del(`${UPLOAD_RATE_LIMIT_PREFIX}${limitedIp}`);
      const limited = buildApp({ NODE_ENV: 'production' });
      const servers = {
        app: await listen(app, { keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS }),
        limited: await listen(limited, { keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS }),
      };
      try {
        for (let i = 0; i < 10; i++) {
          const warmUp = await put(limited, MISSING_SLOT_ID, limitedIp)
            .set('Authorization', `Bearer ${wrongToken}`)
            .set('Content-Type', PDF)
            .send(Buffer.from('x'));
          expect(warmUp.status).toBe(404);
        }
        const cases: Array<{
          status: number;
          port: number;
          slotId: string;
          extra: Record<string, string>;
        }> = [
          { status: 404, port: servers.app.port, slotId: issued.slotId, extra: {} },
          {
            status: 429,
            port: servers.limited.port,
            slotId: MISSING_SLOT_ID,
            extra: { 'X-Forwarded-For': limitedIp },
          },
        ];
        for (const testCase of cases) {
          const result = await sendBodyAfterResponseThenIdle(
            testCase.port,
            uploadPath(testCase.slotId),
            { Authorization: `Bearer ${wrongToken}`, 'Content-Type': PDF, ...testCase.extra },
            2 * 1024 * 1024,
            KEEP_ALIVE_TIMEOUT_MS * 4
          );
          expect(result, `${testCase.status} の接続が開いたまま残った`).not.toBe('open');
          if (result === 'open') return;
          expect(result.status).toBe(testCase.status);
          expect(result.closedAfterMs).not.toBeNull();
          expect(result.closedAfterMs ?? Infinity).toBeLessThan(KEEP_ALIVE_TIMEOUT_MS * 3);
        }
      } finally {
        await Promise.all(Object.values(servers).map((server) => server.close()));
        await redisClient.del(`${UPLOAD_RATE_LIMIT_PREFIX}${limitedIp}`);
      }
    });

    /**
     * @requirement claude-connector/REQ-9.6
     */
    it('圧縮の申告（Content-Encoding: gzip）で本文を読まずに拒むときも、接続を reset せずに応答を届ける', async () => {
      const server = await listen(app);
      try {
        const results: string[] = [];
        const slots: string[] = [];
        for (let round = 0; round < 5; round++) {
          const issued = await issueSlot();
          slots.push(issued.slotId);
          const result = await putStreaming(
            server.port,
            uploadPath(issued.slotId),
            {
              Authorization: `Bearer ${issued.token}`,
              'Content-Type': PDF,
              'Content-Encoding': 'gzip',
            },
            8 * 1024 * 1024
          );
          results.push(
            `status=${String(result.status)} connection=${String(result.connection)} error=${String(result.error)}`
          );
        }
        expect(results).toEqual(
          Array.from({ length: 5 }, () => 'status=400 connection=keep-alive error=null')
        );
        for (const slotId of slots) {
          expect(await storage.exists(stagingKeyOf(slotId))).toBe(false);
        }
      } finally {
        await server.close();
      }
    }, 60_000);
  });

  describe('読み出しの経路が無い（9.7）', () => {
    /**
     * @requirement claude-connector/REQ-9.7
     */
    it('上げたファイルを GET・HEAD・POST で読み出せない', async () => {
      const issued = await issueSlot();
      const body = Buffer.from(`%PDF-1.4 secret-${randomUUID()}`);
      const uploaded = await put(app, issued.slotId)
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(body);
      expect(uploaded.status).toBe(200);

      for (const method of ['get', 'head', 'post'] as const) {
        const response = await request(app)
          [method](uploadPath(issued.slotId))
          .set('Authorization', `Bearer ${issued.token}`);
        expect(response.status, method).toBe(404);
        expect(response.text ?? '').not.toContain(body.toString('utf8'));
      }
    });
  });

  describe('送信元 IP ごとの回数制限', () => {
    it('本番の判定では、信頼する中継が付けた送信元ごとに 1 分 10 回までで、11 回目は 429（先頭の偽の値で数えない）', async () => {
      const limited = buildApp({ NODE_ENV: 'production' });
      const issued = await issueSlot();

      for (let i = 0; i < 10; i++) {
        const response = await request(limited)
          .put(uploadPath(MISSING_SLOT_ID))
          .set('X-Forwarded-For', forwardedFor(IP.production, SPOOFED_IPS[i]))
          .set('Content-Type', PDF)
          .send(Buffer.from('x'));
        expect(response.status, `${i + 1} 回目`).toBe(401);
      }

      // 正しいトークンでも、回数の超過は照合の前に 429 で返し、アップロード先を使わない
      const over = await request(limited)
        .put(uploadPath(issued.slotId))
        .set('X-Forwarded-For', forwardedFor(IP.production, SPOOFED_IPS[10]))
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(Buffer.from('%PDF-1.4 over'));
      expect(over.status).toBe(429);
      expect(over.headers['retry-after']).toMatch(/^\d+$/);
      expect(over.body).toEqual({
        error: 'rate_limited',
        retryAfterSeconds: Number(over.headers['retry-after']),
      });
      expect(over.headers['cache-control']).toBe('no-store');
      expect(JSON.stringify(over.body)).not.toContain(issued.token);
      expect((await rowOf(issued.slotId))?.status).toBe('ISSUED');

      // 信頼する中継が付けた値だけを鍵にする
      expect(Number(await redisClient.get(`${UPLOAD_RATE_LIMIT_PREFIX}${IP.production}`))).toBe(11);
      for (const spoofed of SPOOFED_IPS) {
        expect(await redisClient.exists(`${UPLOAD_RATE_LIMIT_PREFIX}${spoofed}`)).toBe(0);
      }

      // 別の送信元は別に数える
      const other = await request(limited)
        .put(uploadPath(issued.slotId))
        .set('X-Forwarded-For', forwardedFor(IP.productionOther))
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(Buffer.from('%PDF-1.4 other-ip'));
      expect(other.status).toBe(200);
    });

    it('本番では DISABLE_RATE_LIMIT を付けても無効にならない', async () => {
      const limited = buildApp({ NODE_ENV: 'production', DISABLE_RATE_LIMIT: 'true' });

      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) {
        const response = await request(limited)
          .put(uploadPath(MISSING_SLOT_ID))
          .set('X-Forwarded-For', forwardedFor(IP.productionDisableIgnored))
          .send(Buffer.from('x'));
        statuses.push(response.status);
      }

      expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
      expect(statuses[10]).toBe(429);
    });

    it('開発の環境の明示の無効化と、試験の環境では外れる（E2E は同じ送信元から続けて送る）', async () => {
      const development = buildApp({ NODE_ENV: 'development', DISABLE_RATE_LIMIT: 'true' });
      const test = buildApp({ NODE_ENV: 'test' });

      for (const [target, ip] of [
        [development, IP.developmentBypass],
        [test, IP.testBypass],
      ] as const) {
        for (let i = 0; i < 12; i++) {
          const response = await request(target)
            .put(uploadPath(MISSING_SLOT_ID))
            .set('X-Forwarded-For', forwardedFor(ip))
            .send(Buffer.from('x'));
          expect(response.status, `${ip} の ${i + 1} 回目`).toBe(401);
        }
      }
    });
  });

  describe('記録に値を出さない（3.6）', () => {
    /**
     * @requirement claude-connector/REQ-3.6
     */
    it('受け取り・拒否・回数の超過の、応答とログにトークンも Authorization の値も無い', async () => {
      const readLogs = captureLogOutput();
      const limited = buildApp({ NODE_ENV: 'production' });
      const issued = await issueSlot();
      const wrongToken = randomBytes(32).toString('base64url');
      const responses: request.Response[] = [];
      const ip = '203.0.113.136';
      await redisClient.del(`${UPLOAD_RATE_LIMIT_PREFIX}${ip}`);

      const send = (slotId: string, token: string, type = PDF) =>
        request(limited)
          .put(uploadPath(slotId))
          .set('X-Forwarded-For', ip)
          .set('Authorization', `Bearer ${token}`)
          .set('Content-Type', type)
          .send(Buffer.from('%PDF-1.4 log-check'));

      responses.push(await send(issued.slotId, wrongToken)); // 404
      responses.push(await send(issued.slotId, issued.token, PNG)); // 415
      responses.push(await send(issued.slotId, issued.token)); // 200
      responses.push(await send(issued.slotId, issued.token)); // 409
      for (let i = 0; i < 7; i++) {
        responses.push(await send(MISSING_SLOT_ID, issued.token)); // 404 ×6, 429
      }
      await redisClient.del(`${UPLOAD_RATE_LIMIT_PREFIX}${ip}`);

      expect(responses.map((r) => r.status)).toEqual([
        404, 415, 200, 409, 404, 404, 404, 404, 404, 404, 429,
      ]);
      const logs = readLogs();
      // 経路の記録は残っている（何も記録しないことで通っていない）。識別子は伏せる（user-authentication 要件52.4）
      expect(logs).toContain(uploadPath('[REDACTED]'));
      expect(logs).not.toContain(uploadPath(issued.slotId));
      for (const secret of [issued.token, wrongToken]) {
        expect(logs).not.toContain(secret);
        for (const response of responses) {
          expect(response.text).not.toContain(secret);
          expect(JSON.stringify(response.headers)).not.toContain(secret);
        }
      }
      expect(logs).not.toMatch(/Bearer [A-Za-z0-9_-]{20,}/);
    });

    /**
     * @requirement claude-connector/REQ-3.6
     */
    it('保存の失敗は 500 の決まりの応答にし、ログと Sentry にトークンも Authorization の値も渡さない', async () => {
      const readLogs = captureLogOutput();
      const failing = new UploadSlotService({
        prisma,
        storage: {
          get: (key) => storage.get(key),
          delete: (key) => storage.delete(key),
          upload: () => Promise.reject(new Error('storage unavailable')),
        },
        auditLogService: new AuditLogService({ prisma }),
        publicOrigin: ISSUER,
      });
      const target = buildApp({ NODE_ENV: 'test' }, failing);
      const issued = await issueSlot();

      const response = await put(target, issued.slotId)
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(Buffer.from('%PDF-1.4 storage-failure'));

      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        error: 'internal_error',
        message: expect.any(String),
      });
      expect(response.text).not.toContain('storage unavailable');
      expect((await rowOf(issued.slotId))?.status).toBe('FAILED');

      const logs = readLogs();
      expect(logs).toContain('storage unavailable');
      expect(logs).not.toContain(issued.token);
      expect(vi.mocked(captureException)).toHaveBeenCalledTimes(1);
      const sentryPayload = JSON.stringify(vi.mocked(captureException).mock.calls, (_key, value) =>
        value instanceof Error ? { message: value.message, stack: value.stack } : value
      );
      expect(sentryPayload).toContain('storage unavailable');
      expect(sentryPayload).not.toContain(issued.token);
      expect(sentryPayload.toLowerCase()).not.toContain('authorization');
    });
  });

  describe('app.ts の組み込み', () => {
    const saved = new Map<string, string | undefined>();
    let realApp: Express;

    beforeAll(async () => {
      for (const key of OAUTH_KEYS) {
        saved.set(key, process.env[key]);
      }
      Object.assign(process.env, oauthEnv());
      ({ default: realApp } = await import('../../app.js'));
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

    it('app.ts の受け口が、アプリのファイルの保存先へ受け取って上げ済みにする', async () => {
      const issued = await issueSlot();
      const body = Buffer.from(`%PDF-1.4 app-${randomUUID()}`);

      const response = await request(realApp)
        .put(uploadPath(issued.slotId))
        .set('Authorization', `Bearer ${issued.token}`)
        .set('Content-Type', PDF)
        .send(body);

      expect(response.status, response.text).toBe(200);
      expect(response.body).toEqual({
        slotId: issued.slotId,
        sha256: sha256Hex(body),
        size: body.length,
      });
      const appStorage = getStorageProvider();
      expect(appStorage).not.toBeNull();
      expect(await appStorage?.get(stagingKeyOf(issued.slotId))).toEqual(body);
      await appStorage?.delete(stagingKeyOf(issued.slotId));
    });
  });
});
