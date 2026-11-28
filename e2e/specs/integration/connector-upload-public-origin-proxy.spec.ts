/**
 * @fileoverview 公開オリジンから connector のアップロードの受け口（/connector-uploads/:slotId）へ届く中継の E2E テスト
 *
 * claude-connector タスク5.4。design.md の File Structure Plan（`frontend/nginx.conf` の
 * `~ "^/connector-uploads/[0-9a-f-]{36}$"`：本文 11MB、本文を貯めずに中継、経路の文字の検査、JSON の 413）と
 * UploadRoutes。試験環境の実際の nginx と backend へ要求し、中継の設定そのものを観測する。
 *
 * Requirements coverage (claude-connector):
 * - REQ-9.4: アップロード先に上げたファイルを受け取り、ArchiTrack が計算した SHA-256 と大きさを応答で返す
 * - REQ-9.6: 大きさの上限を超えるファイルを保存せずに拒否する
 * - design.md Testing Strategy「受け口の早い拒否」: 本文を貯めずに中継する経路で、backend が本文を読まずに返す
 *   拒否（401・404・413）が、nginx の 502 ではなくその応答のまま届く
 *
 * 観測の方針:
 * - 応答の差し替えは用いない。
 * - `node:http` で送る。Playwright の要求は URL の `..` を正規化するため。
 * - アップロード先は DB の試料で用意する（発行の操作を /mcp へ登録するのはタスク7で、それまで E2E から
 *   発行できないため）。行の形は発行のサービス（UploadSlotService.issue）と同じで、トークンは SHA-256 だけを残す。
 *   発行の操作を通した E2E はタスク9.6 が持つ。
 * - 本文が backend へ届いたかは、アップロード先の状態（DB）と応答の本文の形（nginx の JSON か backend の JSON か）で確かめる。
 */

import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { API_BASE_URL, FRONTEND_BASE_URL } from '../../config';
import { getPrismaClient } from '../../fixtures/database';
import {
  expectSecurityHeaders,
  expectServerWithoutVersion,
  headerValues,
  type HeaderEntry,
} from '../../helpers/frontend-security-headers';
import { TEST_USERS } from '../../helpers/test-users';

const APP_ORIGIN = new URL(FRONTEND_BASE_URL).origin;
const UPLOAD_PATH_PREFIX = '/connector-uploads';

/** 受け口の上限（backend の UPLOAD_SLOT_MAX_BYTES。受領見積書の画面と同じ 10MB） */
const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
/** nginx の受け口の本文の上限（`client_max_body_size 11m`） */
const PROXY_BODY_LIMIT_BYTES = 11 * 1024 * 1024;

/** 試験の環境の外部アプリ（docker-compose.test.yml の OAUTH_ALLOWED_CLIENTS） */
const TEST_CLIENT_ID = 'architrack-test-client';
const CONTENT_TYPE = 'application/pdf';
const PURPOSE = 'received_quotation_original';
/** 発行のサービスと同じ期限（5 分） */
const SLOT_TTL_MS = 5 * 60 * 1000;
/**
 * backend のコンテナの中の仮置きの場所（docker-compose.test.yml・docker-compose.ci.yml の LOCAL_STORAGE_PATH と、
 * UploadSlotService の stagingKeyOf の `connector-uploads/<slotId>`）。保存先は tmpfs（RAM）なので後片付けで消す
 */
const STAGING_DIR_IN_BACKEND = '/app/storage/connector-uploads';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * この試験が上げた仮置きのファイルを、backend のコンテナの中で消す。
 * コンテナは API_BASE_URL のポートを公開しているもの（試験の環境は architrack-backend-test、CI は architrack-backend）。
 * 見つからない・消せないときは失敗させる（溜まり続けるのを黙って見逃さない）
 */
