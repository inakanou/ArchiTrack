/**
 * @fileoverview connector の接続と窓口（/mcp）の E2E テスト
 *
 * claude-connector タスク9.2。design.md の Testing Strategy（E2E「接続と窓口」）・ProtectedResourceMetadata・
 * McpServerFactory（操作の一覧の範囲と step-up）・ConnectorGuard（呼び出しごとの権限の判定）。
 * 外部アプリのトークンは user-authentication の同意の画面の流れ（#942。ログイン・次の TOTP の 2FA・同意）で得て、
 * 試験の環境の公開の origin（frontend の nginx）を通して /mcp へ JSON-RPC を送る。
 *
 * Requirements coverage (claude-connector):
 * - REQ-1.1: 外部アプリ用の窓口を一つの URL（公開の origin の /mcp）で公開する
 * - REQ-1.2: 窓口の URL の保護されたリソースの情報を、認証なしで返す（窓口の URL・認可サーバー・範囲）
 * - REQ-1.3: トークンなし・無効・期限切れ・失効（連携中のアプリの画面で取り消した）トークンは 401 と資源の情報の場所
 * - REQ-1.4: 画面用のトークンは 401
 * - REQ-1.5: 操作の一覧を、それぞれの操作が必要とする範囲とともに返す
 * - REQ-2.2: 読み取りだけの接続で書き込みの操作を呼ぶと、書き込みの範囲が要ることを示す（403 の step-up）
 * - REQ-2.3: 利用者がその操作に要る権限を持たなければ、権限が無いことを示すエラーを返す
 * - REQ-2.6: 同意の後に利用者の権限または閲覧範囲が変わると、次の操作から変わった後の権限と閲覧範囲で判定する
 * - REQ-2.7: 各操作に画面の同じ機能と同じ権限を求める（案件と現場調査は閲覧、受領見積書の一覧は見積依頼の閲覧、
 *   受領見積書の登録とアップロード先は見積依頼の編集、似た単価は見積の編集）
 * - REQ-10.13: 受領見積書の更新・削除・読取の確認の戻しの操作を持たない
 *
 * 観測の方針:
 * - ArchiTrack の応答は差し替えない。外部アプリの戻り先は試験の工程の中の loopback の受け口で受ける
 * - 接続は同意の画面の流れでだけ作る（DB へ接続の行を書かない）。読み取りだけの接続は同意の画面で書き込みを選ばない
 * - 権限は、この spec が作るロールに与え、管理者が画面の API（ロールの権限の取り外し）で外す。外す API が
 *   権限のキャッシュを消すので、DB とキャッシュを試験が直に触らない
 * - 権限を外す前に同じ操作が通ることを確かめ、権限のキャッシュが温まった状態から外した直後の次の操作が拒まれることを見る
 * - 閲覧範囲は、管理者が画面の API で変える（ロールへの全案件の閲覧 project:read_all の付け外しと、案件の営業担当の
 *   付け替え）。範囲の外の案件は、存在しない案件と同じ NOT_FOUND で返り、一覧から消えることで確かめる
 * - 期限切れのトークンは、同意で得たアクセストークンの保存データの行（OAuthStoreRecord）の期限を DB の試料で過去にして
 *   作る（期限の経過を E2E で待てないため。行の形は保存アダプターが書いたもののまま、期限の 2 か所だけを過去にする）
 */

