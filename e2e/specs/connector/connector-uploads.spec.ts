/**
 * @fileoverview connector の 1 回限りのアップロード先（create_upload_slot と PUT /connector-uploads/:slotId）の E2E テスト
 *
 * claude-connector タスク9.6。design.md の Testing Strategy（E2E「アップロード先」）・UploadTools・UploadSlotService・
 * UploadRoutes・監査ログの画面の外部アプリの名称（タスク8）。外部アプリのトークンは同意の画面の流れ
 * （`connectViaConsent`）で得て、試験の環境の公開の origin（frontend の nginx）を通して /mcp へ JSON-RPC を送り、
 * 発行の結果の `uploadUrl` へ PUT する（e2e/helpers/connector-mcp.ts）。
 *
 * Requirements coverage (claude-connector):
 * - REQ-3.3: 1 回限りのアップロード先の発行は、発行した利用者・外部アプリ・対象（案件）・期限とともに記録され、
 *   トークンと URL は記録されない。記録は監査ログの画面に、種別の表示名・発行した利用者・外部アプリの名称・期限
 *   （metadata.expiresAt。2026-11-28 の利用者の判断）つきで並ぶ
 * - REQ-9.1: 書き込みの接続で案件と用途を指定すると、1 回だけ使えるアップロード先の URL と識別子が発行される
 * - REQ-9.2: アップロード先は、発行した利用者・案件・用途・大きさの上限（10MB）・期限（発行から 5 分）に縛られ、
 *   その縛りが発行の結果（期限・上限・送り方）と DB の行に示される
 * - REQ-9.4: 公開の origin の受け口に上げると、ArchiTrack が計算した SHA-256（16 進の小文字 64 文字）と大きさが返る
 * - REQ-9.5: 一度使ったアップロード先と、期限を過ぎたアップロード先（DB の試料）への PUT は受け取らずに拒まれる
 * - REQ-9.6: 受領見積書に添付できない種類の発行、発行と違う種類の PUT、上限を超える大きさの PUT は保存せずに拒まれる
 * - REQ-9.7: 受け口の URL への GET と HEAD は、上げたファイルを返さない（404 か 405）。公開の origin の
 *   `/storage/connector-uploads/<slotId>`（ローカルの保存先の配信の経路の形）も、上げた本文を返さない
 * - REQ-9.8: 閲覧範囲の外の案件、または見積依頼の編集の権限の無い利用者には発行されない（行も監査も作らない）
 * - REQ-9.10: 別の利用者が発行したアップロード先の識別子を指定した操作（受領見積書の登録）は、存在しないアップロード先と
 *   同じエラーを返す
 * - design.md Testing Strategy「受け口の早い拒否」: nginx を通した受け口で、本文を読まずに返す拒否
 *   （401・404・411・413・415）が 502 ではなく backend の応答のまま届き、拒否の後もアップロード先は使える
 *
 * タスク5.4（e2e/specs/integration/connector-upload-public-origin-proxy.spec.ts）との分担:
 * - 5.4 は nginx の中継の守り（11MB を超える本文の JSON の 413、経路の正規化の拒否、SPA の配信）を DB の試料で確かめる
 * - この spec は利用者から見える流れ（発行の操作で得たアップロード先への PUT と、その拒否・監査）を確かめる。
 *   早い拒否の 401・404・413 は 5.4 と同じ状態を見るが、ここでは 411・415 を加えた 5 種を発行の操作で得た
 *   アップロード先で続けて送り、拒否の後に同じアップロード先へ正しく上げられることまでを見る
 *
 * 観測の方針:
 * - ArchiTrack の応答は差し替えない。接続は同意の画面の流れでだけ作る（DB へ接続の行を書かない）
 * - 発行の操作で作れない状態（期限の後）だけを DB の試料（`createUploadSlotFixture`）で作る
 * - 受け口への要求は `node:http` で公開の origin へ送る（Playwright の要求は URL を正規化するため）。
 *   大きさの申告の無い本文（411）は `Transfer-Encoding: chunked` で送る
 * - 本文が backend へ届いたか・保存されたかは、アップロード先の行の状態（DB）と、backend のコンテナの中の
 *   仮置きのファイルの有無で確かめる。拒否の応答の本文は backend の受け口の JSON（`error` の欄）であることを確かめる
 * - 監査ログの画面（管理者のブラウザ）は種別「外部アプリのアップロード先の発行」で絞り、発行した利用者の行を引く
 * - 後片付けでは、上げた仮置きのファイル（本体と、ローカルの保存先が置きうる `<key>.meta.json`）を消し、
 *   コンテナの中に残っていないことを確かめる
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { API_BASE_URL } from '../../config';
import { getPrismaClient } from '../../fixtures/database';
import {
  createCustomUser,
  createTestUser,
  SESSION_USER_EMAIL_PREFIX,
  type CreatedUser,
} from '../../fixtures/auth.fixtures';
import { loginAsUser } from '../../helpers/auth-actions';
import {
  CONNECTOR_UPLOAD_PATH_PREFIX,
  RECEIVED_QUOTATION_UPLOAD_PURPOSE,
  UPLOAD_SLOT_TTL_MS,
  createUploadSlotFixture,
  mcpCallTool,
  putConnectorUpload,
  removeStagedUploadFiles,
  sendToPublicOrigin,
  singleHeader,
  toolResultJson,
  uploadPathOf,
  type ConnectorToolErrorBody,
  type McpCallToolResult,
  type RawResponse,
} from '../../helpers/connector-mcp';
import {
  OAUTH_APP_ORIGIN,
  OAUTH_TEST_CLIENT,
  cleanupOAuthArtifacts,
  connectViaConsent,
  startOAuthCallbackServer,
  type OAuthCallbackServer,
} from '../../helpers/oauth-consent-flow';
import { headerValues } from '../../helpers/frontend-security-headers';
import { TEST_USERS } from '../../helpers/test-users';
import { getTimeout } from '../../helpers/wait-helpers';

/** 受け口の上限（backend の UPLOAD_SLOT_MAX_BYTES。受領見積書の画面と同じ 10MB。要件9.2） */
const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