function removeStagedFiles(slotIds: readonly string[]): void {
  if (slotIds.length === 0) return;
  const port = new URL(API_BASE_URL).port || '80';
  const containers = execFileSync(
    'docker',
    ['ps', '--filter', `publish=${port}`, '--format', '{{.Names}}'],
    { encoding: 'utf8' }
  )
    .split('\n')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  if (containers.length !== 1) {
    throw new Error(
      `ポート ${port} を公開する backend のコンテナが 1 つに定まりません: ${JSON.stringify(containers)}`
    );
  }
  const paths = slotIds.map((slotId) => {
    if (!UUID_PATTERN.test(slotId)) {
      throw new Error(`アップロード先の識別子の形が違います: ${slotId}`);
    }
    return `${STAGING_DIR_IN_BACKEND}/${slotId}`;
  });
  execFileSync('docker', ['exec', containers[0]!, 'rm', '-f', '--', ...paths]);
}

interface RawResponse {
  status: number;
  headers: HeaderEntry[];
  body: string;
}

/**
 * パスを正規化せずに画面の配信元へ送り、遷移を追わずに応答を返す。本文は Content-Length を付けて送る。
 * nginx の 413 は本文を読み切る前に応答して接続を閉じうるので、応答を受けた後の送信側の誤り（EPIPE・ECONNRESET）は
 * 応答の観測の妨げにしない（backend の本文を読む前の拒否は、残りの本文を読み捨てて接続を閉じない）
 */
