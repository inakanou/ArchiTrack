/**
 * @fileoverview connector の案件の操作（list_projects・get_project）と、その記録の E2E テスト
 *
 * claude-connector タスク9.3。design.md の Testing Strategy（E2E「案件の操作」）・ProjectTools・ConnectorGuard・
 * 監査ログの画面の外部アプリの名称（タスク8）。外部アプリのトークンは同意の画面の流れ（`connectViaConsent`）で得て、
 * 試験の環境の公開の origin（frontend の nginx）を通して /mcp へ JSON-RPC を送る（e2e/helpers/connector-mcp.ts）。
 *
 * Requirements coverage (claude-connector):
 * - REQ-2.1: 接続の範囲・利用者の現在の権限・現在の閲覧範囲のすべてが認めるときだけ操作を行う
 *   （認めるときは結果を返し、範囲・権限・閲覧範囲のどれか一つが欠けると拒む）
 * - REQ-2.4: 閲覧範囲の外の案件は、存在しない案件と同じエラーで返り、範囲外の参照として記録される
 * - REQ-2.7: 案件の詳細の受領見積書の件数は、画面の案件の詳細と同じく見積依頼の閲覧の権限があるときだけ返り、
 *   無い利用者には欄が無い（拒否ではないため権限の拒否は記録されない。2026-11-28 の利用者の判断）
 * - REQ-3.1: 業務データを返す読み取りの操作の成功は、利用者・外部アプリ・出力の種別・対象・件数・日時とともに記録される
 * - REQ-3.4: 権限・範囲・閲覧範囲の判定の拒否は、セキュリティの記録に残る
 * - REQ-3.7: 監査ログの画面で、Claude 経由の記録が外部アプリの名称（「外部アプリ: 名称（識別子）」）とともに見分けられる
 * - REQ-5.1: 案件の一覧は、閲覧範囲の中の案件だけを、画面の案件の一覧と同じ検索（名称・取引先・担当者）と状態で絞り込んで返す
 * - REQ-5.2: 案件の詳細は、詳細画面と同じ基本の情報と、現場調査と受領見積書の件数を返す（受領見積書の件数は REQ-2.7 の権限のとき）
 * - REQ-5.3: 論理削除された案件は、一覧にも詳細にも出ない
 *
 * 観測の方針:
 * - ArchiTrack の応答は差し替えない。接続は同意の画面の流れでだけ作る（DB へ接続の行を書かない）
 * - 「画面と同じ」は、画面用のトークンで画面の API を呼んだ結果と比べて確かめる。一覧は GET /api/projects、
 *   基本の情報は GET /api/projects/:id、件数は詳細画面が件数を出すのに使う GET /api/projects/:id/detail-summary
 *   （project:read と閲覧範囲で読める）の sections.siteSurveys.totalCount と sections.receivedQuotations.totalCount。
 *   受領見積書の欄は見積依頼の閲覧の権限のある利用者にだけ返る（2.7）
 *   - 試験 1 の利用者はその権限を持ち、get_project の counts 全体を、同じ利用者の detail-summary と、試料の
 *     生きている行の数（論理削除を除く）の両方と比べる
 *   - 試験 2 の利用者はその権限を持たず、get_project の counts にも同じ利用者の detail-summary にも受領見積書の
 *     件数の欄が無く、権限の拒否が記録されないことを確かめる
 * - 案件・取引先・現場調査・受領見積書の試料は DB に置く（論理削除は deletedAt を入れる）。閲覧範囲の外の案件は、
 *   営業担当と作成者が同僚の案件（利用者は担当でも作成者でもない）
 * - 記録は DB の監査の行で中身（外部アプリ・種別・対象・件数）を確かめ、監査ログの画面（管理者のブラウザ）で
 *   外部アプリの名称つきで並ぶことを確かめる。拒否（閲覧範囲の外・権限・読み取りの接続での書き込み）は
 *   この試験の中で起こす
 * - 試験の環境は workers=1 で、監査ログの画面は新しい順の 20 件を出す。記録を起こした直後に画面を開き、
 *   実行者（この試験が作った利用者）と対象で行を特定する
 */