import { randomBytes } from 'node:crypto';
import {
  test,
  expect,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { API_BASE_URL } from '../../config';
import { getPrismaClient } from '../../fixtures/database';
import {
  createCustomUser,
  SESSION_USER_EMAIL_PREFIX,
  type CreatedUser,
} from '../../fixtures/auth.fixtures';
import { loginViaApi } from '../../helpers/auth-api';
import {
  PROTECTED_RESOURCE_METADATA_PATH,
  PROTECTED_RESOURCE_METADATA_URL,
  RECEIVED_QUOTATION_UPLOAD_PURPOSE,
  callToolRequestBody,
  mcpCallTool,
  mcpCallToolRaw,
  mcpInitialize,
  mcpListTools,
  parseMcpResponse,
  postMcp,
  listToolsRequestBody,
  sendToPublicOrigin,
  singleHeader,
  toolResultJson,
  type ConnectorToolErrorBody,
  type McpCallToolResult,
  type RawResponse,
} from '../../helpers/connector-mcp';
import {
  OAUTH_APP_ORIGIN,
  OAUTH_RESOURCE_URL,
  OAUTH_TEST_CLIENT,
  cleanupOAuthArtifacts,
  connectViaConsent,
  newExternalAppRequestContext,
  refreshExternalAppToken,
  screenApiHeadersOf,
  startOAuthCallbackServer,
  type OAuthCallbackServer,
  type OAuthTokenResponse,
} from '../../helpers/oauth-consent-flow';
import { TEST_USERS } from '../../helpers/test-users';
import { getTimeout } from '../../helpers/wait-helpers';

/** 第 1 段の操作（読み取り 9 件・書き込み 2 件） */
const READ_TOOL_NAMES = [
  'list_projects',
  'get_project',
  'list_site_surveys',
  'get_site_survey',
  'get_survey_photos',
  'get_survey_photo_original_urls',
  'search_similar_prices',
  'list_received_quotations',
  'get_received_quotation',
] as const;
const WRITE_TOOL_NAMES = ['create_upload_slot', 'register_received_quotation'] as const;

/** 一覧の説明の末尾に示す範囲 */
const SCOPE_SUFFIX = { read: '（範囲：読み取り）', write: '（範囲：書き込み）' } as const;

/** 操作が使う権限（ConnectorGuard の CONNECTOR_TOOL_PERMISSIONS の値。要件2.7） */
const TOOL_PERMISSIONS = [
  ['project', 'read'],
  ['site_survey', 'read'],
  ['estimate_request', 'read'],
  ['estimate_request', 'update'],
  ['estimate', 'update'],
] as const;

/** 権限が無いときの操作のエラー（tool-errors.ts の FORBIDDEN と再試行しない旨） */
const FORBIDDEN_ERROR = {
  code: 'FORBIDDEN',
  message:
    'この操作の権限がありません。管理者に権限を確かめてください。同じ入力でやり直しても結果は変わりません',
  retryable: false,
} as const;

/** 存在しないデータと同じエラー（閲覧範囲の外。tool-errors.ts の NOT_FOUND と再試行しない旨） */
const NOT_FOUND_ERROR = {
  code: 'NOT_FOUND',
  message: '指定したデータは見つかりません。同じ入力でやり直しても結果は変わりません',
  retryable: false,
} as const;

const ROLE_NAME_PREFIX = 'e2e-connector-connection-';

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

/** 外部アプリの接続の権限と、11 の操作が使う権限を持つロールを作る（システムロールでない） */
async function createConnectorRole(): Promise<{ id: string; name: string }> {
  const prisma = getPrismaClient();
  const role = await prisma.role.create({
    data: {
      name: `${ROLE_NAME_PREFIX}${uniqueSuffix()}`,
      description: 'E2E: connector の接続と窓口の検証',
      priority: 0,
      isSystem: false,
    },
    select: { id: true, name: true },
  });
  createdRoleIds.push(role.id);
  for (const [resource, action] of [['external_app', 'connect'], ...TOOL_PERMISSIONS] as const) {
    await prisma.rolePermission.create({
      data: { roleId: role.id, permissionId: await permissionIdOf(resource, action) },
    });
  }
  return role;
}

/** ロールの利用者（2FA 登録済み）を作る */
async function createUserWithRole(label: string, roleName: string): Promise<CreatedUser> {
  const user = await createCustomUser({
    email: `${SESSION_USER_EMAIL_PREFIX}connector-${label}-${uniqueSuffix()}@example.com`,
    password: TEST_USERS.REGULAR_USER.password,
    displayName: `connector の検証 ${label}`,
    roles: [roleName],
  });
  createdUserIds.push(user.id);
  return user;
}

/**
 * 案件を作る（既定は利用者が営業担当で作成者の、閲覧範囲の中の案件）
 *
 * @param salesPersonId - 営業担当
 * @param createdById - 作成者（既定は営業担当）
 * @param name - 名称（既定は一意の名前）
 */
async function createProject(
  salesPersonId: string,
  createdById: string = salesPersonId,
  name = `connector-connection_${uniqueSuffix()}`
): Promise<string> {
  const project = await getPrismaClient().project.create({
    data: { name, salesPersonId, createdById },
    select: { id: true },
  });
  createdProjectIds.push(project.id);
  return project.id;
}

/** 利用者が営業担当の案件（閲覧範囲の中）を作る */
async function createOwnProject(user: CreatedUser): Promise<string> {
  return createProject(user.id);
}

/** 管理者（画面の API を Bearer で呼ぶ） */
interface AdminSession {
  readonly id: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** 管理者を作り、ログインの API で画面用のアクセストークンを得る */
async function createAdmin(request: APIRequestContext): Promise<AdminSession> {
  const admin = await createCustomUser({
    email: `${SESSION_USER_EMAIL_PREFIX}connector-admin-${uniqueSuffix()}@example.com`,
    password: TEST_USERS.ADMIN_USER.password,
    displayName: 'connector の検証 管理者',
    roles: TEST_USERS.ADMIN_USER.roles,
  });
  createdUserIds.push(admin.id);
  const { accessToken } = await loginViaApi(request, admin);
  expect(accessToken, '管理者のアクセストークン').toBeTruthy();
  return { id: admin.id, headers: { Authorization: `Bearer ${accessToken}` } };
}

/**
 * 管理者がロールの権限の管理の API で権限を与える・外す（どちらも権限のキャッシュを消す）
 */
async function changeRolePermission(
  request: APIRequestContext,
  admin: AdminSession,
  roleId: string,
  change: 'add' | 'remove',
  resource: string,
  action: string
): Promise<void> {
  const permissionId = await permissionIdOf(resource, action);
  const response =
    change === 'add'
      ? await request.post(`${API_BASE_URL}/api/v1/roles/${roleId}/permissions`, {
          headers: admin.headers,
          data: { permissionId },
        })
      : await request.delete(`${API_BASE_URL}/api/v1/roles/${roleId}/permissions/${permissionId}`, {
          headers: admin.headers,
        });
  expect(response.status(), `${resource}:${action} を${change === 'add' ? '与える' : '外す'}`).toBe(
    204
  );
}

/** 未ログインのブラウザのコンテキストを開く（後始末で閉じる） */
async function openPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  openedContexts.push(context);
  return context.newPage();
}

/** 窓口の認証の 401（資源の情報の場所つき）であることを主張し、WWW-Authenticate を返す */
function expectMcpUnauthorized(response: RawResponse, label: string): string {
  expect(response.status, label).toBe(401);
  const challenge = singleHeader(response, 'www-authenticate');
  expect(challenge, label).toMatch(/^Bearer /);
  expect(challenge, label).toContain(`resource_metadata="${PROTECTED_RESOURCE_METADATA_URL}"`);
  return challenge;
}

/** 操作が成功したこと（isError でない）を主張する */
function expectToolSucceeded(result: McpCallToolResult, name: string): void {
  expect(
    { name, isError: result.isError === true, body: result.content[0]?.text?.slice(0, 300) },
    `${name} が通る`
  ).toEqual({ name, isError: false, body: expect.any(String) });
}

/** 操作が「権限が無い」で拒まれたことを主張する */
function expectToolForbidden(result: McpCallToolResult, name: string): void {
  expect(result.isError, `${name} はエラーを返す`).toBe(true);
  expect(toolResultJson<ConnectorToolErrorBody>(result).error, `${name} は権限が無い`).toEqual(
    FORBIDDEN_ERROR
  );
}

/** 操作が「存在しない」で拒まれたことを主張する */
function expectToolNotFound(result: McpCallToolResult, name: string): void {
  expect(result.isError, `${name} はエラーを返す`).toBe(true);
  expect(toolResultJson<ConnectorToolErrorBody>(result).error, `${name} は存在しない`).toEqual(
    NOT_FOUND_ERROR
  );
}

/** list_projects の結果の案件の ID（総数と並びの件数が一致することも主張する） */
async function listedProjectIds(token: string, search: string): Promise<string[]> {
  const result = await mcpCallTool(token, 'list_projects', { search });
  expectToolSucceeded(result, 'list_projects');
  const body = toolResultJson<{ projects: Array<{ id: string }>; total: number }>(result);
  expect(body.total, 'list_projects の総数').toBe(body.projects.length);
  return body.projects.map((project) => project.id).sort();
}

/**
 * 利用者のアクセストークンの保存データの行の期限を過去にする（期限切れのトークンの試料）
 *
 * 保存アダプターが読む行の期限（expires_at）と、認可サーバーが読む本文の期限（exp）の両方を過去にする。
 * 行はちょうど 1 件であることを主張する（同意の直後で、更新をしていない）
 */
async function expireAccessTokenOf(userId: string): Promise<void> {
  const prisma = getPrismaClient();
  const rows = await prisma.oAuthStoreRecord.findMany({
    where: { kind: 'AccessToken', payload: { path: ['accountId'], equals: userId } },
    select: { id: true, payload: true },
  });
  expect(rows, 'アクセストークンの行は 1 件').toHaveLength(1);
  const row = rows[0]!;
  const payload = row.payload;
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('アクセストークンの行の本文が object でない（検証の前提の誤り）');
  }
  const past = new Date(Date.now() - 60_000);
  await prisma.oAuthStoreRecord.update({
    where: { id: row.id },
    data: { expiresAt: past, payload: { ...payload, exp: Math.floor(past.getTime() / 1000) } },
  });
}