function send(
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: Buffer } = {}
): Promise<RawResponse> {
  const origin = new URL(APP_ORIGIN);
  return new Promise((resolve, reject) => {
    let responded = false;
    const request = http.request(
      {
        hostname: origin.hostname,
        port: origin.port,
        method,
        path,
        headers:
          options.body === undefined
            ? options.headers
            : { ...options.headers, 'Content-Length': String(options.body.length) },
      },
      (response) => {
        responded = true;
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => {
          const headers: HeaderEntry[] = [];
          for (let i = 0; i < response.rawHeaders.length; i += 2) {
            headers.push({ name: response.rawHeaders[i]!, value: response.rawHeaders[i + 1]! });
          }
          resolve({
            status: response.statusCode ?? 0,
            headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    request.on('error', (error) => {
      if (!responded) reject(error);
    });
    request.end(options.body);
  });
}

function header(response: RawResponse, name: string): string {
  const values = headerValues(response.headers, name);
  expect(values, `${name} が一つある`).toHaveLength(1);
  return values[0]!;
}

interface PreparedSlot {
  slotId: string;
  token: string;
  path: string;
}

let projectId: string;
let userId: string;
const createdSlotIds: string[] = [];

/** 発行のサービスと同じ形のアップロード先を DB に用意する（トークンは SHA-256 だけを残す） */
async function prepareSlot(): Promise<PreparedSlot> {
  const token = randomBytes(32).toString('base64url');
  const issuedAt = new Date();
  const slot = await getPrismaClient().connectorUploadSlot.create({
    data: {
      tokenHash: createHash('sha256').update(token).digest('hex'),
      userId,
      clientId: TEST_CLIENT_ID,
      projectId,
      purpose: PURPOSE,
      fileName: 'quotation.pdf',
      contentType: CONTENT_TYPE,
      issuedAt,
      expiresAt: new Date(issuedAt.getTime() + SLOT_TTL_MS),
    },
    select: { id: true },
  });
  createdSlotIds.push(slot.id);
  return { slotId: slot.id, token, path: `${UPLOAD_PATH_PREFIX}/${slot.id}` };
}

async function slotState(slotId: string) {
  return getPrismaClient().connectorUploadSlot.findUniqueOrThrow({
    where: { id: slotId },
    select: { status: true, sizeBytes: true, sha256: true },
  });
}

function uploadHeaders(slot: PreparedSlot): Record<string, string> {
  return { Authorization: `Bearer ${slot.token}`, 'Content-Type': CONTENT_TYPE };
}

/** PDF の見出しで始まる、指定の大きさ（バイト）ちょうどの本文 */
function pdfBodyOfSize(bytes: number): Buffer {
  const body = Buffer.alloc(bytes, 0x61);
  body.write('%PDF-1.4\n', 0, 'latin1');
  return body;
}

test.describe('公開オリジンから connector のアップロードの受け口への中継（claude-connector 5.4）', () => {
  test.beforeAll(async () => {
    const prisma = getPrismaClient();
    const admin = await prisma.user.findUnique({
      where: { email: TEST_USERS.ADMIN_USER.email },
      select: { id: true },
    });
    if (!admin) {
      throw new Error(`利用者 ${TEST_USERS.ADMIN_USER.email} が見つかりません（検証の前提の誤り）`);
    }
    userId = admin.id;
    const project = await prisma.project.create({
      data: {
        name: `connector-upload-proxy_${Date.now()}`,
        salesPersonId: admin.id,
        createdById: admin.id,
      },
      select: { id: true },
    });
    projectId = project.id;
  });

  test.afterAll(async () => {
    const prisma = getPrismaClient();
    // 上げた仮置きのファイルも消す（行だけを消すと、試験の環境の tmpfs に溜まり続ける）
    removeStagedFiles(createdSlotIds);
    await prisma.connectorUploadSlot.deleteMany({ where: { id: { in: createdSlotIds } } });
    if (projectId) {
      await prisma.project.delete({ where: { id: projectId } });
    }
  });

  /** @requirement claude-connector/REQ-9.4 */
  test('公開オリジンの受け口へ上限ちょうど（10MB）のファイルを上げると、backend が計算した SHA-256 と大きさが返る', async () => {
    const slot = await prepareSlot();
    // nginx の既定の本文の上限（1MB）を超え、backend の上限（10MB）ちょうどの本文
    const body = pdfBodyOfSize(UPLOAD_MAX_BYTES);
    const expectedSha256 = createHash('sha256').update(body).digest('hex');

    const response = await send('PUT', slot.path, { headers: uploadHeaders(slot), body });

    expect(response.status, response.body).toBe(200);
    expect(header(response, 'content-type')).toContain('application/json');
    expect(header(response, 'cache-control')).toBe('no-store');
    const result: unknown = JSON.parse(response.body);
    expect(result).toEqual({ slotId: slot.slotId, sha256: expectedSha256, size: body.length });
    expect(expectedSha256).toMatch(/^[0-9a-f]{64}$/);
    expectSecurityHeaders(response.headers, `PUT ${UPLOAD_PATH_PREFIX}/:slotId`);
    expectServerWithoutVersion(response.headers, `PUT ${UPLOAD_PATH_PREFIX}/:slotId`);

    expect(await slotState(slot.slotId)).toEqual({
      status: 'UPLOADED',
      sizeBytes: body.length,
      sha256: expectedSha256,
    });
  });

  /** @requirement claude-connector/REQ-9.6 */
  test('11MB を超える本文は backend へ渡さず JSON の 413 を返し、アップロード先は使える状態のまま残る', async () => {
    const slot = await prepareSlot();

    const response = await send('PUT', slot.path, {
      headers: uploadHeaders(slot),
      body: pdfBodyOfSize(PROXY_BODY_LIMIT_BYTES + 1),
    });

    expect(response.status).toBe(413);
    expect(header(response, 'content-type')).toContain('application/json');
    expect(JSON.parse(response.body)).toMatchObject({
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      detail: '要求の本文が上限（11MB）を超えています',
    });
    expectServerWithoutVersion(response.headers, '11MB を超える本文');
    // backend へ渡っていない（受け取りに進めば受け取り中・失敗になる）
    expect(await slotState(slot.slotId)).toEqual({
      status: 'ISSUED',
      sizeBytes: null,
      sha256: null,
    });
  });

  /** @requirement claude-connector/REQ-9.6 */
  test('10MB を超え 11MB までの本文は backend へ届き、backend が本文を読む前に 413 で拒んだ応答がそのまま返る', async () => {
    const slot = await prepareSlot();

    const response = await send('PUT', slot.path, {
      headers: uploadHeaders(slot),
      body: pdfBodyOfSize(UPLOAD_MAX_BYTES + 1),
    });

    expect(response.status).toBe(413);
    expect(header(response, 'content-type')).toContain('application/json');
    // backend の受け口の拒否の形（nginx の JSON の 413 ではない）
    expect(JSON.parse(response.body)).toMatchObject({ error: 'payload_too_large' });
    expect(await slotState(slot.slotId)).toEqual({
      status: 'ISSUED',
      sizeBytes: null,
      sha256: null,
    });
  });

  /**
   * @requirement claude-connector/REQ-9.4
   * @requirement claude-connector/REQ-9.6
   */
  test('10MB の本文でもトークンなし（401）・違うトークン（404）の拒否は、502 ではなく backend の応答のまま返る', async () => {
    const slot = await prepareSlot();
    const body = pdfBodyOfSize(UPLOAD_MAX_BYTES);

    const missing = await send('PUT', slot.path, {
      headers: { 'Content-Type': CONTENT_TYPE },
      body,
    });
    expect(missing.status, missing.body).toBe(401);
    expect(header(missing, 'content-type')).toContain('application/json');
    expect(header(missing, 'www-authenticate')).toBe('Bearer');
    expect(JSON.parse(missing.body)).toMatchObject({ error: 'unauthorized' });

    const wrongToken = randomBytes(32).toString('base64url');
    const wrong = await send('PUT', slot.path, {
      headers: { Authorization: `Bearer ${wrongToken}`, 'Content-Type': CONTENT_TYPE },
      body,
    });
    expect(wrong.status, wrong.body).toBe(404);
    expect(header(wrong, 'content-type')).toContain('application/json');
    expect(JSON.parse(wrong.body)).toMatchObject({ error: 'not_found' });
    expect(wrong.body).not.toContain(wrongToken);

    // 拒否の後もアップロード先は使える状態のまま残る
    expect(await slotState(slot.slotId)).toEqual({
      status: 'ISSUED',
      sizeBytes: null,
      sha256: null,
    });
  });

  /**
   * @requirement claude-connector/REQ-9.4
   * @requirement claude-connector/REQ-9.6
   */
  test('正規化で受け口に入るパスを、元の形のまま backend へ渡さない', async () => {
    const slot = await prepareSlot();
    const body = pdfBodyOfSize(1024);
    const encodedFirst = `%${slot.slotId.charCodeAt(0).toString(16)}${slot.slotId.slice(1)}`;

    for (const path of [
      `/docs/..${slot.path}`,
      `/api/..${slot.path}`,
      `/${slot.path}`,
      `${UPLOAD_PATH_PREFIX}/${encodedFirst}`,
      `/connector%2duploads/${slot.slotId}`,
      `${UPLOAD_PATH_PREFIX}/x/../${slot.slotId}`,
      `${UPLOAD_PATH_PREFIX}/./${slot.slotId}`,
    ]) {
      const response = await send('PUT', path, { headers: uploadHeaders(slot), body });
      expect(response.status, `PUT ${path}`).toBe(400);
    }
    // どの要求も backend へ渡っていない
    expect(await slotState(slot.slotId)).toEqual({
      status: 'ISSUED',
      sizeBytes: null,
      sha256: null,
    });

    // クエリの値は検査の対象にしない（`..` を含むクエリでも受け口へ届く）
    const query = await send('PUT', `${slot.path}?x=a/../b`, {
      headers: uploadHeaders(slot),
      body,
    });
    expect(query.status, query.body).toBe(200);
    expect(JSON.parse(query.body)).toMatchObject({ slotId: slot.slotId, size: body.length });
  });

  /**
   * @requirement claude-connector/REQ-9.4
   * @requirement claude-connector/REQ-9.6
   */
  test('受け口の形でない /connector-uploads/ のパスは中継せず、SPA の配信が変わらない', async () => {
    const slot = await prepareSlot();
    const index = await send('GET', '/');
    expect(index.status).toBe(200);
    expect(header(index, 'content-type')).toContain('text/html');

    for (const path of [
      UPLOAD_PATH_PREFIX,
      `${UPLOAD_PATH_PREFIX}/`,
      `${slot.path}/`,
      `${slot.path}/extra`,
      `${UPLOAD_PATH_PREFIX}/${slot.slotId.toUpperCase()}`,
      `${UPLOAD_PATH_PREFIX}/${slot.slotId.slice(1)}`,
      `${slot.path}0`,
    ]) {
      const response = await send('GET', path);
      expect(response.status, path).toBe(200);
      expect(header(response, 'content-type'), path).toContain('text/html');
      expect(response.body, `${path} が SPA の index.html である`).toBe(index.body);
      expectSecurityHeaders(response.headers, path);
    }
  });
});