import { randomBytes } from 'node:crypto';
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
  RECEIVED_QUOTATION_UPLOAD_PURPOSE,
  mcpCallTool,
  mcpCallToolRaw,
  singleHeader,
  toolResultJson,
  type ConnectorToolErrorBody,
  type McpCallToolResult,
} from '../../helpers/connector-mcp';
import {
  OAUTH_TEST_CLIENT,
  cleanupOAuthArtifacts,
  connectViaConsent,
  screenApiHeadersOf,
  startOAuthCallbackServer,
  type OAuthCallbackServer,
} from '../../helpers/oauth-consent-flow';
import { TEST_USERS } from '../../helpers/test-users';
import { getTimeout } from '../../helpers/wait-helpers';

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

/** 監査ログの画面の外部アプリの欄（タスク8。許可の一覧の表示名と識別子） */
const EXTERNAL_APP_DETAIL = `外部アプリ: ${OAUTH_TEST_CLIENT.displayName}（${OAUTH_TEST_CLIENT.clientId}）`;

/** 監査ログの一覧の API */
const AUDIT_LOGS_PATH = '/api/v1/audit-logs';

/** 読み取りの接続での書き込みの拒否が記録する権限の名前（mount-connector.ts の WRITE_SCOPE_PERMISSION） */
const WRITE_SCOPE_PERMISSION = 'scope:write';

const ROLE_NAME_PREFIX = 'e2e-connector-projects-';

const createdUserIds: string[] = [];
const createdRoleIds: string[] = [];
const createdProjectIds: string[] = [];
const createdTradingPartnerIds: string[] = [];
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
 * 外部アプリの接続の権限と案件の閲覧の権限だけを持つロールを作る（システムロールでない）。
 * 現場調査の閲覧（site_survey:read）は持たない（権限の拒否を起こすため）。`extraPermissions` で権限を足せる
 */
async function createProjectReaderRole(
  extraPermissions: ReadonlyArray<readonly [string, string]> = []
): Promise<{ id: string; name: string }> {
  const prisma = getPrismaClient();
  const role = await prisma.role.create({
    data: {
      name: `${ROLE_NAME_PREFIX}${uniqueSuffix()}`,
      description: 'E2E: connector の案件の操作の検証',
      priority: 0,
      isSystem: false,
    },
    select: { id: true, name: true },
  });
  createdRoleIds.push(role.id);
  for (const [resource, action] of [
    ['external_app', 'connect'],
    ['project', 'read'],
    ...extraPermissions,
  ] as const) {
    await prisma.rolePermission.create({
      data: { roleId: role.id, permissionId: await permissionIdOf(resource, action) },
    });
  }
  return role;
}

/** 利用者（2FA 登録済み）を作る */
async function createUser(
  label: string,
  roles: readonly string[],
  displayName = `connector の検証 ${label}`
): Promise<CreatedUser> {
  const user = await createCustomUser({
    email: `${SESSION_USER_EMAIL_PREFIX}connector-projects-${label}-${uniqueSuffix()}@example.com`,
    password: TEST_USERS.REGULAR_USER.password,
    displayName,
    roles: [...roles],
  });
  createdUserIds.push(user.id);
  return user;
}

/** 案件の試料 */
interface ProjectFixture {
  name: string;
  salesPersonId: string;
  createdById?: string;
  status?: 'PREPARING' | 'SURVEYING' | 'ESTIMATING' | 'COMPLETED';
  tradingPartnerId?: string;
  constructionPersonId?: string;
  siteAddress?: string;
  description?: string;
  deletedAt?: Date;
}

async function createProject(fixture: ProjectFixture): Promise<string> {
  const project = await getPrismaClient().project.create({
    data: {
      name: fixture.name,
      salesPersonId: fixture.salesPersonId,
      createdById: fixture.createdById ?? fixture.salesPersonId,
      status: fixture.status ?? 'PREPARING',
      tradingPartnerId: fixture.tradingPartnerId ?? null,
      constructionPersonId: fixture.constructionPersonId ?? null,
      siteAddress: fixture.siteAddress ?? null,
      description: fixture.description ?? null,
      deletedAt: fixture.deletedAt ?? null,
    },
    select: { id: true },
  });
  createdProjectIds.push(project.id);
  return project.id;
}

