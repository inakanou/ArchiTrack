/**
 * @fileoverview アップロードの受け口（claude-connector タスク 5.3）
 *
 * `PUT /connector-uploads/:slotId` を載せる。順序は次のとおり（design §UploadRoutes）
 * 1. 送信元 IP ごとの回数制限（1 分に 10 回）。既存の制限の組み立て（`createLimiterBuilder`）・Redis の保存先・
 *    送信元の解決（`ipKeyGenerator(getClientIp(req))`。信頼する中継の段数の `trust proxy`）を使う。
 *    無効化は既存の制限と同じ判定（`isRateLimitBypassAllowed`）に従い、本番では無効にできない
 * 2. 本文を読む前の照合（`beginReceive`）：トークン・識別子・大きさの申告・種類・状態
 * 3. 経路だけの本文の読み取り（`express.raw`、10MB まで）
 * 4. 受け取り（`completeReceive`）：SHA-256 と大きさを返して上げ済みにする
 *
 * 利用者のトークンは求めない。アップロードのトークン（`Authorization: Bearer`）が資格にあたる。
 * 本文を読む前に拒むときは、接続を閉じずに残りの本文を上限つきで読み捨ててから応答する
 * （`discardUnreadBody`）。`Connection: close` で閉じると、読んでいない本文が残った接続をカーネルが reset し、
 * 本文を貯めずに中継する nginx（`proxy_request_buffering off`）が、届いていた応答を 502 に替える（RFC 9112 §9.6）。
 * 読み出しの経路（GET など）は置かない（9.7）。応答はすべて JSON で `Cache-Control: no-store` を付け、
 * エラーの応答・ログ・Sentry にトークンも `Authorization` の値も含めない（3.6）。
 *
 * Requirements (claude-connector): 3.6, 9.4, 9.5, 9.6, 9.7
 * Design: UploadRoutes、UploadSlotService（受け取り）
 */

import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import type { Logger } from 'pino';
import { getClientIp } from '../../middleware/client-ip.js';
import {
  createLimiterBuilder,
  type RateLimiterDependencies,
} from '../../middleware/rateLimit.middleware.js';
import defaultLogger from '../../utils/logger.js';
import { captureException } from '../../utils/sentry.js';
import {
  UPLOAD_ROUTE_PREFIX,
  UPLOAD_SLOT_MAX_BYTES,
  type UploadSlotService,
} from './upload-slot.service.js';

/** 送信元 IP ごとの回数制限（1 分に 10 回。design §UploadSlotService の受け取り） */
export const UPLOAD_RATE_LIMIT = { windowMs: 60 * 1000, max: 10 } as const;

/** 送信元 IP ごとの回数制限の Redis の鍵の接頭辞 */
export const UPLOAD_RATE_LIMIT_PREFIX = 'rl:connector-upload:';

/**
 * 本文を読む前に拒んだ後に読み捨てる本文の上限（バイト）。nginx の受け口の `client_max_body_size 11m` と同じ。
 * 申告がこれを超える・受けたバイトがこれを超えると、読み捨てずに接続を切る
 */
export const UNREAD_BODY_DISCARD_MAX_BYTES = 11 * 1024 * 1024;

/** 読み捨ての間に何も届かないまま待つ上限（ミリ秒）。nginx の `lingering_timeout` の既定（5 秒）に合わせる */
export const UNREAD_BODY_DISCARD_IDLE_MS = 5 * 1000;

/** 読み捨ての全体の上限（ミリ秒）。nginx の `lingering_time` の既定（30 秒）に合わせる */
export const UNREAD_BODY_DISCARD_TOTAL_MS = 30 * 1000;

/** 受け口の経路 */
export const UPLOAD_ROUTE_PATH = `${UPLOAD_ROUTE_PREFIX}/:slotId`;

/** 受け口の依存 */
export interface UploadRouteDeps {
  /** 受け取りのサービス */
  readonly uploadSlotService: Pick<
    UploadSlotService,
    'beginReceive' | 'completeReceive' | 'abortReceive'
  >;
  /** 回数制限の保存先と無効化の判定（既存の制限の組み立てと同じ依存） */
  readonly rateLimit: RateLimiterDependencies;
  readonly logger?: Pick<Logger, 'warn' | 'error'>;
}

type UploadErrorStatus = 400 | 401 | 404 | 409 | 411 | 413 | 415 | 500;

/** 拒否の応答の本文（要求の値を含めない決まりの文） */
const ERROR_BODIES: Readonly<
  Record<UploadErrorStatus, { readonly error: string; readonly message: string }>