/** 発行の結果の期限の秒数（要件9.2 の 5 分） */
const UPLOAD_SLOT_TTL_SECONDS = UPLOAD_SLOT_TTL_MS / 1000;

const PDF_TYPE = 'application/pdf';

/** 存在しないデータと同じエラー（tool-errors.ts の NOT_FOUND と再試行しない旨） */
const NOT_FOUND_ERROR = {
  code: 'NOT_FOUND',
  message: '指定したデータは見つかりません。同じ入力でやり直しても結果は変わりません',
  retryable: false,
} as const;

/** 権限が無いときの操作のエラー（tool-errors.ts の FORBIDDEN と再試行しない旨） */
const FORBIDDEN_ERROR = {
  code: 'FORBIDDEN',
  message:
    'この操作の権限がありません。管理者に権限を確かめてください。同じ入力でやり直しても結果は変わりません',
  retryable: false,
} as const;

/** 監査ログの画面の、発行の監査の種別の表示名（タスク1.3） */
const UPLOAD_ISSUED_ACTION = 'CONNECTOR_UPLOAD_ISSUED';
const UPLOAD_ISSUED_LABEL = '外部アプリのアップロード先の発行';

/** 監査ログの画面の外部アプリの欄（タスク8。許可の一覧の表示名と識別子） */
const EXTERNAL_APP_DETAIL = `外部アプリ: ${OAUTH_TEST_CLIENT.displayName}（${OAUTH_TEST_CLIENT.clientId}）`;

/** 監査ログの一覧の API */
const AUDIT_LOGS_PATH = '/api/v1/audit-logs';

/** backend のコンテナの中の仮置きの場所（UploadSlotService の stagingKeyOf の `connector-uploads/<slotId>`） */
const STAGING_DIR_IN_BACKEND = '/app/storage/connector-uploads';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const ROLE_NAME_PREFIX = 'e2e-connector-uploads-';

const createdUserIds: string[] = [];
const createdRoleIds: string[] = [];
const createdProjectIds: string[] = [];
const consentUids: string[] = [];
const openedContexts: BrowserContext[] = [];

function recordUid(uid: string): void {
  consentUids.push(uid);
}

function uniqueSuffix(): string {
  return `${Date.now()}-${randomBytes(4).toString('hex')}`;
}

/** 権限を ID で引く（無ければ前提の誤りとして失敗する） */
async function permissionIdOf(resource: string, action: string): Promise<string> {
  const permission = await getPrismaClient().permission.findUnique({
    where: { resource_action: { resource, action } },
    select: { id: true },
  });
  if (!permission) {
    throw new Error(`権限 ${resource}:${action} が見つかりません（検証の前提の誤り）`);
  }
  return permission.id;
}

/**
 * 外部アプリの接続・案件の閲覧・見積依頼の閲覧の権限と、`withUpdate` なら見積依頼の編集の権限
 * （create_upload_slot と register_received_quotation の権限）を持つロールを作る（システムロールでない）
 */
async function createUploaderRole(withUpdate: boolean): Promise<{ id: string; name: string }> {
  const prisma = getPrismaClient();
  const role = await prisma.role.create({
    data: {
      name: `${ROLE_NAME_PREFIX}${uniqueSuffix()}`,
      description: 'E2E: connector のアップロード先の検証',
      priority: 0,
      isSystem: false,
    },
    select: { id: true, name: true },
  });
  createdRoleIds.push(role.id);
  const permissions: Array<readonly [string, string]> = [
    ['external_app', 'connect'],
    ['project', 'read'],
    ['estimate_request', 'read'],
  ];
  if (withUpdate) {
    permissions.push(['estimate_request', 'update']);
  }
  for (const [resource, action] of permissions) {
    await prisma.rolePermission.create({
      data: { roleId: role.id, permissionId: await permissionIdOf(resource, action) },
    });
  }
  return role;
}

/** 利用者（2FA 登録済み）を作る */
async function createUser(label: string, roles: readonly string[]): Promise<CreatedUser> {
  const user = await createCustomUser({
    email: `${SESSION_USER_EMAIL_PREFIX}connector-uploads-${label}-${uniqueSuffix()}@example.com`,
    password: TEST_USERS.REGULAR_USER.password,
    displayName: `connector の検証 ${label}`,
    roles: [...roles],
  });
  createdUserIds.push(user.id);
  return user;
}

/** 案件を作る（営業担当と作成者は `salesPersonId`。`constructionPersonId` も閲覧範囲に入る） */
async function createProject(
  name: string,
  salesPersonId: string,
  constructionPersonId?: string
): Promise<string> {
  const project = await getPrismaClient().project.create({
    data: {
      name,
      salesPersonId,
      createdById: salesPersonId,
      constructionPersonId: constructionPersonId ?? null,
    },
    select: { id: true },
  });
  createdProjectIds.push(project.id);
  return project.id;
}