async function createTradingPartner(
  name: string
): Promise<{ id: string; name: string; nameKana: string }> {
  const partner = await getPrismaClient().tradingPartner.create({
    data: { name, nameKana: 'イーツーイートリヒキサキ', address: '東京都千代田区1-1-1' },
    select: { id: true, name: true, nameKana: true },
  });
  createdTradingPartnerIds.push(partner.id);
  return partner;
}

/** 詳細画面が件数を出すのに使う detail-summary の欄（受領見積書は見積依頼の閲覧の権限のときだけ） */
interface DetailSummarySections {
  sections: {
    siteSurveys: { totalCount: number };
    receivedQuotations?: { totalCount: number };
  };
}

/** 画面用のトークンで、案件の詳細画面の detail-summary を読む */
async function detailSummaryOf(
  page: Page,
  headers: Readonly<Record<string, string>>,
  projectId: string
): Promise<DetailSummarySections> {
  const response = await page.request.get(
    `${API_BASE_URL}/api/projects/${projectId}/detail-summary`,
    { headers }
  );
  expect(response.status(), `詳細画面の detail-summary（${projectId}）`).toBe(200);
  return (await response.json()) as DetailSummarySections;
}

/** 未ログインのブラウザのコンテキストを開く（後始末で閉じる） */
async function openPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  openedContexts.push(context);
  return context.newPage();
}

/** 操作が成功したこと（isError でない）を主張する */
function expectToolSucceeded(result: McpCallToolResult, name: string): void {
  expect(
    { name, isError: result.isError === true, body: result.content[0]?.text?.slice(0, 300) },
    `${name} が通る`
  ).toEqual({ name, isError: false, body: expect.any(String) });
}

/** 操作が指定のエラーで拒まれたことを主張する */
function expectToolError(
  result: McpCallToolResult,
  label: string,
  error: typeof NOT_FOUND_ERROR | typeof FORBIDDEN_ERROR
): void {
  expect(result.isError, `${label} はエラーを返す`).toBe(true);
  expect(toolResultJson<ConnectorToolErrorBody>(result).error, label).toEqual(error);
}

/** list_projects の結果 */
interface ListProjectsBody {
  projects: Array<{
    id: string;
    name: string;
    customer: { id: string; name: string } | null;
    status: string;
    statusLabel: string;
    salesPerson: { id: string; displayName: string };
    constructionPerson: { id: string; displayName: string } | null;
  }>;
  total: number;
  nextCursor?: string;
  asOf: string;
}

/** list_projects を呼び、成功と結果を返す */
async function listProjects(
  token: string,
  args: { search: string; status?: string[] }
): Promise<ListProjectsBody> {
  const result = await mcpCallTool(token, 'list_projects', args);
  expectToolSucceeded(result, `list_projects ${JSON.stringify(args)}`);
  return toolResultJson<ListProjectsBody>(result);
}

