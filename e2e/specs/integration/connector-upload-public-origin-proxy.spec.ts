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
import { createHash, randomBytes } from 'node:crypto';
import { getPrismaClient } from '../../fixtures/database';
import {
  CONNECTOR_UPLOAD_PATH_PREFIX as UPLOAD_PATH_PREFIX,
  createUploadSlotFixture,
  removeStagedUploadFiles,
  sendToPublicOrigin as send,
  singleHeader as header,
  type UploadSlotFixture,
} from '../../helpers/connector-mcp';
import {
  expectSecurityHeaders,
  expectServerWithoutVersion,
} from '../../helpers/frontend-security-headers';
import { TEST_USERS } from '../../helpers/test-users';

/** 受け口の上限（backend の UPLOAD_SLOT_MAX_BYTES。受領見積書の画面と同じ 10MB） */
const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
/** nginx の受け口の本文の上限（`client_max_body_size 11m`） */
const PROXY_BODY_LIMIT_BYTES = 11 * 1024 * 1024;

const CONTENT_TYPE = 'application/pdf';

let projectId: string;
let userId: string;
const createdSlotIds: string[] = [];

/** 発行のサービスと同じ形のアップロード先を DB に用意する（トークンは SHA-256 だけを残す） */
async function prepareSlot(): Promise<UploadSlotFixture> {
  const slot = await createUploadSlotFixture({ userId, projectId, contentType: CONTENT_TYPE });
  createdSlotIds.push(slot.slotId);
  return slot;
}

async function slotState(slotId: string) {
  return getPrismaClient().connectorUploadSlot.findUniqueOrThrow({
    where: { id: slotId },
    select: { status: true, sizeBytes: true, sha256: true },
  });
}

function uploadHeaders(slot: UploadSlotFixture): Record<string, string> {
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
    removeStagedUploadFiles(createdSlotIds);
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