/** 共有の管理者がいることを確かめる（無ければ作る） */
async function ensureAdminUser(): Promise<void> {
  const exists = await getPrismaClient().user.findUnique({
    where: { email: TEST_USERS.ADMIN_USER.email },
    select: { id: true },
  });
  if (!exists) {
    await createTestUser('ADMIN_USER');
  }
}

/** 監査ログの画面を見るブラウザの時間帯（画面は日時を `toLocaleString('ja-JP')` でブラウザの時間帯で出す） */
const SCREEN_TIME_ZONE = 'Asia/Tokyo';

/** 未ログインのブラウザのコンテキストを開く（後始末で閉じる。時間帯は SCREEN_TIME_ZONE） */
async function openPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ timezoneId: SCREEN_TIME_ZONE });
  openedContexts.push(context);
  return context.newPage();
}

/** 監査の行の metadata（JSON オブジェクト） */
function metadataOf(row: { metadata: unknown }): Record<string, unknown> {
  expect(row.metadata, '監査の行の metadata は object').toEqual(expect.any(Object));
  return row.metadata as Record<string, unknown>;
}

// ============================================================================
// 発行の操作と受け口
// ============================================================================

/** create_upload_slot の結果（upload-tools.ts の CreateUploadSlotResult） */
interface CreateUploadSlotBody {
  slotId: string;
  uploadUrl: string;
  uploadToken: string;
  method: string;
  expiresAt: string;
  expiresInSeconds: number;
  maxBytes: number;
  headers: Record<string, string>;
  howToUpload: string;
}

function uploadSlotArgs(
  projectId: string,
  overrides: Partial<{ fileName: string; contentType: string }> = {}
): Record<string, unknown> {
  return {
    projectId,
    purpose: RECEIVED_QUOTATION_UPLOAD_PURPOSE,
    fileName: overrides.fileName ?? 'vendor-quote.pdf',
    contentType: overrides.contentType ?? PDF_TYPE,
  };
}

/** create_upload_slot を呼び、成功した結果を返す */
async function issueUploadSlot(
  token: string,
  projectId: string,
  label: string
): Promise<CreateUploadSlotBody> {
  const result = await mcpCallTool(token, 'create_upload_slot', uploadSlotArgs(projectId));
  expect(
    { label, isError: result.isError === true, body: result.content[0]?.text?.slice(0, 300) },
    `${label} が通る`
  ).toEqual({ label, isError: false, body: expect.any(String) });
  return toolResultJson<CreateUploadSlotBody>(result);
}

/** 操作が決まったエラーで拒まれたことを主張する（text の塊 1 つだけを返す） */
function expectToolError(
  result: McpCallToolResult,
  expected: ConnectorToolErrorBody['error'],
  label: string
): void {
  expect(result.isError, `${label} はエラーを返す`).toBe(true);
  expect(toolResultJson<ConnectorToolErrorBody>(result).error, label).toEqual(expected);
  expect(
    result.content.map((block) => block.type),
    `${label} は text の塊 1 つだけを返す`
  ).toEqual(['text']);
}

/** PDF の見出しと試験の印で始まる、指定の大きさ（バイト）ちょうどの本文 */
function pdfBodyOfSize(bytes: number, marker: string): Buffer {
  const body = Buffer.alloc(bytes, 0x61);
  body.write(`%PDF-1.4\n%${marker}\n`, 0, 'latin1');
  return body;
}

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

async function slotRow(slotId: string) {
  return getPrismaClient().connectorUploadSlot.findUniqueOrThrow({
    where: { id: slotId },
    select: {
      userId: true,
      clientId: true,
      projectId: true,
      purpose: true,
      fileName: true,
      contentType: true,
      status: true,
      sizeBytes: true,
      sha256: true,
      issuedAt: true,
      expiresAt: true,
      tokenHash: true,
    },
  });
}

/** アップロード先の状態と、受け取った大きさ・指紋 */
async function slotState(slotId: string) {
  const row = await slotRow(slotId);
  return { status: row.status, sizeBytes: row.sizeBytes, sha256: row.sha256 };
}

const UNTOUCHED_SLOT_STATE = { status: 'ISSUED', sizeBytes: null, sha256: null } as const;

/**
 * 受け口が拒んだ応答であることを主張する（nginx の 502 や nginx の JSON ではなく、backend の受け口の JSON）
 *
 * @param error - 受け口の拒否の本文の `error`（upload.routes.ts の ERROR_BODIES）
 */
function expectUploadRejected(
  response: RawResponse,
  status: number,
  error: string,
  label: string
): void {
  expect(response.status, `${label}: ${response.body.slice(0, 300)}`).toBe(status);
  expect(singleHeader(response, 'content-type'), label).toContain('application/json');
  expect(singleHeader(response, 'cache-control'), label).toBe('no-store');
  const body = JSON.parse(response.body) as { error?: unknown; message?: unknown };
  expect({ error: body.error, message: typeof body.message }, label).toEqual({
    error,
    message: 'string',
  });
}

/**
 * 大きさを申告しない本文（`Transfer-Encoding: chunked`）を公開の origin の受け口へ PUT する。
 * 本文を読む前の拒否では本文の途中で応答が届きうるので、応答を受けた後の送信側の誤りは観測の妨げにしない
 */