/** 受領見積書の登録の入力（スキーマを通る最小の形） */
function registerArgs(projectId: string): Record<string, unknown> {
  return {
    projectId,
    name: 'E2E connector の受領見積書',
    submittedAt: '2026-11-20T00:00:00.000Z',
    vendorName: 'E2E 業者',
    lineItems: [{ name: 'E2E 明細', sortOrder: 0, quantity: 1, unitPrice: 1000 }],
  };
}

function uploadSlotArgs(projectId: string): Record<string, unknown> {
  return {
    projectId,
    purpose: RECEIVED_QUOTATION_UPLOAD_PURPOSE,
    fileName: 'quotation.pdf',
    contentType: 'application/pdf',
  };
}

test.describe('connector の接続と窓口（claude-connector 9.2）', () => {
  let callbackServer: OAuthCallbackServer;

  test.beforeEach(async () => {
    callbackServer = await startOAuthCallbackServer();
  });

  test.afterEach(async () => {
    await Promise.all(openedContexts.map((context) => context.close()));
    openedContexts.length = 0;
    await callbackServer.close();
    const prisma = getPrismaClient();
    await cleanupOAuthArtifacts(createdUserIds, consentUids);
    // 発行したアップロード先（受け口へは上げないので仮置きのファイルは無い）
    await prisma.connectorUploadSlot.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await prisma.role.deleteMany({ where: { id: { in: createdRoleIds } } });
    createdUserIds.length = 0;
    createdRoleIds.length = 0;
    createdProjectIds.length = 0;
    consentUids.length = 0;
  });

  /**
   * @requirement claude-connector/REQ-1.1
   * @requirement claude-connector/REQ-1.2
   */
  test('保護されたリソースの情報が認証なしで返り、公開の origin の窓口の URL・認可サーバー・範囲を示す', async () => {
    const response = await sendToPublicOrigin('GET', PROTECTED_RESOURCE_METADATA_PATH);

    expect(response.status).toBe(200);
    expect(singleHeader(response, 'content-type')).toContain('application/json');
    expect(singleHeader(response, 'cache-control')).toBe('max-age=300');
    expect(JSON.parse(response.body)).toEqual({
      // 窓口の URL は、同意で申し込む想定利用者（compose の OAUTH_RESOURCE_URL）と同じ公開の origin の /mcp
      resource: OAUTH_RESOURCE_URL,
      authorization_servers: [OAUTH_APP_ORIGIN],
      scopes_supported: ['read', 'write'],
      bearer_methods_supported: ['header'],
      resource_name: 'ArchiTrack',
    });
  });

  /** @requirement claude-connector/REQ-1.3 */
  test('トークンの無い要求と不正なトークンの要求は、操作を行わずに 401 と資源の情報の場所を返す', async () => {
    const missing = await postMcp(listToolsRequestBody());
    expect(expectMcpUnauthorized(missing, 'トークンなし')).toBe(
      `Bearer resource_metadata="${PROTECTED_RESOURCE_METADATA_URL}", scope="read write"`
    );

    const forged = `e2e-${randomBytes(32).toString('base64url')}`;
    for (const [label, authorization] of [
      ['不正なトークン', `Bearer ${forged}`],
      ['Bearer でない形', `Basic ${Buffer.from('user:pass').toString('base64')}`],
    ] as const) {
      const response = await postMcp(listToolsRequestBody(), { authorization });
      const challenge = expectMcpUnauthorized(response, label);
      expect(response.body, label).not.toContain(forged);
      expect(challenge, label).not.toContain(forged);
    }

    // 書き込みの操作の呼び出しも、トークンなしでは操作に届かない
    const call = await postMcp(callToolRequestBody('create_upload_slot', {}));
    expectMcpUnauthorized(call, 'トークンなしの tools/call');
  });

  /**
   * @requirement claude-connector/REQ-1.1
   * @requirement claude-connector/REQ-1.5
   * @requirement claude-connector/REQ-2.2
   * @requirement claude-connector/REQ-10.13
   */
  test('読み取りだけの接続で、操作の一覧に 11 の操作が範囲つきで並び、書き込みの操作は 403 の step-up になる', async ({
    page,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const role = await createConnectorRole();
    const user = await createUserWithRole('read', role.name);
    const projectId = await createOwnProject(user);
    const tokens = await connectViaConsent(page, user, { recordUid });
    expect(tokens.scope.split(' ').sort(), '読み取りだけを許可した接続').toEqual(['read']);
    const token = tokens.access_token;

    // 1.1: 公開の origin の一つの窓口で、外部アプリのトークンで接続が始まる
    const initialized = await mcpInitialize(token);
    expect(initialized).toMatchObject({
      serverInfo: { name: expect.any(String) },
      capabilities: { tools: expect.any(Object) },
    });

    // 1.5: 第 1 段の 11 の操作が、必要な範囲（説明の末尾と読み取りの印）とともに並ぶ
    const tools = await mcpListTools(token);
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES].sort()
    );
    for (const tool of tools) {
      const scope = (READ_TOOL_NAMES as readonly string[]).includes(tool.name) ? 'read' : 'write';
      expect(tool.description, `${tool.name} の説明`).toMatch(
        new RegExp(`${SCOPE_SUFFIX[scope]}$`)
      );
      expect(tool.annotations?.readOnlyHint, `${tool.name} の読み取りの印`).toBe(scope === 'read');
      expect(tool.inputSchema, `${tool.name} の入力のスキーマ`).toMatchObject({ type: 'object' });
    }

    // 10.13: 受領見積書の更新・削除・読取の確認の戻しの操作は一覧に無い
    expect(tools).toHaveLength(11);
    for (const tool of tools) {
      expect(tool.name, '更新・削除・戻しの操作ではない').not.toMatch(
        /update|delete|remove|edit|unconfirm|revert|reset/
      );
    }
    for (const name of [
      'update_received_quotation',
      'delete_received_quotation',
      'unconfirm_received_quotation_reading',
    ]) {
      // 登録されていない操作の呼び出しは、操作の前に JSON-RPC の引数の誤り（-32602）で返る
      const response = await mcpCallToolRaw(token, name, {});
      expect(response.status, name).toBe(200);
      expect(parseMcpResponse(response).error, `${name} は登録されていない`).toEqual({
        code: -32602,
        message: `Tool ${name} not found`,
      });
    }

    // 読み取りの操作は読み取りだけの接続で呼べる
    expectToolSucceeded(await mcpCallTool(token, 'get_project', { projectId }), 'get_project');

    // 2.2: 書き込みの操作は、操作を行わずに書き込みの範囲を求める 403 の step-up になる
    for (const [name, args] of [
      ['create_upload_slot', uploadSlotArgs(projectId)],
      ['register_received_quotation', registerArgs(projectId)],
    ] as const) {
      const response = await mcpCallToolRaw(token, name, args);
      expect(response.status, name).toBe(403);
      const challenge = singleHeader(response, 'www-authenticate');
      expect(challenge, name).toMatch(/^Bearer /);
      expect(challenge, name).toContain('error="insufficient_scope"');
      expect(challenge, name).toContain('scope="read write"');
      expect(challenge, name).toContain(`resource_metadata="${PROTECTED_RESOURCE_METADATA_URL}"`);
    }
    const prisma = getPrismaClient();
    expect(await prisma.connectorUploadSlot.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.receivedQuotation.count({ where: { projectId } })).toBe(0);
  });

  /**
   * @requirement claude-connector/REQ-1.3
   * @requirement claude-connector/REQ-1.4
   */
  test('画面用のトークンと期限切れのトークンは 401 になり、連携中のアプリの画面で取り消した接続のトークンも 401 になる', async ({
    page,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const role = await createConnectorRole();
    const user = await createUserWithRole('revoke', role.name);
    const tokens = await connectViaConsent(page, user, { recordUid });
    const token = tokens.access_token;
    // 取り消す前は外部アプリのトークンで操作の一覧が取れる
    expect((await mcpListTools(token)).length).toBeGreaterThan(0);

    // 1.4: ログイン中の画面が API に付ける画面用のアクセストークンは、窓口では 401
    const screen = await screenApiHeadersOf(page);
    const screenCall = await postMcp(listToolsRequestBody(), {
      authorization: screen.Authorization,
    });
    expect(expectMcpUnauthorized(screenCall, '画面用のトークン')).toContain(
      'error="invalid_token"'
    );

    // 1.3: 期限切れのアクセストークンは 401
    await expireAccessTokenOf(user.id);
    const expired = await postMcp(listToolsRequestBody(), { token });
    expect(expectMcpUnauthorized(expired, '期限切れのトークン')).toContain('error="invalid_token"');
    expectMcpUnauthorized(
      await mcpCallToolRaw(token, 'list_projects', {}),
      '期限切れのトークンの tools/call'
    );

    // 接続は残っており、リフレッシュトークンで新しいアクセストークンを得て使える
    const api = await newExternalAppRequestContext();
    let renewed: string;
    try {
      const refreshed = await refreshExternalAppToken(api, tokens.refresh_token!);
      expect(refreshed.status, 'リフレッシュトークンで更新できる').toBe(200);
      renewed = (refreshed.body as OAuthTokenResponse).access_token;
    } finally {
      await api.dispose();
    }
    expect((await mcpListTools(renewed)).length).toBeGreaterThan(0);

    // 1.3: 連携中のアプリの画面で接続を取り消すと、そのトークンは 401
    await page.goto('/connected-apps');
    const item = page
      .getByRole('list', { name: '連携中のアプリ' })
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: OAUTH_TEST_CLIENT.displayName }) });
    await expect(item).toHaveCount(1);
    await item
      .getByRole('button', { name: `「${OAUTH_TEST_CLIENT.displayName}」の接続を取り消す` })
      .click();
    const dialog = page.getByRole('dialog', { name: '接続の取り消し' });
    await expect(dialog).toBeVisible();
    const revoked = page.waitForResponse(
      (response) =>
        /^\/api\/v1\/external-app-connections\/[^/]+$/.test(new URL(response.url()).pathname) &&
        response.request().method() === 'DELETE',
      { timeout: getTimeout(15000) }
    );
    await dialog.getByRole('button', { name: '取り消す', exact: true }).click();
    expect((await revoked).status()).toBe(204);
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: `「${OAUTH_TEST_CLIENT.displayName}」の接続を取り消しました。` })
    ).toBeVisible();

    const afterRevoke = await postMcp(listToolsRequestBody(), { token: renewed });
    expect(expectMcpUnauthorized(afterRevoke, '取り消した接続のトークン')).toContain(
      'error="invalid_token"'
    );
    const callAfterRevoke = await mcpCallToolRaw(renewed, 'list_projects', {});
    expectMcpUnauthorized(callAfterRevoke, '取り消した接続のトークンの tools/call');
  });

  /**
   * @requirement claude-connector/REQ-2.3
   * @requirement claude-connector/REQ-2.6
   * @requirement claude-connector/REQ-2.7
   */
  test('4 種の権限のそれぞれを外すと、外した直後の次の操作からその権限を使う操作だけが「権限が無い」で拒まれる', async ({
    browser,
    request,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const role = await createConnectorRole();
    const user = await createUserWithRole('permission', role.name);
    const projectId = await createOwnProject(user);
    const tokens = await connectViaConsent(await openPage(browser), user, {
      grantWrite: true,
      recordUid,
    });
    expect(tokens.scope.split(' ').sort(), '読み取りと書き込みを許可した接続').toEqual([
      'read',
      'write',
    ]);
    const token = tokens.access_token;

    const admin = await createAdmin(request);

    /** 管理者がロールの権限の管理の API で権限を外す（権限のキャッシュも消える） */
    const removePermission = (resource: string, action: string) =>
      changeRolePermission(request, admin, role.id, 'remove', resource, action);

    const steps: ReadonlyArray<{
      permission: readonly [string, string];
      calls: ReadonlyArray<readonly [string, Record<string, unknown>]>;
      /** 外す前に通ることを確かめる呼び出し（書き込みは保存を伴うので、登録は外した後だけ呼ぶ） */
      before: ReadonlyArray<readonly [string, Record<string, unknown>]>;
    }> = [
      {
        // 似た単価は見積の編集
        permission: ['estimate', 'update'],
        before: [['search_similar_prices', { name: 'E2E 似た単価', unit: 'm2' }]],
        calls: [['search_similar_prices', { name: 'E2E 似た単価', unit: 'm2' }]],
      },
      {
        // 受領見積書の登録とアップロード先の発行は見積依頼の編集
        permission: ['estimate_request', 'update'],
        before: [['create_upload_slot', uploadSlotArgs(projectId)]],
        calls: [
          ['create_upload_slot', uploadSlotArgs(projectId)],
          ['register_received_quotation', registerArgs(projectId)],
        ],
      },
      {
        // 受領見積書の一覧と詳細は見積依頼の閲覧
        permission: ['estimate_request', 'read'],
        before: [['list_received_quotations', { projectId }]],
        calls: [['list_received_quotations', { projectId }]],
      },
      {
        // 現場調査は現場調査の閲覧
        permission: ['site_survey', 'read'],
        before: [['list_site_surveys', { projectId }]],
        calls: [['list_site_surveys', { projectId }]],
      },
      {
        // 案件は案件の閲覧
        permission: ['project', 'read'],
        before: [
          ['list_projects', {}],
          ['get_project', { projectId }],
        ],
        calls: [
          ['list_projects', {}],
          ['get_project', { projectId }],
        ],
      },
    ];
    expect(steps.map((step) => step.permission.join(':')).sort()).toEqual(
      TOOL_PERMISSIONS.map((permission) => permission.join(':')).sort()
    );

    const prisma = getPrismaClient();
    const removed: string[] = [];
    for (const step of steps) {
      const label = step.permission.join(':');
      // 外す前は通る（権限の判定の結果がキャッシュに載った状態にする）
      for (const [name, args] of step.before) {
        expectToolSucceeded(await mcpCallTool(token, name, args), `${name}（${label} を外す前）`);
      }

      await removePermission(...step.permission);
      removed.push(label);

      // 2.6: 外した直後の次の操作から、外した後の権限で判定する
      const slotsBefore = await prisma.connectorUploadSlot.count({ where: { userId: user.id } });
      for (const [name, args] of step.calls) {
        expectToolForbidden(await mcpCallTool(token, name, args), `${name}（${label} を外した後）`);
      }
      // 拒否は操作を行わない
      expect(await prisma.connectorUploadSlot.count({ where: { userId: user.id } })).toBe(
        slotsBefore
      );
    }
    expect(await prisma.receivedQuotation.count({ where: { projectId } })).toBe(0);
    expect(removed).toHaveLength(TOOL_PERMISSIONS.length);

    // 外したのは操作の権限だけで、接続は残る（外部アプリの接続の権限は外していない）
    expect(
      await prisma.externalAppConnection.count({
        where: { userId: user.id, clientId: OAUTH_TEST_CLIENT.clientId },
      })
    ).toBe(1);
  });
  /** @requirement claude-connector/REQ-2.6 */
  test('閲覧範囲を画面の API で変えると、変えた直後の次の操作から範囲の外の案件は存在しないと返り、一覧から消える', async ({
    browser,
    request,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const role = await createConnectorRole();
    const user = await createUserWithRole('scope', role.name);
    const admin = await createAdmin(request);
    // 営業担当を引き継ぐ同僚（管理者は担当者に指定できない）
    const colleague = await createCustomUser({
      email: `${SESSION_USER_EMAIL_PREFIX}connector-colleague-${uniqueSuffix()}@example.com`,
      password: TEST_USERS.REGULAR_USER.password,
      displayName: 'connector の検証 同僚',
      roles: TEST_USERS.REGULAR_USER.roles,
    });
    createdUserIds.push(colleague.id);
    const mark = `connector-scope_${uniqueSuffix()}`;
    // 利用者が営業担当の案件（作成者は管理者。営業担当を替えると範囲の外になる）
    const ownProjectId = await createProject(user.id, admin.id, `${mark}-own`);
    // 同僚が営業担当で管理者が作った案件（利用者には範囲の外）
    const otherProjectId = await createProject(colleague.id, admin.id, `${mark}-other`);
    const tokens = await connectViaConsent(await openPage(browser), user, { recordUid });
    const token = tokens.access_token;

    // 同意の後、範囲の中の案件は読めて、範囲の外の案件は存在しないと返る
    expectToolSucceeded(
      await mcpCallTool(token, 'get_project', { projectId: ownProjectId }),
      'get_project（範囲の中）'
    );
    expectToolNotFound(
      await mcpCallTool(token, 'get_project', { projectId: otherProjectId }),
      'get_project（範囲の外）'
    );
    expect(await listedProjectIds(token, mark)).toEqual([ownProjectId]);

    // 管理者が利用者のロールに全案件の閲覧を与えると、次の操作から同僚の案件も読める
    await changeRolePermission(request, admin, role.id, 'add', 'project', 'read_all');
    expectToolSucceeded(
      await mcpCallTool(token, 'get_project', { projectId: otherProjectId }),
      'get_project（全案件の閲覧を与えた後）'
    );
    expect(await listedProjectIds(token, mark)).toEqual([ownProjectId, otherProjectId].sort());

    // 全案件の閲覧を外すと、外した直後の次の操作から同僚の案件は存在しないと返り、一覧から消える
    await changeRolePermission(request, admin, role.id, 'remove', 'project', 'read_all');
    expectToolNotFound(
      await mcpCallTool(token, 'get_project', { projectId: otherProjectId }),
      'get_project（全案件の閲覧を外した後）'
    );
    expect(await listedProjectIds(token, mark)).toEqual([ownProjectId]);

    // 管理者が案件の画面の API で営業担当を同僚に替えると、次の操作から利用者の範囲の外になる
    const current = await request.get(`${API_BASE_URL}/api/projects/${ownProjectId}`, {
      headers: admin.headers,
    });
    expect(current.status(), '管理者が案件を読める').toBe(200);
    const { updatedAt } = (await current.json()) as { updatedAt: string };
    const updated = await request.put(`${API_BASE_URL}/api/projects/${ownProjectId}`, {
      headers: admin.headers,
      data: { salesPersonId: colleague.id, expectedUpdatedAt: updatedAt },
    });
    expect(updated.status(), `営業担当の付け替え: ${await updated.text()}`).toBe(200);
    expectToolNotFound(
      await mcpCallTool(token, 'get_project', { projectId: ownProjectId }),
      'get_project（営業担当を替えた後）'
    );
    expect(await listedProjectIds(token, mark)).toEqual([]);
  });
});