/** 画面の案件の一覧の API（同じ利用者の画面用のトークン）で、同じ検索と状態の案件の ID を並びのまま返す */
async function screenListedIds(
  page: Page,
  headers: Readonly<Record<string, string>>,
  args: { search: string; status?: string[] }
): Promise<{ ids: string[]; total: number }> {
  const query = new URLSearchParams({
    search: args.search,
    sort: 'updatedAt',
    order: 'desc',
    page: '1',
    limit: '50',
  });
  if (args.status !== undefined) {
    query.set('status', args.status.join(','));
  }
  const response = await page.request.get(`${API_BASE_URL}/api/projects?${query.toString()}`, {
    headers,
  });
  expect(response.status(), `画面の一覧 ${query.toString()}`).toBe(200);
  const body = (await response.json()) as {
    data: Array<{ id: string }>;
    pagination: { total: number };
  };
  return { ids: body.data.map((project) => project.id), total: body.pagination.total };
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

/** 監査の行の metadata（JSON オブジェクト） */
function metadataOf(row: { metadata: unknown }): Record<string, unknown> {
  expect(row.metadata, '監査の行の metadata は object').toEqual(expect.any(Object));
  return row.metadata as Record<string, unknown>;
}

test.describe('connector の案件の操作（claude-connector 9.3）', () => {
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
    await prisma.connectorUploadSlot.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.receivedQuotation.deleteMany({ where: { projectId: { in: createdProjectIds } } });
    await prisma.siteSurvey.deleteMany({ where: { projectId: { in: createdProjectIds } } });
    await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } });
    await prisma.tradingPartner.deleteMany({ where: { id: { in: createdTradingPartnerIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await prisma.role.deleteMany({ where: { id: { in: createdRoleIds } } });
    createdUserIds.length = 0;
    createdRoleIds.length = 0;
    createdProjectIds.length = 0;
    createdTradingPartnerIds.length = 0;
    consentUids.length = 0;
  });

  /**
   * @requirement claude-connector/REQ-5.1
   * @requirement claude-connector/REQ-5.2
   * @requirement claude-connector/REQ-5.3
   * @requirement claude-connector/REQ-2.4
   * @requirement claude-connector/REQ-2.7
   */
  test('一覧は画面と同じ検索と状態で閲覧範囲の中の案件だけを返し、詳細は画面と同じ情報と件数を返し、論理削除と範囲外の案件は存在しないと返る', async ({
    page,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const prisma = getPrismaClient();
    // 見積依頼の閲覧の権限を持ち、get_project と詳細画面の両方で受領見積書の件数を読める（2.7, 5.2）
    const role = await createProjectReaderRole([['estimate_request', 'read']]);
    const user = await createUser('reader', [role.name]);
    const mark = randomBytes(5).toString('hex');
    // 同僚：工事担当の検索に使う表示名を持ち、範囲の外の案件の営業担当と作成者になる
    const colleague = await createUser('colleague', TEST_USERS.REGULAR_USER.roles, `担当${mark}`);
    const partner = await createTradingPartner(`E2E取引先${mark}`);

    // 名称で当たる 2 件（状態が違う）
    const alphaId = await createProject({
      name: `${mark}-alpha`,
      salesPersonId: user.id,
      status: 'SURVEYING',
    });
    const betaId = await createProject({
      name: `${mark}-beta`,
      salesPersonId: user.id,
      status: 'ESTIMATING',
    });
    // 取引先で当たる 1 件（名称に印は無い。詳細の確かめにも使う）
    const partnerProjectName = `connector-projects-partner_${uniqueSuffix()}`;
    const partnerProjectId = await createProject({
      name: partnerProjectName,
      salesPersonId: user.id,
      status: 'PREPARING',
      tradingPartnerId: partner.id,
      siteAddress: '東京都港区1-2-3',
      description: 'E2E connector の案件の概要',
    });
    // 工事担当で当たる 1 件（名称に印は無い）
    const personProjectId = await createProject({
      name: `connector-projects-person_${uniqueSuffix()}`,
      salesPersonId: user.id,
      status: 'COMPLETED',
      constructionPersonId: colleague.id,
    });
    // 論理削除された自分の案件（名称で当たるはず）
    const deletedProjectId = await createProject({
      name: `${mark}-deleted`,
      salesPersonId: user.id,
      status: 'SURVEYING',
      deletedAt: new Date(),
    });
    // 閲覧範囲の外の案件（同僚が営業担当で作成者。名称と営業担当で当たるはず）
    const outsideProjectId = await createProject({
      name: `${mark}-outside`,
      salesPersonId: colleague.id,
      status: 'SURVEYING',
    });

    // 詳細の件数：現場調査と受領見積書を 1 件ずつと、論理削除されたものを 1 件ずつ
    await prisma.siteSurvey.createMany({
      data: [
        { projectId: partnerProjectId, name: 'E2E 現場調査', surveyDate: new Date('2026-11-01') },
        {
          projectId: partnerProjectId,
          name: 'E2E 削除された現場調査',
          surveyDate: new Date('2026-11-02'),
          deletedAt: new Date(),
        },
      ],
    });
    await prisma.receivedQuotation.createMany({
      data: [
        {
          projectId: partnerProjectId,
          name: 'E2E 受領見積書',
          vendorName: 'E2E 業者',
          submittedAt: new Date('2026-11-03'),
        },
        {
          projectId: partnerProjectId,
          name: 'E2E 削除された受領見積書',
          vendorName: 'E2E 業者',
          submittedAt: new Date('2026-11-04'),
          deletedAt: new Date(),
        },
      ],
    });

    const tokens = await connectViaConsent(page, user, { recordUid });
    const token = tokens.access_token;
    // 画面の一覧と詳細は読み取りなので、画面用のアクセストークンだけを付ける
    const screen = { Authorization: (await screenApiHeadersOf(page)).Authorization };

    // 5.1: 名称・取引先・担当者の検索と、状態の絞り込み。論理削除（5.3）と範囲外（2.4）の案件は出ない
    const cases: ReadonlyArray<{
      label: string;
      args: { search: string; status?: string[] };
      expected: string[];
    }> = [
      {
        label: '印（名称・取引先・工事担当のどれかに印がある）',
        args: { search: mark },
        expected: [alphaId, betaId, partnerProjectId, personProjectId],
      },
      { label: '名称', args: { search: `${mark}-` }, expected: [alphaId, betaId] },
      { label: '取引先', args: { search: partner.name }, expected: [partnerProjectId] },
      { label: '工事担当', args: { search: colleague.displayName }, expected: [personProjectId] },
      {
        label: '状態 2 つ',
        args: { search: mark, status: ['SURVEYING', 'COMPLETED'] },
        expected: [alphaId, personProjectId],
      },
      { label: '状態 1 つ', args: { search: mark, status: ['ESTIMATING'] }, expected: [betaId] },
    ];
    for (const { label, args, expected } of cases) {
      const listed = await listProjects(token, args);
      const ids = listed.projects.map((project) => project.id);
      expect([...ids].sort(), `list_projects（${label}）`).toEqual([...expected].sort());
      expect(listed.total, `list_projects（${label}）の総数`).toBe(expected.length);
      expect(listed.nextCursor, `list_projects（${label}）は 1 回で返る`).toBeUndefined();
      // 画面の案件の一覧と同じ案件が同じ並び（更新日時の新しい順）で返る
      const onScreen = await screenListedIds(page, screen, args);
      expect(ids, `画面の一覧と同じ（${label}）`).toEqual(onScreen.ids);
      expect(listed.total, `画面の一覧と同じ総数（${label}）`).toBe(onScreen.total);
      expect(ids, `論理削除された案件は出ない（${label}）`).not.toContain(deletedProjectId);
      expect(ids, `範囲外の案件は出ない（${label}）`).not.toContain(outsideProjectId);
    }

    // 一覧の 1 件の形（取引先・状態・担当）
    const byPartner = await listProjects(token, { search: partner.name });
    expect(byPartner.projects).toEqual([
      expect.objectContaining({
        id: partnerProjectId,
        name: partnerProjectName,
        customer: { id: partner.id, name: partner.name },
        status: 'PREPARING',
        statusLabel: '準備中',
        salesPerson: { id: user.id, displayName: user.displayName },
        constructionPerson: null,
      }),
    ]);

    // 5.2: 詳細は詳細画面と同じ基本の情報と、現場調査と受領見積書の件数（論理削除は数えない）
    const detailResult = await mcpCallTool(token, 'get_project', { projectId: partnerProjectId });
    expectToolSucceeded(detailResult, 'get_project');
    const detail = toolResultJson<{
      project: Record<string, unknown>;
      counts: { siteSurveys: number; receivedQuotations: number };
    }>(detailResult);
    const stored = await prisma.project.findUniqueOrThrow({
      where: { id: partnerProjectId },
      select: { createdAt: true, updatedAt: true },
    });
    expect(detail).toEqual({
      project: {
        id: partnerProjectId,
        name: partnerProjectName,
        customer: { id: partner.id, name: partner.name, nameKana: partner.nameKana },
        salesPerson: { id: user.id, displayName: user.displayName },
        constructionPerson: null,
        siteAddress: '東京都港区1-2-3',
        status: 'PREPARING',
        statusLabel: '準備中',
        description: 'E2E connector の案件の概要',
        createdAt: stored.createdAt.toISOString(),
        updatedAt: stored.updatedAt.toISOString(),
      },
      // 試料の生きている行の数（現場調査・受領見積書とも、論理削除の 1 件を除く 1 件）
      counts: { siteSurveys: 1, receivedQuotations: 1 },
    });
    // 詳細画面の API と同じ値
    const screenDetail = await page.request.get(
      `${API_BASE_URL}/api/projects/${partnerProjectId}`,
      {
        headers: screen,
      }
    );
    expect(screenDetail.status(), '詳細画面の API').toBe(200);
    const screenProject = (await screenDetail.json()) as {
      name: string;
      tradingPartner: { id: string; name: string; nameKana: string } | null;
      salesPerson: { id: string; displayName: string };
      constructionPerson: unknown;
      siteAddress: string | null;
      status: string;
      statusLabel: string;
      description: string | null;
    };
    expect({
      name: screenProject.name,
      customer: screenProject.tradingPartner,
      salesPerson: {
        id: screenProject.salesPerson.id,
        displayName: screenProject.salesPerson.displayName,
      },
      constructionPerson: screenProject.constructionPerson ?? null,
      siteAddress: screenProject.siteAddress,
      status: screenProject.status,
      statusLabel: screenProject.statusLabel,
      description: screenProject.description,
    }).toEqual({
      name: detail.project.name,
      customer: expect.objectContaining(detail.project.customer as Record<string, unknown>),
      salesPerson: detail.project.salesPerson,
      constructionPerson: detail.project.constructionPerson,
      siteAddress: detail.project.siteAddress,
      status: detail.project.status,
      statusLabel: detail.project.statusLabel,
      description: detail.project.description,
    });
    // 件数は詳細画面と同じ（詳細画面の detail-summary の各欄の totalCount）
    const userSummary = await detailSummaryOf(page, screen, partnerProjectId);
    expect(
      {
        siteSurveys: userSummary.sections.siteSurveys.totalCount,
        receivedQuotations: userSummary.sections.receivedQuotations?.totalCount,
      },
      '現場調査と受領見積書の件数は、同じ利用者の詳細画面と同じ'
    ).toEqual(detail.counts);

    // 5.3: 論理削除された自分の案件の詳細は存在しないと返り、範囲外の参照としては記録しない
    expectToolError(
      await mcpCallTool(token, 'get_project', { projectId: deletedProjectId }),
      'get_project（論理削除）',
      NOT_FOUND_ERROR
    );
    // 2.4: 範囲外の案件の詳細も、存在しない案件と同じエラーで返り、範囲外の参照として記録される
    expectToolError(
      await mcpCallTool(token, 'get_project', { projectId: outsideProjectId }),
      'get_project（範囲外）',
      NOT_FOUND_ERROR
    );
    const scopeDenied = await prisma.auditLog.findMany({
      where: {
        action: 'PROJECT_SCOPE_DENIED',
        actorId: user.id,
        targetId: { in: [deletedProjectId, outsideProjectId] },
      },
      select: { targetId: true, metadata: true },
    });
    expect(scopeDenied.map((row) => row.targetId)).toEqual([outsideProjectId]);
    expect(metadataOf(scopeDenied[0]!).externalClientId).toBe(OAUTH_TEST_CLIENT.clientId);
    // 画面の詳細の API も、論理削除と範囲外の案件を出さない（connector と同じ扱い）
    for (const projectId of [deletedProjectId, outsideProjectId]) {
      const response = await page.request.get(`${API_BASE_URL}/api/projects/${projectId}`, {
        headers: screen,
      });
      expect(response.status(), `画面の詳細（${projectId}）`).toBe(404);
    }
  });

  /**
   * @requirement claude-connector/REQ-2.1
   * @requirement claude-connector/REQ-2.4
   * @requirement claude-connector/REQ-3.1
   * @requirement claude-connector/REQ-3.4
   * @requirement claude-connector/REQ-3.7
   * @requirement claude-connector/REQ-2.7
   */
  test('出力と、閲覧範囲の外・権限・読み取りの接続での書き込みの拒否が記録され、監査ログの画面に外部アプリの名称つきで並ぶ', async ({
    page,
    browser,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const prisma = getPrismaClient();
    const role = await createProjectReaderRole();
    const user = await createUser('audit', [role.name]);
    const colleague = await createUser('audit-colleague', TEST_USERS.REGULAR_USER.roles);
    const mark = randomBytes(5).toString('hex');
    const ownProjectId = await createProject({ name: `${mark}-own`, salesPersonId: user.id });
    const outsideProjectId = await createProject({
      name: `${mark}-outside`,
      salesPersonId: colleague.id,
    });

    // 読み取りだけの接続（同意の画面で書き込みを選ばない）
    const tokens = await connectViaConsent(page, user, { recordUid });
    expect(tokens.scope.split(' ').sort(), '読み取りだけを許可した接続').toEqual(['read']);
    const token = tokens.access_token;
    const startedAt = new Date();

    // 2.1・3.1: 範囲・権限・閲覧範囲のすべてが認める読み取りは結果を返し、出力として記録される
    const listed = await listProjects(token, { search: mark });
    expect(listed.projects.map((project) => project.id)).toEqual([ownProjectId]);
    const ownDetail = await mcpCallTool(token, 'get_project', { projectId: ownProjectId });
    expectToolSucceeded(ownDetail, 'get_project（範囲の中）');
    // 2.7: 見積依頼の閲覧の権限が無い利用者には、画面の詳細と同じく受領見積書の件数の欄が無い。
    // 表示を絞るだけで拒否ではないため、権限の拒否は記録されない
    const ownCounts = toolResultJson<{ counts: Record<string, number> }>(ownDetail).counts;
    expect(ownCounts, 'get_project の件数（見積依頼の閲覧の権限なし）').toEqual({ siteSurveys: 0 });
    expect(ownCounts).not.toHaveProperty('receivedQuotations');
    const ownSummary = await detailSummaryOf(
      page,
      { Authorization: (await screenApiHeadersOf(page)).Authorization },
      ownProjectId
    );
    expect(
      ownSummary.sections,
      '同じ利用者の詳細画面にも受領見積書の欄が無い（connector と同じ扱い）'
    ).not.toHaveProperty('receivedQuotations');
    expect(ownSummary.sections.siteSurveys.totalCount).toBe(ownCounts.siteSurveys);
    expect(
      await prisma.auditLog.count({
        where: { action: 'PERMISSION_CHECK_FAILED', actorId: user.id },
      }),
      'get_project の受領見積書の件数の絞り込みで権限の拒否を記録しない'
    ).toBe(0);

    // 2.1・2.4・3.4: 閲覧範囲が欠けると存在しないと返り、範囲外の参照として記録される
    expectToolError(
      await mcpCallTool(token, 'get_project', { projectId: outsideProjectId }),
      'get_project（範囲外）',
      NOT_FOUND_ERROR
    );
    // 2.1・3.4: 権限（現場調査の閲覧）が欠けると権限が無いと返り、権限の拒否が記録される
    expectToolError(
      await mcpCallTool(token, 'list_site_surveys', { projectId: ownProjectId }),
      'list_site_surveys（権限なし）',
      FORBIDDEN_ERROR
    );
    // 2.1・3.4: 接続の範囲（書き込み）が欠けると 403 の step-up になり、拒否が記録される
    const stepUp = await mcpCallToolRaw(token, 'create_upload_slot', {
      projectId: ownProjectId,
      purpose: RECEIVED_QUOTATION_UPLOAD_PURPOSE,
      fileName: 'quotation.pdf',
      contentType: 'application/pdf',
    });
    expect(stepUp.status, 'create_upload_slot（読み取りの接続）').toBe(403);
    expect(singleHeader(stepUp, 'www-authenticate')).toContain('error="insufficient_scope"');
    expect(await prisma.connectorUploadSlot.count({ where: { userId: user.id } })).toBe(0);

    // DB の記録：利用者・外部アプリ・種別・対象・件数・日時（3.1）と、3 つの拒否（3.4）
    const records = await prisma.auditLog.findMany({
      where: {
        actorId: user.id,
        createdAt: { gte: startedAt },
        action: { in: ['DATA_EXPORTED', 'PROJECT_SCOPE_DENIED', 'PERMISSION_CHECK_FAILED'] },
      },
      select: { action: true, targetType: true, targetId: true, metadata: true, createdAt: true },
    });
    // 記録の時刻の並びに頼らず、(action, targetId) で並べてから比べる
    const byActionAndTarget = <T extends { action: string; targetId: string | null }>(
      a: T,
      b: T
    ): number =>
      a.action === b.action
        ? (a.targetId ?? '').localeCompare(b.targetId ?? '')
        : a.action.localeCompare(b.action);
    expect(
      records
        .map((row) => ({
          action: row.action,
          targetType: row.targetType,
          targetId: row.targetId,
          externalClientId: metadataOf(row).externalClientId,
        }))
        .sort(byActionAndTarget)
    ).toEqual(
      [
        {
          action: 'DATA_EXPORTED',
          targetType: 'DataExport',
          targetId: 'connector_project_list',
          externalClientId: OAUTH_TEST_CLIENT.clientId,
        },
        {
          action: 'DATA_EXPORTED',
          targetType: 'Project',
          targetId: ownProjectId,
          externalClientId: OAUTH_TEST_CLIENT.clientId,
        },
        {
          action: 'PROJECT_SCOPE_DENIED',
          targetType: 'Project',
          targetId: outsideProjectId,
          externalClientId: OAUTH_TEST_CLIENT.clientId,
        },
        {
          action: 'PERMISSION_CHECK_FAILED',
          targetType: 'Permission',
          targetId: 'site_survey:read',
          externalClientId: OAUTH_TEST_CLIENT.clientId,
        },
        {
          action: 'PERMISSION_CHECK_FAILED',
          targetType: 'Permission',
          targetId: WRITE_SCOPE_PERMISSION,
          externalClientId: OAUTH_TEST_CLIENT.clientId,
        },
      ].sort(byActionAndTarget)
    );
    const exportRecordOf = (targetId: string) => {
      const found = records.filter(
        (row) => row.action === 'DATA_EXPORTED' && row.targetId === targetId
      );
      expect(found, `出力の記録（${targetId}）は 1 件`).toHaveLength(1);
      return found[0]!;
    };
    expect(metadataOf(exportRecordOf('connector_project_list'))).toMatchObject({
      kind: 'connector_project_list',
      projectId: null,
      targetIds: [ownProjectId],
      itemCount: 1,
    });
    expect(metadataOf(exportRecordOf(ownProjectId))).toMatchObject({
      kind: 'connector_project_detail',
      projectId: ownProjectId,
      targetIds: [ownProjectId],
      itemCount: 1,
    });

    // 3.7: 監査ログの画面（管理者）で、5 件が実行者・種別・対象と外部アプリの名称つきで並ぶ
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

    const rowsOfUser = adminPage
      .getByRole('table')
      .locator('tbody tr')
      .filter({ has: adminPage.getByRole('cell', { name: user.email, exact: true }) });
    // 詳細の欄に並ぶ行（出力の記録は先頭に出力の種別の表示名を出す。タスク1.3）
    const expectedRows: ReadonlyArray<{ label: string; target: string; details: string[] }> = [
      {
        label: 'データ出力',
        target: '外部アプリでの案件の一覧',
        details: ['出力の種別: 外部アプリでの案件の一覧', EXTERNAL_APP_DETAIL],
      },
      {
        label: 'データ出力',
        target: ownProjectId,
        details: ['出力の種別: 外部アプリでの案件の詳細', EXTERNAL_APP_DETAIL],
      },
      { label: '案件範囲外のアクセス', target: outsideProjectId, details: [EXTERNAL_APP_DETAIL] },
      { label: '権限チェック失敗', target: 'site_survey:read', details: [EXTERNAL_APP_DETAIL] },
      { label: '権限チェック失敗', target: WRITE_SCOPE_PERMISSION, details: [EXTERNAL_APP_DETAIL] },
    ];
    for (const { label, target, details } of expectedRows) {
      const row = rowsOfUser.filter({
        has: adminPage.getByRole('cell', { name: target, exact: true }),
      });
      await expect(row, `${label}（${target}）の行`).toHaveCount(1);
      const cells = row.getByRole('cell');
      await expect(cells.nth(1)).toHaveText(label);
      await expect(cells.nth(2)).toHaveText(user.email);
      await expect(cells.nth(3)).toHaveText(target);
      for (const detail of details) {
        await expect(cells.nth(4).getByText(detail, { exact: true })).toBeVisible();
      }
      // 外部アプリの欄は「名称（識別子）」の 1 つだけ
      await expect(cells.nth(4).getByText(/^外部アプリ: /)).toHaveCount(1);
    }
  });
});