function putChunkedToPublicOrigin(
  path: string,
  headers: Record<string, string>,
  body: Buffer
): Promise<RawResponse> {
  const origin = new URL(OAUTH_APP_ORIGIN);
  return new Promise((resolve, reject) => {
    let responded = false;
    const request = http.request(
      {
        hostname: origin.hostname,
        port: origin.port,
        method: 'PUT',
        path,
        headers: { ...headers, 'Transfer-Encoding': 'chunked' },
      },
      (response) => {
        responded = true;
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => {
          const entries: RawResponse['headers'] = [];
          for (let i = 0; i < response.rawHeaders.length; i += 2) {
            entries.push({ name: response.rawHeaders[i]!, value: response.rawHeaders[i + 1]! });
          }
          resolve({
            status: response.statusCode ?? 0,
            headers: entries,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    request.on('error', (error) => {
      if (!responded) reject(error);
    });
    const chunkSize = 64 * 1024;
    for (let offset = 0; offset < body.length; offset += chunkSize) {
      request.write(body.subarray(offset, offset + chunkSize));
    }
    request.end();
  });
}

// ============================================================================
// backend のコンテナの中の仮置きのファイル
// ============================================================================

/** API_BASE_URL のポートを公開する backend のコンテナの名前（1 つに定まらなければ失敗する） */
function backendContainer(): string {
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
  return containers[0]!;
}

/** アップロード先の仮置きのパス（本体と、ローカルの保存先が置きうる `.meta.json`） */
function stagingPathsOf(slotIds: readonly string[]): string[] {
  return slotIds.flatMap((slotId) => {
    if (!UUID_PATTERN.test(slotId)) {
      throw new Error(`アップロード先の識別子の形が違います: ${slotId}`);
    }
    return [`${STAGING_DIR_IN_BACKEND}/${slotId}`, `${STAGING_DIR_IN_BACKEND}/${slotId}.meta.json`];
  });
}

/** backend のコンテナの中に残っているパスを返す（引数は位置の引数で渡し、シェルの文字列に埋め込まない） */
function existingPathsInBackend(paths: readonly string[]): string[] {
  if (paths.length === 0) return [];
  return execFileSync(
    'docker',
    [
      'exec',
      backendContainer(),
      'sh',
      '-c',
      'for p in "$@"; do if [ -e "$p" ]; then echo "$p"; fi; done',
      'sh',
      ...paths,
    ],
    { encoding: 'utf8' }
  )
    .split('\n')
    .filter((line) => line !== '');
}

/** 仮置きのファイルが backend のコンテナの中にあるか（本体だけ） */
function stagedFileExists(slotId: string): boolean {
  return existingPathsInBackend([`${STAGING_DIR_IN_BACKEND}/${slotId}`]).length > 0;
}

/**
 * この spec の利用者のアップロード先の仮置きのファイル（本体と `.meta.json`）と行を消し、
 * コンテナの中に何も残っていないことを確かめる（保存先は tmpfs なので、行だけを消すと溜まり続ける）
 */
async function removeUploadSlotsOf(userIds: readonly string[]): Promise<void> {
  if (userIds.length === 0) return;
  const prisma = getPrismaClient();
  const slotIds = (
    await prisma.connectorUploadSlot.findMany({
      where: { userId: { in: [...userIds] } },
      select: { id: true },
    })
  ).map((slot) => slot.id);
  const paths = stagingPathsOf(slotIds);
  // 本体は 9.2 の手助けで消す。手助けは `.meta.json` を消さないので、ここで消す（パスが無くても通る形で渡す）
  removeStagedUploadFiles(slotIds);
  execFileSync('docker', [
    'exec',
    backendContainer(),
    'sh',
    '-c',
    'rm -f -- "$@"',
    'sh',
    ...paths.filter((path) => path.endsWith('.meta.json')),
  ]);
  expect(
    existingPathsInBackend(paths),
    '後片付け: 仮置きのファイル（本体と .meta.json）が残らない'
  ).toEqual([]);
  await prisma.connectorUploadSlot.deleteMany({ where: { id: { in: slotIds } } });
}

// ============================================================================
// 試験
// ============================================================================

test.describe('connector のアップロード先（claude-connector 9.6）', () => {
  let callbackServer: OAuthCallbackServer;

  test.beforeEach(async () => {
    callbackServer = await startOAuthCallbackServer();
  });

  test.afterEach(async () => {
    try {
      await Promise.all(openedContexts.map((context) => context.close()));
      await callbackServer.close();
      // 仮置きのファイルはアップロード先の行から引くので、利用者の片付けより先に消す
      await removeUploadSlotsOf(createdUserIds);
    } finally {
      // 仮置きの片付けが失敗しても、DB の片付けは必ず行う（失敗はそのまま試験の失敗として残る）
      openedContexts.length = 0;
      const prisma = getPrismaClient();
      await prisma.connectorUploadSlot.deleteMany({ where: { userId: { in: createdUserIds } } });
      await cleanupOAuthArtifacts(createdUserIds, consentUids);
      await prisma.receivedQuotation.deleteMany({
        where: { projectId: { in: createdProjectIds } },
      });
      await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      await prisma.role.deleteMany({ where: { id: { in: createdRoleIds } } });
      createdUserIds.length = 0;
      createdRoleIds.length = 0;
      createdProjectIds.length = 0;
      consentUids.length = 0;
    }
  });

  /**
   * @requirement claude-connector/REQ-9.1
   * @requirement claude-connector/REQ-9.2
   * @requirement claude-connector/REQ-9.4
   * @requirement claude-connector/REQ-9.5
   * @requirement claude-connector/REQ-9.7
   * @requirement claude-connector/REQ-3.3
   */
  test('発行の結果に期限・上限・送り方が示され、公開の origin へ上げると SHA-256 と大きさが返り、2 度目は拒まれ、GET と HEAD で返らず、発行が監査ログの画面に並ぶ', async ({
    page,
    browser,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const prisma = getPrismaClient();
    const user = await createUser('uploader', [(await createUploaderRole(true)).name]);
    const mark = randomBytes(5).toString('hex');
    const projectId = await createProject(`${mark}-upload-project`, user.id);
    const startedAt = new Date();

    const token = (await connectViaConsent(page, user, { grantWrite: true, recordUid }))
      .access_token;

    // 9.1・9.2: 発行の結果に、識別子・公開の origin の URL・トークン・期限（5 分）・上限（10MB）・送り方が示される
    const slot = await issueUploadSlot(token, projectId, 'create_upload_slot');
    expect(slot.slotId).toMatch(UUID_PATTERN);
    expect(slot.uploadUrl).toBe(
      `${OAUTH_APP_ORIGIN}${CONNECTOR_UPLOAD_PATH_PREFIX}/${slot.slotId}`
    );
    expect(slot.uploadToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(slot.uploadUrl, 'URL にトークンを入れない').not.toContain(slot.uploadToken);
    expect({
      method: slot.method,
      expiresInSeconds: slot.expiresInSeconds,
      maxBytes: slot.maxBytes,
      headers: slot.headers,
    }).toEqual({
      method: 'PUT',
      expiresInSeconds: UPLOAD_SLOT_TTL_SECONDS,
      maxBytes: UPLOAD_MAX_BYTES,
      headers: {
        Authorization: 'Bearer <uploadToken>',
        'Content-Type': PDF_TYPE,
        'Content-Length': '<ファイルのバイト数>',
      },
    });
    expect(slot.howToUpload).toContain(`発行から ${UPLOAD_SLOT_TTL_SECONDS} 秒の間に 1 回だけ`);
    expect(slot.howToUpload).toContain(`${UPLOAD_MAX_BYTES} バイトまで`);
    // 用途：上げた原本を使う先（受領見積書の登録の uploadSlotId）を示す
    expect(slot.howToUpload).toContain('register_received_quotation の uploadSlotId に slotId');
    expect(slot.howToUpload, '送り方の説明にトークンを入れない').not.toContain(slot.uploadToken);

    // 9.2: 行は発行した利用者・外部アプリ・案件・用途・種類に縛られ、期限は発行から 5 分。トークンは SHA-256 だけを残す
    const row = await slotRow(slot.slotId);
    expect({
      userId: row.userId,
      clientId: row.clientId,
      projectId: row.projectId,
      purpose: row.purpose,
      fileName: row.fileName,
      contentType: row.contentType,
      status: row.status,
      tokenHash: row.tokenHash,
    }).toEqual({
      userId: user.id,
      clientId: OAUTH_TEST_CLIENT.clientId,
      projectId,
      purpose: RECEIVED_QUOTATION_UPLOAD_PURPOSE,
      fileName: 'vendor-quote.pdf',
      contentType: PDF_TYPE,
      status: 'ISSUED',
      tokenHash: sha256Hex(Buffer.from(slot.uploadToken)),
    });
    expect(row.expiresAt.getTime() - row.issuedAt.getTime()).toBe(UPLOAD_SLOT_TTL_MS);
    expect(new Date(slot.expiresAt).getTime()).toBe(row.expiresAt.getTime());

    // 9.4: 公開の origin の受け口へ上げると、ArchiTrack が計算した SHA-256 と大きさが返る
    const body = pdfBodyOfSize(256 * 1024, `e2e-connector-uploads-${mark}`);
    const uploaded = await putConnectorUpload(slot.uploadUrl, {
      token: slot.uploadToken,
      contentType: PDF_TYPE,
      body,
    });
    expect(uploaded.status, uploaded.body).toBe(200);
    expect(singleHeader(uploaded, 'content-type')).toContain('application/json');
    expect(singleHeader(uploaded, 'cache-control')).toBe('no-store');
    const expectedSha256 = sha256Hex(body);
    expect(expectedSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(uploaded.body)).toEqual({
      slotId: slot.slotId,
      sha256: expectedSha256,
      size: body.length,
    });
    expect(await slotState(slot.slotId)).toEqual({
      status: 'UPLOADED',
      sizeBytes: body.length,
      sha256: expectedSha256,
    });
    expect(stagedFileExists(slot.slotId), '受け取ったファイルが仮置きにある').toBe(true);

    // 9.5: 一度使ったアップロード先への 2 度目の PUT は受け取らずに拒まれる（最初のファイルは変わらない）
    const second = await putConnectorUpload(slot.uploadUrl, {
      token: slot.uploadToken,
      contentType: PDF_TYPE,
      body: pdfBodyOfSize(1024, `e2e-connector-uploads-second-${mark}`),
    });
    expectUploadRejected(second, 409, 'upload_slot_unavailable', '2 度目の PUT');
    expect(await slotState(slot.slotId)).toEqual({
      status: 'UPLOADED',
      sizeBytes: body.length,
      sha256: expectedSha256,
    });

    // 9.7: 受け口の URL への GET と HEAD は、トークンの有無によらず上げたファイルを返さない
    const path = uploadPathOf(slot.uploadUrl);
    for (const method of ['GET', 'HEAD'] as const) {
      for (const withToken of [false, true]) {
        const label = `${method} ${CONNECTOR_UPLOAD_PATH_PREFIX}/:slotId（トークン${withToken ? 'あり' : 'なし'}）`;
        const response = await sendToPublicOrigin(method, path, {
          headers: withToken ? { Authorization: `Bearer ${slot.uploadToken}` } : {},
        });
        expect([404, 405], `${label}: ${response.status}`).toContain(response.status);
        expect(response.body, `${label} は上げたファイルを返さない`).not.toContain(mark);
        expect(response.body, `${label} は PDF を返さない`).not.toContain('%PDF');
      }
    }
    // 9.7: 公開の origin で、仮置きの保存先のキーの形の経路（/storage/connector-uploads/<slotId>）からも返らない
    for (const storagePath of [
      `/storage/connector-uploads/${slot.slotId}`,
      `/storage/connector-uploads/${slot.slotId}.meta.json`,
    ]) {
      const response = await sendToPublicOrigin('GET', storagePath, {
        headers: { Authorization: `Bearer ${slot.uploadToken}` },
      });
      expect(response.body, `GET ${storagePath} は上げたファイルを返さない`).not.toContain(mark);
      expect(response.body, `GET ${storagePath} は PDF を返さない`).not.toContain('%PDF');
      expect(
        headerValues(response.headers, 'content-type').join(','),
        `GET ${storagePath} は PDF の種類で返さない`
      ).not.toContain(PDF_TYPE);
    }

    // 3.3: 発行は 1 件だけ記録され、利用者・外部アプリ・案件・用途・期限・識別子を持ち、トークンと URL を持たない
    const issued = await prisma.auditLog.findMany({
      where: { action: UPLOAD_ISSUED_ACTION, actorId: user.id, createdAt: { gte: startedAt } },
      select: { targetType: true, targetId: true, metadata: true },
    });
    expect(issued, '発行の記録は 1 件').toHaveLength(1);
    expect({ targetType: issued[0]!.targetType, targetId: issued[0]!.targetId }).toEqual({
      targetType: 'Project',
      targetId: projectId,
    });
    expect(metadataOf(issued[0]!)).toMatchObject({
      externalClientId: OAUTH_TEST_CLIENT.clientId,
      projectId,
      purpose: RECEIVED_QUOTATION_UPLOAD_PURPOSE,
      expiresAt: slot.expiresAt,
      slotId: slot.slotId,
    });
    const recordedText = JSON.stringify(issued[0]!.metadata);
    expect(recordedText, '記録にトークンを残さない').not.toContain(slot.uploadToken);
    expect(recordedText, '記録に URL を残さない').not.toContain(slot.uploadUrl);
    expect(recordedText, '記録に受け口の経路を残さない').not.toContain(path);

    // 3.3: 監査ログの画面（管理者）で、種別で絞ると発行の記録が発行した利用者と外部アプリの名称つきで並ぶ
    await ensureAdminUser();
    const adminPage = await openPage(browser);
    await loginAsUser(adminPage, 'ADMIN_USER');
    const loaded = adminPage.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === AUDIT_LOGS_PATH &&
        response.request().method() === 'GET',
      { timeout: getTimeout(30000) }
    );
    await adminPage.goto('/admin/audit-logs');
    expect((await loaded).status()).toBe(200);
    await expect(adminPage.getByRole('heading', { level: 1, name: '監査ログ' })).toBeVisible();
    const filtered = adminPage.waitForResponse(
      (response) => {
        const url = new URL(response.url());
        return (
          url.pathname === AUDIT_LOGS_PATH &&
          url.searchParams.get('action') === UPLOAD_ISSUED_ACTION &&
          response.request().method() === 'GET'
        );
      },
      { timeout: getTimeout(30000) }
    );
    await adminPage.locator('#action-filter').selectOption(UPLOAD_ISSUED_ACTION);
    expect((await filtered).status()).toBe(200);
    const issuedRow = adminPage
      .getByRole('table')
      .locator('tbody tr')
      .filter({ has: adminPage.getByRole('cell', { name: user.email, exact: true }) });
    await expect(issuedRow, 'アップロード先の発行の行').toHaveCount(1);
    const cells = issuedRow.getByRole('cell');
    await expect(cells.nth(1)).toHaveText(UPLOAD_ISSUED_LABEL);
    await expect(cells.nth(2)).toHaveText(user.email);
    await expect(cells.nth(3)).toHaveText(projectId);
    await expect(cells.nth(4).getByText(EXTERNAL_APP_DETAIL, { exact: true })).toBeVisible();
    await expect(cells.nth(4).getByText(/^外部アプリ: /)).toHaveCount(1);
    // 3.3: 期限は記録の metadata.expiresAt（DB の行の expiresAt と同じ）を、画面の日時の欄と同じ形
    // （toLocaleString('ja-JP')。ブラウザの時間帯 SCREEN_TIME_ZONE）で出す（2026-11-28 の利用者の判断）
    const expectedExpiry = row.expiresAt.toLocaleString('ja-JP', { timeZone: SCREEN_TIME_ZONE });
    await expect(cells.nth(4).getByText(`期限: ${expectedExpiry}`, { exact: true })).toBeVisible();
    await expect(cells.nth(4).getByText(/^期限: /)).toHaveCount(1);
    await expect(issuedRow, '画面の行にもトークンを出さない').not.toContainText(slot.uploadToken);
  });

  /**
   * @requirement claude-connector/REQ-9.4
   * @requirement claude-connector/REQ-9.5
   * @requirement claude-connector/REQ-9.6
   */
  test('nginx を通した受け口で、本文を読まずに返す拒否（401・404・411・413・415）が 502 ではなくそのまま届き、期限の後と違う種類と大きすぎる本文は保存されない', async ({
    page,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const prisma = getPrismaClient();
    const user = await createUser('rejections', [(await createUploaderRole(true)).name]);
    const mark = randomBytes(5).toString('hex');
    const projectId = await createProject(`${mark}-upload-rejections`, user.id);

    const token = (await connectViaConsent(page, user, { grantWrite: true, recordUid }))
      .access_token;

    // 9.6: 受領見積書に添付できない種類では発行されない（行を作らない）
    const unsupported = await mcpCallTool(
      token,
      'create_upload_slot',
      uploadSlotArgs(projectId, { fileName: 'notes.txt', contentType: 'text/plain' })
    );
    expect(unsupported.isError, '添付できない種類の発行はエラーを返す').toBe(true);
    expect(unsupported.content).toHaveLength(1);
    expect(unsupported.content[0]!.text).toMatch(
      /^Input validation error: Invalid arguments for tool create_upload_slot: contentType: 受領見積書に添付できる種類（application\/pdf, /
    );
    expect(await prisma.connectorUploadSlot.count({ where: { userId: user.id } })).toBe(0);

    const slot = await issueUploadSlot(token, projectId, 'create_upload_slot（拒否の確かめ）');
    const authorized = { Authorization: `Bearer ${slot.uploadToken}` };
    // nginx の既定の本文の上限（1MB）と中継の窓を超え、backend の上限（10MB）に入る本文
    const largeBody = pdfBodyOfSize(4 * 1024 * 1024, `e2e-connector-uploads-early-${mark}`);

    // 本文を読む前の拒否は、nginx の 502 ではなく backend の応答のまま届き、行を変えない
    const earlyRejections: ReadonlyArray<{
      label: string;
      status: number;
      error: string;
      wwwAuthenticate: readonly string[];
      send: () => Promise<RawResponse>;
    }> = [
      {
        label: 'トークンなし（401）',
        status: 401,
        error: 'unauthorized',
        wwwAuthenticate: ['Bearer'],
        send: () => putConnectorUpload(slot.uploadUrl, { contentType: PDF_TYPE, body: largeBody }),
      },
      {
        label: '違うトークン（404）',
        status: 404,
        error: 'not_found',
        wwwAuthenticate: [],
        send: () =>
          putConnectorUpload(slot.uploadUrl, {
            token: randomBytes(32).toString('base64url'),
            contentType: PDF_TYPE,
            body: largeBody,
          }),
      },
      {
        label: '知らない識別子（404）',
        status: 404,
        error: 'not_found',
        wwwAuthenticate: [],
        send: () =>
          putConnectorUpload(`${CONNECTOR_UPLOAD_PATH_PREFIX}/${randomUUID()}`, {
            token: slot.uploadToken,
            contentType: PDF_TYPE,
            body: largeBody,
          }),
      },
      {
        label: '大きさの申告なし（411）',
        status: 411,
        error: 'length_required',
        wwwAuthenticate: [],
        send: () =>
          putChunkedToPublicOrigin(
            uploadPathOf(slot.uploadUrl),
            { ...authorized, 'Content-Type': PDF_TYPE },
            largeBody
          ),
      },
      {
        label: '上限を超える大きさ（413）',
        status: 413,
        error: 'payload_too_large',
        wwwAuthenticate: [],
        send: () =>
          putConnectorUpload(slot.uploadUrl, {
            token: slot.uploadToken,
            contentType: PDF_TYPE,
            body: pdfBodyOfSize(UPLOAD_MAX_BYTES + 1, `e2e-connector-uploads-large-${mark}`),
          }),
      },
      {
        label: '発行と違う種類（415）',
        status: 415,
        error: 'unsupported_media_type',
        wwwAuthenticate: [],
        send: () =>
          putConnectorUpload(slot.uploadUrl, {
            token: slot.uploadToken,
            contentType: 'image/png',
            body: largeBody,
          }),
      },
    ];
    for (const rejection of earlyRejections) {
      const response = await rejection.send();
      expectUploadRejected(response, rejection.status, rejection.error, rejection.label);
      // 401 だけが Bearer の挑戦を付ける
      expect(
        headerValues(response.headers, 'www-authenticate'),
        `${rejection.label} の WWW-Authenticate`
      ).toEqual(rejection.wwwAuthenticate);
      expect(response.body, `${rejection.label} の応答にトークンを入れない`).not.toContain(
        slot.uploadToken
      );
      expect(await slotState(slot.slotId), `${rejection.label} の後の行`).toEqual(
        UNTOUCHED_SLOT_STATE
      );
      expect(stagedFileExists(slot.slotId), `${rejection.label} の本文を保存しない`).toBe(false);
    }

    // 拒否の後も、同じアップロード先へ正しく上げられる
    const uploaded = await putConnectorUpload(slot.uploadUrl, {
      token: slot.uploadToken,
      contentType: PDF_TYPE,
      body: largeBody,
    });
    expect(uploaded.status, uploaded.body).toBe(200);
    expect(JSON.parse(uploaded.body)).toEqual({
      slotId: slot.slotId,
      sha256: sha256Hex(largeBody),
      size: largeBody.length,
    });

    // 9.5: 期限を過ぎたアップロード先（DB の試料。発行から 10 分・期限から 5 分の後）への PUT は受け取らずに拒まれる
    const now = Date.now();
    const expired = await createUploadSlotFixture({
      userId: user.id,
      projectId,
      issuedAt: new Date(now - 2 * UPLOAD_SLOT_TTL_MS),
      expiresAt: new Date(now - UPLOAD_SLOT_TTL_MS),
    });
    const expiredResponse = await putConnectorUpload(expired.path, {
      token: expired.token,
      contentType: PDF_TYPE,
      body: pdfBodyOfSize(1024, `e2e-connector-uploads-expired-${mark}`),
    });
    expectUploadRejected(expiredResponse, 409, 'upload_slot_unavailable', '期限の後の PUT');
    expect(await slotState(expired.slotId)).toEqual(UNTOUCHED_SLOT_STATE);
    expect(stagedFileExists(expired.slotId), '期限の後の本文を保存しない').toBe(false);
  });

  /**
   * @requirement claude-connector/REQ-9.8
   * @requirement claude-connector/REQ-9.10
   */
  test('範囲外の案件と見積依頼の編集の権限が無い利用者には発行されず、別の利用者の識別子は存在しないアップロード先と同じエラーになる', async ({
    page,
    browser,
  }) => {
    // 3 人の同意で次の TOTP の時間ステップを並べて待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const prisma = getPrismaClient();
    const uploaderRole = await createUploaderRole(true);
    const owner = await createUser('owner', [uploaderRole.name]);
    const colleague = await createUser('colleague', [uploaderRole.name]);
    const noPermission = await createUser('no-update', [(await createUploaderRole(false)).name]);
    const outsider = await createUser('outsider', TEST_USERS.REGULAR_USER.roles);
    const mark = randomBytes(5).toString('hex');
    // 持ち主と同僚の両方の閲覧範囲に入る案件（同僚は工事担当）
    const sharedProjectId = await createProject(`${mark}-shared`, owner.id, colleague.id);
    // 持ち主の閲覧範囲の外の案件
    const outsideProjectId = await createProject(`${mark}-outside`, outsider.id);
    // 権限の無い利用者の閲覧範囲に入る案件
    const noPermissionProjectId = await createProject(`${mark}-no-update`, noPermission.id);
    const startedAt = new Date();

    // 3 人の同意を別のブラウザのコンテキストで並べて行う（TOTP の次の時間ステップの待ちを重ねる）
    const [ownerToken, colleagueToken, noPermissionToken] = await Promise.all(
      [
        { user: owner, page: Promise.resolve(page) },
        { user: colleague, page: openPage(browser) },
        { user: noPermission, page: openPage(browser) },
      ].map(async (entry) => {
        const tokens = await connectViaConsent(await entry.page, entry.user, {
          grantWrite: true,
          recordUid,
        });
        return tokens.access_token;
      })
    );

    // 9.8: 閲覧範囲の外の案件には発行されず、存在しないと返る（行も発行の記録も作らない）
    expectToolError(
      await mcpCallTool(ownerToken!, 'create_upload_slot', uploadSlotArgs(outsideProjectId)),
      NOT_FOUND_ERROR,
      'create_upload_slot（範囲外の案件）'
    );
    // 9.8: 見積依頼の編集の権限が無い利用者には、閲覧範囲の中の案件でも発行されない
    expectToolError(
      await mcpCallTool(
        noPermissionToken!,
        'create_upload_slot',
        uploadSlotArgs(noPermissionProjectId)
      ),
      FORBIDDEN_ERROR,
      'create_upload_slot（見積依頼の編集の権限なし）'
    );
    expect(
      await prisma.connectorUploadSlot.count({
        where: { projectId: { in: [outsideProjectId, noPermissionProjectId] } },
      }),
      '拒まれた発行はアップロード先を作らない'
    ).toBe(0);
    expect(
      await prisma.auditLog.count({
        where: {
          action: UPLOAD_ISSUED_ACTION,
          actorId: { in: [owner.id, noPermission.id] },
          createdAt: { gte: startedAt },
        },
      }),
      '拒まれた発行は発行の記録を残さない'
    ).toBe(0);

    // 9.10: 持ち主が発行して上げたアップロード先の識別子を、同じ案件に入れる同僚が登録に指定しても、
    // 存在しないアップロード先と同じエラーになり、受領見積書はできない
    const slot = await issueUploadSlot(
      ownerToken!,
      sharedProjectId,
      'create_upload_slot（持ち主）'
    );
    const body = pdfBodyOfSize(2048, `e2e-connector-uploads-owner-${mark}`);
    const uploaded = await putConnectorUpload(slot.uploadUrl, {
      token: slot.uploadToken,
      contentType: PDF_TYPE,
      body,
    });
    expect(uploaded.status, uploaded.body).toBe(200);

    const registerArgs = (uploadSlotId: string): Record<string, unknown> => ({
      projectId: sharedProjectId,
      name: `${mark} 原本つきの見積`,
      submittedAt: '2026-11-01T00:00:00.000Z',
      vendorName: `${mark} 業者`,
      uploadSlotId,
    });
    const othersSlot = await mcpCallTool(
      colleagueToken!,
      'register_received_quotation',
      registerArgs(slot.slotId)
    );
    const unknownSlot = await mcpCallTool(
      colleagueToken!,
      'register_received_quotation',
      registerArgs(randomUUID())
    );
    expect(unknownSlot.isError, '知らない識別子の登録はエラーを返す').toBe(true);
    expect(toolResultJson<ConnectorToolErrorBody>(unknownSlot).error.code).toBe(
      'UPLOAD_SLOT_UNAVAILABLE'
    );
    expect(othersSlot, '別の利用者の識別子は、存在しない識別子と同じ結果').toEqual(unknownSlot);
    expect(
      await prisma.receivedQuotation.count({ where: { projectId: sharedProjectId } }),
      '受領見積書はできない'
    ).toBe(0);
    // 持ち主のアップロード先は上げ済みのまま残る（同僚の指定で使用中・使用済みにならない）
    expect(await slotState(slot.slotId)).toEqual({
      status: 'UPLOADED',
      sizeBytes: body.length,
      sha256: sha256Hex(body),
    });
    expect(stagedFileExists(slot.slotId), '持ち主の仮置きのファイルは残る').toBe(true);
  });
});