> = {
  400: {
    error: 'invalid_request',
    message: '本文を受け取れませんでした。新しいアップロード先を発行して、送り直してください',
  },
  401: {
    error: 'unauthorized',
    message: 'アップロードのトークンを Authorization: Bearer で送ってください',
  },
  404: {
    error: 'not_found',
    message: 'アップロード先が見つからないか、トークンが一致しません',
  },
  409: {
    error: 'upload_slot_unavailable',
    message:
      'このアップロード先は使用済み・期限切れ・受け取り中のいずれかです。新しいアップロード先を発行してください',
  },
  411: {
    error: 'length_required',
    message: 'Content-Length を付けて送ってください',
  },
  413: {
    error: 'payload_too_large',
    message: `ファイルが大きすぎます（上限 ${UPLOAD_SLOT_MAX_BYTES / (1024 * 1024)}MB）`,
  },
  415: {
    error: 'unsupported_media_type',
    message: 'アップロード先を発行したときと同じ種類（Content-Type）で送ってください',
  },
  500: {
    error: 'internal_error',
    message:
      'サーバーの側で失敗しました。新しいアップロード先を発行して、時間をおいて送り直してください',
  },
};

/** `Authorization: Bearer <token>` のトークン。無い・Bearer でない・形が違えば null */
function bearerTokenOf(req: Request): string | null {
  const match = /^Bearer +([^\s]+) *$/i.exec(req.headers.authorization ?? '');
  return match?.[1] ?? null;
}

/** `Content-Type` の種類（引数を除き、前後の空白を除いて小文字にする）。無ければ null */
function mediaTypeOf(req: Request): string | null {
  const value = req.headers['content-type'];
  if (value === undefined) {
    return null;
  }
  const mediaType = value.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return mediaType === '' ? null : mediaType;
}

/** `Content-Length`。無い（chunked など）・数でなければ null */
function contentLengthOf(req: Request): number | null {
  const value = req.headers['content-length'];
  if (value === undefined || !/^\d+$/.test(value)) {
    return null;
  }
  return Number(value);
}

/** pino-http が付ける要求の識別子 */
function requestIdOf(req: Request): string | null {
  const id = (req as Request & { id?: unknown }).id;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : null;
}

/**
 * 本文を読む前に拒んだ要求の、読んでいない本文を上限つきで読み捨てる（応答の前に呼ぶ）。
 *
 * 接続は keep-alive のまま残し、本文を読み終えてから次の要求を受ける。認証の無い大きな本文で帯域と時間を
 * 使わせないよう、申告や受けたバイトが上限を超える・何も届かない・全体の時間を超えるときは接続を切る。
 * 本文はメモリに貯めない（`resume` で流して捨てる）
 */
function discardUnreadBody(req: Request): void {
  if (req.readableEnded || req.destroyed) {
    return;
  }
  const socket = req.socket;
  const declared = contentLengthOf(req);
  if (declared !== null && declared > UNREAD_BODY_DISCARD_MAX_BYTES) {
    socket.destroy();
    return;
  }
  let received = 0;
  const cut = () => {
    stop();
    socket.destroy();
  };
  const totalTimer = setTimeout(cut, UNREAD_BODY_DISCARD_TOTAL_MS);
  const onData = (chunk: Buffer) => {
    received += chunk.length;
    if (received > UNREAD_BODY_DISCARD_MAX_BYTES) {
      cut();
    }
  };
  // 終わったら自分で足した待ちの listener だけを外す。`socket.setTimeout(0)` は呼ばない
  // （応答の後に本文が終わると、Node が応答の終わりに置いた keep-alive の待ちの上限まで消してしまうため。
  // 待ちの長さは、応答の終わりに Node が keepAliveTimeout へ置き直す）
  function stop(): void {
    clearTimeout(totalTimer);
    socket.removeListener('timeout', cut);
    req.removeListener('data', onData);
    req.removeListener('end', stop);
    req.removeListener('close', stop);
  }
  socket.setTimeout(UNREAD_BODY_DISCARD_IDLE_MS, cut);
  req.on('data', onData);
  req.once('end', stop);
  req.once('close', stop);
  req.resume();
}

/**
 * 拒否の応答の後の接続の扱い
 * - `discard-unread`：本文を読む前の拒否。残りの本文を読み捨て、接続は keep-alive のまま残す
 * - `close`：本文を読み切った後の本文の読み取りの失敗（body-parser のエラーのうち、body-parser が本文を読み捨て終えたもの）。
 *   接続を閉じる。body-parser が本文を 1 バイトも読まずに返す誤り（`inflate: false` での Content-Encoding など）は、
 *   本文が残っているので `discard-unread` に回す
 * - `keep`：本文を読み切った後の拒否
 */
type AfterError = 'discard-unread' | 'close' | 'keep';

function sendError(
  req: Request,
  res: Response,
  status: UploadErrorStatus,
  after: AfterError
): void {
  if (res.headersSent) {
    return;
  }
  if (after === 'discard-unread') {
    discardUnreadBody(req);
    if (req.socket.destroyed) {
      // 上限を超える申告で接続を切った（応答は送れない）
      return;
    }
  }
  res.status(status).set('Cache-Control', 'no-store');
  if (after === 'close') {
    res.set('Connection', 'close');
  }
  if (status === 401) {
    res.set('WWW-Authenticate', 'Bearer');
  }
  res.json(ERROR_BODIES[status]);
}

/** 本文の読み取りの失敗（body-parser のエラー）を応答の状態に替える */
function statusOfBodyError(error: unknown): 400 | 413 {
  const parserError = error as { type?: unknown };
  return parserError.type === 'entity.too.large' ? 413 : 400;
}

/**
 * 受け口を載せる
 *
 * @param app - Express のアプリ
 * @param deps - 受け口の依存
 */
export function mountUploadRoutes(app: Express, deps: UploadRouteDeps): void {
  const log = deps.logger ?? defaultLogger;
  const service = deps.uploadSlotService;

  const limiter = createLimiterBuilder(deps.rateLimit)({
    windowMs: UPLOAD_RATE_LIMIT.windowMs,
    max: UPLOAD_RATE_LIMIT.max,
    prefix: UPLOAD_RATE_LIMIT_PREFIX,
    skippable: true,
    observeLimited: true,
    // 鍵は既定の送信元 IP（`ipKeyGenerator(getClientIp(req))`）
    handler: (req: Request, res: Response) => {
      const retryAfterSeconds = Number(res.getHeader('Retry-After'));
      // 経路の識別子は記録してよい（トークンは経路にもクエリにも無い）。見出しは記録しない
      log.warn({ ip: getClientIp(req) }, 'Connector upload rate limit exceeded');
      // 本文を読む前の拒否と同じく、残りの本文を読み捨ててから返す
      discardUnreadBody(req);
      if (req.socket.destroyed) {
        return;
      }
      res
        .status(429)
        .set('Cache-Control', 'no-store')
        .json({ error: 'rate_limited', retryAfterSeconds });
    },
  });

  // 経路だけの本文の読み取り。種類は照合で確かめたので問わない。圧縮した本文は受けない（展開で上限を越えさせない）
  const readBody = express.raw({
    type: () => true,
    limit: UPLOAD_SLOT_MAX_BYTES,
    inflate: false,
  });
  const readRawBody = (req: Request, res: Response): Promise<unknown> =>
    new Promise((resolve) => {
      readBody(req, res, (error?: unknown) => resolve(error));
    });

  const receive: RequestHandler = async (req, res) => {
    const slotId = String(req.params.slotId);
    let receiving = false;
    // 本文を読み切ったか（読み切る前の応答は、本文を読む前の拒否と同じく残りの本文を上限つきで読み捨てる）
    let bodyConsumed = false;
    try {
      const contentLength = contentLengthOf(req);
      const begun = await service.beginReceive({
        slotId,
        token: bearerTokenOf(req),
        contentType: mediaTypeOf(req),
        contentLength,
      });
      if (!begun.ok) {
        sendError(req, res, begun.status, 'discard-unread');
        return;
      }
      receiving = true;

      const bodyError = await readRawBody(req, res);
      if (bodyError !== undefined) {
        await service.abortReceive(slotId);
        receiving = false;
        // body-parser は本文を読む前に誤りを返すことがある（Content-Encoding が identity でないときなど）。
        // 本文が残っていれば、本文を読む前の拒否と同じく読み捨てて接続を残す
        sendError(
          req,
          res,
          statusOfBodyError(bodyError),
          req.complete ? 'close' : 'discard-unread'
        );
        return;
      }
      bodyConsumed = true;
      const body: unknown = req.body;
      const buffer = Buffer.isBuffer(body) ? body : Buffer.alloc(0);

      const received = await service.completeReceive(slotId, buffer, contentLength ?? -1);
      receiving = false;
      if (!received.ok) {
        sendError(req, res, received.status, 'keep');
        return;
      }
      res.status(200).set('Cache-Control', 'no-store').json({
        slotId: received.slotId,
        sha256: received.sha256,
        size: received.size,
      });
    } catch (error) {
      if (receiving) {
        await service.abortReceive(slotId).catch(() => undefined);
      }
      // 例外に要求の見出しは入らない（トークンは SHA-256 にしてから DB へ渡す）
      const fields = { slotId, requestId: requestIdOf(req) };
      log.error({ err: error, ...fields }, 'Connector upload receive failed');
      captureException(
        error instanceof Error ? error : new Error('Non-Error thrown in connector upload'),
        fields
      );
      sendError(req, res, 500, bodyConsumed ? 'keep' : 'discard-unread');
    }
  };

  app.put(UPLOAD_ROUTE_PATH, limiter, receive);
}
