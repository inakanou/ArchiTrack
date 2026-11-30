/**
 * @fileoverview connector の似た単価の検索（search_similar_prices）と、受領見積書の読み取り
 * （list_received_quotations・get_received_quotation）の E2E テスト
 *
 * claude-connector タスク9.5。design.md の Testing Strategy（E2E「似た単価」「受領見積書の読み取り」）・
 * SimilarPriceTools・ReceivedQuotationTools・ResultBudget。外部アプリのトークンは同意の画面の流れ
 * （`connectViaConsent`）で得て、試験の環境の公開の origin（frontend の nginx）を通して /mcp へ JSON-RPC を送る
 * （e2e/helpers/connector-mcp.ts）。
 *
 * Requirements coverage (claude-connector):
 * - REQ-4.3: 操作の入力が検査に通らないとき、通らなかった欄と理由を、Claude が入力を直せる文で返す
 *   （似た単価の名称の空・空白だけ・欄ごとの上限の超過・知らない欄。検索は行われない）
 * - REQ-8.1: 似た過去単価の検索は、名称と任意の条件（規格・単位・分類キー・工種・改修か新営か・場所）で、
 *   見積作成の画面の API と同じ候補と並び順を返す
 * - REQ-8.2: 候補ごとに業者名・見積日・名称・規格・単位・数量・区分・分類キーの一致・採否・読取の確認・参考の印と、
 *   按分の内訳（単価・諸経費の按分・値引きの按分・反映する単価と、それぞれの丸める前の値）を返す
 * - REQ-8.3: 閲覧範囲の外の案件の候補は、見積作成の画面と同じく案件名と原本の場所を伏せて返す
 * - REQ-8.4: 名称が空、または欄の文字数の上限を超えると、検索を行わずに通らなかった欄を示すエラーを返す
 * - REQ-11.1: 受領見積書の一覧は、受領見積書ごとに識別子・業者名・見積日・見積の区別・合計・原本の指紋・
 *   読取の確認と確認の経路を返す（見積依頼の無いものを含む）
 * - REQ-11.2: 受領見積書の状態は、一覧の欄に加えて明細行と、同じ指紋を持つ受領見積書の件数を返す。
 *   明細行の多い受領見積書は分けて返り、続きの手掛かり（nextCursor）で残りが重なりも抜けもなく取れる
 * - REQ-11.3: 論理削除された受領見積書と、論理削除された見積依頼の配下の受領見積書は、一覧にも状態にも出ない
 * - REQ-11.4: 同じ指紋の件数は、利用者の閲覧範囲の中のものに限って数える（論理削除・論理削除された見積依頼の配下・
 *   閲覧範囲の外の案件の同じ指紋は数えない）
 *
 * 観測の方針:
 * - ArchiTrack の応答は差し替えない。接続は同意の画面の流れでだけ作る（DB へ接続の行を書かない）
 * - 「画面と同じ」は、同じ利用者の画面用のトークンで画面の API を同じ入力で呼んだ結果と比べて確かめる。
 *   似た単価は見積作成の画面が呼ぶ POST /api/unit-price-ledger/similar-prices、受領見積書の一覧は
 *   案件の受領見積書の一覧の画面が呼ぶ GET /api/projects/:id/quotations?include=all、詳細は
 *   GET /api/quotations/:id。並び順は、似た単価は画面と同じ並び、受領見積書の一覧は design の固定の並び
 *   （見積日の新しい順・同点は ID の昇順。画面の一覧は登録日時の順）なので、一覧は並びを別に確かめる
 * - 似た単価は台帳の全体を検索するので、名称にこの試験だけの印（乱数）を入れ、候補をこの試験の試料だけにする。
 *   候補の並びを決める名称と規格の近さは、並びを比べる明細行の名称と規格を同じにして等しくし、群・一致の数・
 *   見積日で並びが決まるようにする
 * - 受領見積書・明細行・見積依頼・案件の試料は DB に置く（原本の指紋は列に入れる。保存先のファイルは作らないので、
 *   保存先の後片付けは要らない）。論理削除は deletedAt を入れる
 * - 閲覧範囲の外の案件は、営業担当と作成者が同僚の案件（利用者は担当でも作成者でもない）
 * - 入力の誤りは、MCP の SDK が操作の inputSchema で検査し、isError の text に `<欄>: <理由>` を並べて返す
 *   （tasks.md 3.2 の注記）。その文をそのまま確かめる。画面の API は知らない欄を読み捨てるので、知らない欄だけは
 *   画面と比べない
 * - 同じ指紋の件数は、同じ案件の中だけを数える（閲覧範囲は案件の単位。design の get_received_quotation）。
 *   閲覧範囲の外の案件の同じ指紋が数えられないことを確かめる
 * - 削除された見積依頼の配下の受領見積書は、画面の詳細の API（GET /api/quotations/:id）も 404 を返す
 *   （estimate-request の Requirement 14.9。2026-12-01 の是正の前は 200 で返り、ここだけ画面の詳細と比べていなかった）
 */

import { createHash, randomBytes } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { API_BASE_URL } from '../../config';
import { getPrismaClient } from '../../fixtures/database';
import {
  createCustomUser,
  SESSION_USER_EMAIL_PREFIX,
  type CreatedUser,
} from '../../fixtures/auth.fixtures';
import {
  mcpCallTool,
  toolResultJson,
  type ConnectorToolErrorBody,
  type McpCallToolResult,
} from '../../helpers/connector-mcp';
import {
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

/** 1 回の操作の結果の上限（要件 4.1。UTF-16 の単位） */
const RESULT_MAX_CHARS = 150_000;

/** 閲覧範囲の外の案件の候補の案件名（SimilarPriceService の OTHER_PROJECT_NAME） */
const OTHER_PROJECT_NAME = '他案件';

const ROLE_NAME_PREFIX = 'e2e-connector-prices-quotations-';

const createdUserIds: string[] = [];
const createdRoleIds: string[] = [];
const createdProjectIds: string[] = [];
const createdQuotationIds: string[] = [];
const createdTradingPartnerIds: string[] = [];
const consentUids: string[] = [];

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

/** 外部アプリの接続の権限・案件の閲覧の権限と、`extraPermissions` の権限だけを持つロールを作る */
async function createConnectorRole(
  extraPermissions: ReadonlyArray<readonly [string, string]>
): Promise<{ id: string; name: string }> {
  const prisma = getPrismaClient();
  const role = await prisma.role.create({
    data: {
      name: `${ROLE_NAME_PREFIX}${uniqueSuffix()}`,
      description: 'E2E: connector の似た単価と受領見積書の読み取りの検証',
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
async function createUser(label: string, roles: readonly string[]): Promise<CreatedUser> {
  const user = await createCustomUser({
    email: `${SESSION_USER_EMAIL_PREFIX}connector-prices-quotations-${label}-${uniqueSuffix()}@example.com`,
    password: TEST_USERS.REGULAR_USER.password,
    displayName: `connector の検証 ${label}`,
    roles: [...roles],
  });
  createdUserIds.push(user.id);
  return user;
}

/** 案件を作る（営業担当と作成者は同じ利用者） */
async function createProject(name: string, salesPersonId: string): Promise<string> {
  const project = await getPrismaClient().project.create({
    data: { name, salesPersonId, createdById: salesPersonId },
    select: { id: true },
  });
  createdProjectIds.push(project.id);
  return project.id;
}

async function createTradingPartner(name: string): Promise<string> {
  const partner = await getPrismaClient().tradingPartner.create({
    data: { name, nameKana: 'イーツーイートリヒキサキ', address: '東京都千代田区1-1-1' },
    select: { id: true },
  });
  createdTradingPartnerIds.push(partner.id);
  return partner.id;
}

/** 見積依頼を作る（論理削除は deletedAt を入れる） */
async function createEstimateRequest(input: {
  projectId: string;
  tradingPartnerId: string;
  name: string;
  deletedAt?: Date;
}): Promise<string> {
  const request = await getPrismaClient().estimateRequest.create({
    data: {
      projectId: input.projectId,
      tradingPartnerId: input.tradingPartnerId,
      name: input.name,
      deletedAt: input.deletedAt ?? null,
    },
    select: { id: true },
  });
  return request.id;
}

/** 明細行の試料（受領見積書の明細行の列の一部） */
interface LineFixture {
  sortOrder: number;
  name: string;
  category?: 'DIRECT' | 'WASTE' | 'OVERHEAD' | 'TRAVEL' | 'LEGAL_WELFARE' | 'DISCOUNT' | 'EXCLUDED';
  specification?: string;
  unit?: string;
  quantity?: number;
  unitPrice?: number;
  amount?: number;
  workType?: string;
  remarks?: string;
  condition?: string;
  classificationKey?: string;
  quantityRowKey?: string;
  isReference?: boolean;
  referenceReason?: string;
}

/** 受領見積書の試料 */
interface QuotationFixture {
  vendorName: string;
  name: string;
  submittedAt: string;
  projectId?: string;
  estimateRequestId?: string;
  fileSha256?: string;
  quoteDiscriminator?: string;
  adoption?: 'ADOPTED' | 'REJECTED' | 'UNKNOWN';
  constructionKind?: 'RENOVATION' | 'NEW_CONSTRUCTION';
  siteLocation?: string;
  reading?: { confirmedById: string; confirmedAt: Date; route: 'SCREEN' | 'ARCHIBENCH' };
  ledgerProjectName?: string;
  ledgerSourcePath?: string;
  deletedAt?: Date;
  lines: readonly LineFixture[];
}

/** 受領見積書と明細行を作り、受領見積書の ID と、並び順ごとの明細行の ID を返す */
async function createQuotation(
  fixture: QuotationFixture
): Promise<{ id: string; lineIdOf: (sortOrder: number) => string }> {
  const quotation = await getPrismaClient().receivedQuotation.create({
    data: {
      vendorName: fixture.vendorName,
      name: fixture.name,
      submittedAt: new Date(`${fixture.submittedAt}T00:00:00.000Z`),
      projectId: fixture.projectId ?? null,
      estimateRequestId: fixture.estimateRequestId ?? null,
      ...(fixture.fileSha256 !== undefined
        ? {
            fileSha256: fixture.fileSha256,
            fileName: 'quotation.pdf',
            fileMimeType: 'application/pdf',
            fileSize: 1024,
          }
        : {}),
      quoteDiscriminator: fixture.quoteDiscriminator ?? '',
      adoption: fixture.adoption ?? 'UNKNOWN',
      constructionKind: fixture.constructionKind ?? null,
      siteLocation: fixture.siteLocation ?? null,
      readingStatus: fixture.reading !== undefined ? 'CONFIRMED' : 'UNCONFIRMED',
      readingConfirmedById: fixture.reading?.confirmedById ?? null,
      readingConfirmedAt: fixture.reading?.confirmedAt ?? null,
      readingConfirmationRoute: fixture.reading?.route ?? null,
      ledgerProjectName: fixture.ledgerProjectName ?? null,
      ledgerSourcePath: fixture.ledgerSourcePath ?? null,
      deletedAt: fixture.deletedAt ?? null,
      lineItems: {
        create: fixture.lines.map((line) => ({
          sortOrder: line.sortOrder,
          name: line.name,
          category: line.category ?? 'DIRECT',
          specification: line.specification ?? null,
          unit: line.unit ?? null,
          quantity: line.quantity ?? null,
          unitPrice: line.unitPrice ?? null,
          amount: line.amount ?? null,
          workType: line.workType ?? null,
          remarks: line.remarks ?? null,
          condition: line.condition ?? null,
          classificationKey: line.classificationKey ?? null,
          quantityRowKey: line.quantityRowKey ?? null,
          isReference: line.isReference ?? false,
          referenceReason: line.referenceReason ?? null,
        })),
      },
    },
    select: { id: true, lineItems: { select: { id: true, sortOrder: true } } },
  });
  createdQuotationIds.push(quotation.id);
  return {
    id: quotation.id,
    lineIdOf: (sortOrder) => {
      const line = quotation.lineItems.find((item) => item.sortOrder === sortOrder);
      if (!line) {
        throw new Error(`並び ${sortOrder} の明細行を作れませんでした（検証の前提の誤り）`);
      }
      return line.id;
    },
  };
}

/** 操作が成功したこと（isError でない）を主張する */
function expectToolSucceeded(result: McpCallToolResult, name: string): void {
  expect(
    { name, isError: result.isError === true, body: result.content[0]?.text?.slice(0, 300) },
    `${name} が通る`
  ).toEqual({ name, isError: false, body: expect.any(String) });
}

/** 結果の文字の数（text の塊の文字の和。UTF-16 の単位） */
function resultChars(result: McpCallToolResult): number {
  return result.content.reduce(
    (sum, block) => sum + (block.text?.length ?? 0) + (block.data?.length ?? 0),
    0
  );
}

/** 同意の流れでログインしたページから、同じ利用者の画面用のアクセストークンを得る */
async function screenAuthorizationOf(page: Page): Promise<{ Authorization: string }> {
  return { Authorization: (await screenApiHeadersOf(page)).Authorization };
}

// ============================================================================
// 似た単価
// ============================================================================

/** 似た単価の候補（画面の API と操作の結果の両方の形） */
interface SimilarPriceCandidateBody {
  lineItemId: string;
  vendorName: string;
  submittedAt: string;
  projectName: string | null;
  projectId: string | null;
  receivedQuotationId: string | null;
  ledgerSourcePath: string | null;
  name: string;
  specification: string | null;
  unit: string | null;
  quantity: string | null;
  category: string;
  classificationKeyMatched: boolean;
  adoption: string;
  readingStatus: string;
  isReference: boolean;
  referenceReason: string | null;
  allocation: {
    allocationStatus: string;
    unitPrice: string | null;
    overheadAllocation: string | null;
    discountAllocation: string | null;
    appliedUnitPrice: string | null;
    allocatable: boolean;
    applicable: boolean;
    unrounded: {
      unitPrice: string;
      overheadAllocation: string;
      discountAllocation: string;
      appliedUnitPrice: string;
    } | null;
  };
  truncatedFields?: string[];
}

interface SearchSimilarPricesBody {
  candidates: SimilarPriceCandidateBody[];
  omittedCount: number;
}

/** 検索の操作を呼び、成功と結果を返す */
async function searchSimilarPrices(
  token: string,
  args: Record<string, unknown>
): Promise<SearchSimilarPricesBody> {
  const result = await mcpCallTool(token, 'search_similar_prices', args);
  expectToolSucceeded(result, `search_similar_prices ${JSON.stringify(args)}`);
  expect(resultChars(result), '結果は 15 万文字以内').toBeLessThanOrEqual(RESULT_MAX_CHARS);
  return toolResultJson<SearchSimilarPricesBody>(result);
}

/** 見積作成の画面の API（同じ利用者の画面用のトークン）で、同じ入力の候補を返す */
async function screenSimilarPrices(
  page: Page,
  headers: Readonly<Record<string, string>>,
  args: Record<string, unknown>
): Promise<{ status: number; candidates: SimilarPriceCandidateBody[] | undefined }> {
  const response = await page.request.post(`${API_BASE_URL}/api/unit-price-ledger/similar-prices`, {
    headers,
    data: args,
  });
  const body = (await response.json()) as { candidates?: SimilarPriceCandidateBody[] };
  return { status: response.status(), candidates: body.candidates };
}

/**
 * 入力の誤りを、操作の入力の検査（MCP の SDK が操作の inputSchema で行う。tasks.md 3.2 の注記）の結果として
 * 主張する。結果は isError の text の塊 1 つで、`<欄>: <理由>`（欄の無い誤りは理由だけ）を並べた文を持つ
 *
 * @param issues - 通らなかった欄と理由（`<欄>: <理由>`）の並び
 */
function expectInputRejected(
  result: McpCallToolResult,
  label: string,
  tool: string,
  issues: readonly string[]
): void {
  expect(result, `${label} は欄と理由を示すエラーを返す`).toEqual({
    content: [
      {
        type: 'text',
        text: `Input validation error: Invalid arguments for tool ${tool}: ${issues.join(', ')}`,
      },
    ],
    isError: true,
  });
}

// ============================================================================
// 受領見積書
// ============================================================================

/** 一覧の 1 件と、詳細の 1 回目の受領見積書の欄 */
interface ReceivedQuotationListItemBody {
  id: string;
  name: string;
  estimateRequestId: string | null;
  vendorName: string;
  submittedAt: string;
  quoteDiscriminator: string;
  totalAmount: number | null;
  fileSha256: string | null;
  readingStatus: string;
  readingConfirmedAt: string | null;
  readingConfirmationRoute: string | null;
}

interface ListReceivedQuotationsBody {
  receivedQuotations: ReceivedQuotationListItemBody[];
  total: number;
  nextCursor?: string;
  asOf: string;
}

type LineItemBody = Record<string, unknown> & { id: string; sortOrder: number };

interface GetReceivedQuotationBody {
  receivedQuotationId: string;
  receivedQuotation?: ReceivedQuotationListItemBody;
  sharedOriginalCount?: number;
  lineItems: LineItemBody[];
  lineItemCount: number;
  nextCursor?: string;
  asOf: string;
}

/** 画面の API の受領見積書（一覧の 1 件・詳細） */
interface ScreenQuotation {
  id: string;
  name: string;
  estimateRequestId: string | null;
  vendorName: string;
  submittedAt: string;
  quoteDiscriminator: string;
  totalAmount: number | null;
  fileSha256: string | null;
  readingStatus: string;
  readingConfirmedAt: string | null;
  readingConfirmationRoute: string | null;
  lineItems: Array<LineItemBody & { receivedQuotationId: string }>;
}

/** 画面の受領見積書を、操作の一覧の欄の形にする（見積日は YYYY-MM-DD） */
function toListFields(quotation: ScreenQuotation): ReceivedQuotationListItemBody {
  return {
    id: quotation.id,
    name: quotation.name,
    estimateRequestId: quotation.estimateRequestId,
    vendorName: quotation.vendorName,
    submittedAt: quotation.submittedAt.slice(0, 10),
    quoteDiscriminator: quotation.quoteDiscriminator,
    totalAmount: quotation.totalAmount,
    fileSha256: quotation.fileSha256,
    readingStatus: quotation.readingStatus,
    readingConfirmedAt: quotation.readingConfirmedAt,
    readingConfirmationRoute: quotation.readingConfirmationRoute,
  };
}

/** 画面の明細行を、操作の明細行の形（受領見積書の ID を除き、並び順・ID の順）にする */
function toToolLineItems(quotation: ScreenQuotation): LineItemBody[] {
  return quotation.lineItems
    .map(({ receivedQuotationId: _omitted, ...line }) => line)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

async function screenGet<T>(
  page: Page,
  headers: Readonly<Record<string, string>>,
  path: string
): Promise<{ status: number; body: T }> {
  const response = await page.request.get(`${API_BASE_URL}${path}`, { headers });
  return { status: response.status(), body: (await response.json()) as T };
}

/** 詳細の操作を呼び、成功と結果を返す */
async function getReceivedQuotation(
  token: string,
  args: { projectId: string; receivedQuotationId: string; cursor?: string }
): Promise<GetReceivedQuotationBody> {
  const result = await mcpCallTool(token, 'get_received_quotation', args);
  expectToolSucceeded(result, 'get_received_quotation');
  expect(resultChars(result), '結果は 15 万文字以内').toBeLessThanOrEqual(RESULT_MAX_CHARS);
  return toolResultJson<GetReceivedQuotationBody>(result);
}

/** 操作が存在しないデータと同じエラーで拒まれたことを主張する */
function expectNotFound(result: McpCallToolResult, label: string): void {
  expect(result.isError, `${label} はエラーを返す`).toBe(true);
  expect(toolResultJson<ConnectorToolErrorBody>(result).error, label).toEqual(NOT_FOUND_ERROR);
}

/** 16 進の小文字 64 文字の指紋 */
function fingerprint(label: string): string {
  return createHash('sha256')
    .update(`${label}-${randomBytes(8).toString('hex')}`)
    .digest('hex');
}

test.describe('connector の似た単価と受領見積書の読み取りの操作（claude-connector 9.5）', () => {
  let callbackServer: OAuthCallbackServer;

  test.beforeEach(async () => {
    callbackServer = await startOAuthCallbackServer();
  });

  test.afterEach(async () => {
    await callbackServer.close();
    const prisma = getPrismaClient();
    await cleanupOAuthArtifacts(createdUserIds, consentUids);
    await prisma.receivedQuotation.deleteMany({
      where: {
        OR: [{ id: { in: createdQuotationIds } }, { projectId: { in: createdProjectIds } }],
      },
    });
    // 見積依頼は案件の削除で消える（onDelete: Cascade）
    await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } });
    await prisma.tradingPartner.deleteMany({ where: { id: { in: createdTradingPartnerIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await prisma.role.deleteMany({ where: { id: { in: createdRoleIds } } });
    createdUserIds.length = 0;
    createdRoleIds.length = 0;
    createdProjectIds.length = 0;
    createdQuotationIds.length = 0;
    createdTradingPartnerIds.length = 0;
    consentUids.length = 0;
  });

  /**
   * @requirement claude-connector/REQ-8.1
   * @requirement claude-connector/REQ-8.2
   * @requirement claude-connector/REQ-8.3
   * @requirement claude-connector/REQ-8.4
   * @requirement claude-connector/REQ-4.3
   */
  test('似た単価は見積作成の画面の API と同じ候補・並び順・按分の内訳・範囲外の伏せ方を返し、入力の誤りは検索の前に欄つきで拒まれる', async ({
    page,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const role = await createConnectorRole([['estimate', 'update']]);
    const user = await createUser('prices', [role.name]);
    const colleague = await createUser('prices-colleague', TEST_USERS.REGULAR_USER.roles);
    const mark = randomBytes(6).toString('hex');
    // 名称の印（台帳の全体を検索するので、この試験の試料だけが候補になる）
    const queryName = `似単価${mark}`;
    const classificationKey = `K${mark}`;
    const workType = `工種${mark}`;
    const inProjectName = `E2E似単価の担当の案件_${mark}`;
    const outProjectName = `E2E似単価の担当外の案件_${mark}`;
    const inProjectId = await createProject(inProjectName, user.id);
    const outProjectId = await createProject(outProjectName, colleague.id);
    const partnerId = await createTradingPartner(`E2E似単価の取引先_${mark}`);
    const deletedRequestId = await createEstimateRequest({
      projectId: inProjectId,
      tradingPartnerId: partnerId,
      name: `E2E似単価の削除された見積依頼_${mark}`,
      deletedAt: new Date(),
    });

    // 第 1 群（分類キーの一致）：範囲内の案件。按分の基準＝直接 10,000＋産廃 2,000、諸経費 1,500、値引き -600
    const keyQuotation = await createQuotation({
      projectId: inProjectId,
      vendorName: `E2E似単価_分類キー業者_${mark}`,
      name: `E2E似単価_分類キー_${mark}`,
      submittedAt: '2026-05-01',
      adoption: 'ADOPTED',
      reading: {
        confirmedById: user.id,
        confirmedAt: new Date('2026-05-02T01:00:00Z'),
        route: 'SCREEN',
      },
      lines: [
        {
          sortOrder: 0,
          name: queryName,
          specification: 'グラスウール 25mm',
          unit: 'm',
          quantity: 3,
          amount: 10000,
          classificationKey,
          isReference: true,
          referenceReason: '範囲内の参考の理由',
        },
        {
          sortOrder: 1,
          category: 'WASTE',
          name: '発生材処分',
          unit: '式',
          quantity: 1,
          amount: 2000,
        },
        // 問い合わせと同じ名称でも、諸経費の行は候補にならない
        { sortOrder: 2, category: 'OVERHEAD', name: queryName, amount: 1500 },
        { sortOrder: 3, category: 'DISCOUNT', name: '出精値引き', amount: -600 },
      ],
    });
    // 第 2 群で一致の数が 3（工種・改修・場所）：閲覧範囲の外の案件（案件名・ID・原本の場所・参考の理由を伏せる）
    const outQuotation = await createQuotation({
      projectId: outProjectId,
      vendorName: `E2E似単価_範囲外業者_${mark}`,
      name: `E2E似単価_範囲外_${mark}`,
      submittedAt: '2026-03-01',
      constructionKind: 'RENOVATION',
      siteLocation: '東京都港区芝公園',
      lines: [
        {
          sortOrder: 0,
          name: queryName,
          unit: 'm',
          quantity: 2,
          unitPrice: 5000,
          amount: 10000,
          workType,
          isReference: true,
          referenceReason: `${outProjectName}の数量を照合`,
        },
      ],
    });
    // 第 2 群で一致の数が 1 の 3 件（工種だけ・場所だけ・改修だけ）。どれも一致の数 0 の行より古いので、
    // 条件のそれぞれが並びに効くときだけ一致の数 0 の行より前に並ぶ
    const singleMatch = async (
      label: string,
      submittedAt: string,
      fixture: {
        workType?: string;
        siteLocation?: string;
        constructionKind?: 'RENOVATION' | 'NEW_CONSTRUCTION';
      }
    ): Promise<string> => {
      const quotation = await createQuotation({
        projectId: inProjectId,
        vendorName: `E2E似単価_${label}業者_${mark}`,
        name: `E2E似単価_${label}_${mark}`,
        submittedAt,
        ...(fixture.siteLocation !== undefined ? { siteLocation: fixture.siteLocation } : {}),
        ...(fixture.constructionKind !== undefined
          ? { constructionKind: fixture.constructionKind }
          : {}),
        lines: [
          {
            sortOrder: 0,
            name: queryName,
            unit: 'm2',
            quantity: 1,
            unitPrice: 1000,
            amount: 1000,
            ...(fixture.workType !== undefined ? { workType: fixture.workType } : {}),
          },
        ],
      });
      return quotation.lineIdOf(0);
    };
    const workTypeOnlyLineId = await singleMatch('工種だけ', '2026-01-30', { workType });
    const siteOnlyLineId = await singleMatch('場所だけ', '2026-01-20', {
      siteLocation: '東京都港区芝',
      constructionKind: 'NEW_CONSTRUCTION',
    });
    const kindOnlyLineId = await singleMatch('改修だけ', '2026-01-10', {
      constructionKind: 'RENOVATION',
    });
    // 第 2 群で一致の数が 0 の 3 件は、名称が同じなので見積日の新しい順に並ぶ
    const latestQuotation = await createQuotation({
      projectId: inProjectId,
      vendorName: `E2E似単価_新しい業者_${mark}`,
      name: `E2E似単価_新しい_${mark}`,
      submittedAt: '2026-09-01',
      constructionKind: 'NEW_CONSTRUCTION',
      lines: [
        { sortOrder: 0, name: queryName, unit: 'm2', quantity: 5, unitPrice: 3000, amount: 15000 },
      ],
    });
    // 案件の無い受領見積書（台帳の案件名と原本の場所を返す）
    const ledgerProjectName = `E2E似単価の台帳の案件_${mark}`;
    const ledgerSourcePath = `E2E/似単価/${mark}/見積.pdf`;
    const ledgerQuotation = await createQuotation({
      vendorName: `E2E似単価_台帳業者_${mark}`,
      name: `E2E似単価_台帳_${mark}`,
      submittedAt: '2026-08-01',
      adoption: 'REJECTED',
      ledgerProjectName,
      ledgerSourcePath,
      lines: [
        { sortOrder: 0, name: queryName, unit: 'm2', quantity: 10, unitPrice: 2800, amount: 28000 },
      ],
    });
    // 単価・金額の無い行（単価を決められない）
    const undeterminedQuotation = await createQuotation({
      projectId: inProjectId,
      vendorName: `E2E似単価_古い業者_${mark}`,
      name: `E2E似単価_古い_${mark}`,
      submittedAt: '2026-02-01',
      lines: [{ sortOrder: 0, name: queryName, unit: 'm2', quantity: 2 }],
    });
    // 論理削除された受領見積書と、論理削除された見積依頼の配下は候補にならない
    await createQuotation({
      projectId: inProjectId,
      vendorName: `E2E似単価_削除業者_${mark}`,
      name: `E2E似単価_削除_${mark}`,
      submittedAt: '2026-10-01',
      deletedAt: new Date(),
      lines: [
        { sortOrder: 0, name: queryName, unit: 'm', quantity: 1, amount: 100, classificationKey },
      ],
    });
    await createQuotation({
      projectId: inProjectId,
      estimateRequestId: deletedRequestId,
      vendorName: `E2E似単価_削除依頼業者_${mark}`,
      name: `E2E似単価_削除依頼_${mark}`,
      submittedAt: '2026-10-02',
      lines: [
        { sortOrder: 0, name: queryName, unit: 'm', quantity: 1, amount: 100, classificationKey },
      ],
    });

    const keyLineId = keyQuotation.lineIdOf(0);
    const outLineId = outQuotation.lineIdOf(0);
    const latestLineId = latestQuotation.lineIdOf(0);
    const ledgerLineId = ledgerQuotation.lineIdOf(0);
    const undeterminedLineId = undeterminedQuotation.lineIdOf(0);

    const token = (await connectViaConsent(page, user, { recordUid })).access_token;
    const screen = await screenAuthorizationOf(page);

    // 8.1: 名称と任意の条件の組ごとに、画面の API と同じ候補と並び順
    const cases: ReadonlyArray<{
      label: string;
      args: Record<string, unknown>;
      expected: string[];
    }> = [
      {
        label: '名称・分類キー・工種・改修か新営か・場所',
        args: {
          name: queryName,
          classificationKey,
          workType,
          constructionKind: 'RENOVATION',
          siteLocation: '港区',
        },
        // 分類キーの一致 → 一致の数（3 → 1 の 3 件）→ 見積日の新しい順（一致の数 0 の 3 件）
        expected: [
          keyLineId,
          outLineId,
          workTypeOnlyLineId,
          siteOnlyLineId,
          kindOnlyLineId,
          latestLineId,
          ledgerLineId,
          undeterminedLineId,
        ],
      },
      {
        label: '名称と単位（単位の一致する行だけ）',
        args: { name: queryName, unit: 'm', classificationKey },
        expected: [keyLineId, outLineId],
      },
      {
        label: '名称だけ（前後の空白は除く）',
        args: { name: `  ${queryName}  ` },
        // 群・一致の数・近さが同じなので見積日の新しい順
        expected: [
          latestLineId,
          ledgerLineId,
          keyLineId,
          outLineId,
          undeterminedLineId,
          workTypeOnlyLineId,
          siteOnlyLineId,
          kindOnlyLineId,
        ],
      },
      {
        label: '名称と規格',
        args: { name: queryName, specification: 'グラスウール 25mm', unit: 'm' },
        // 規格まで同じ行の近さが最も高い
        expected: [keyLineId, outLineId],
      },
    ];
    const results: SimilarPriceCandidateBody[][] = [];
    for (const { label, args, expected } of cases) {
      const found = await searchSimilarPrices(token, args);
      const onScreen = await screenSimilarPrices(page, screen, args);
      expect(onScreen.status, `画面の API（${label}）`).toBe(200);
      expect(
        found.candidates.map((candidate) => candidate.lineItemId),
        `search_similar_prices の候補と並び（${label}）`
      ).toEqual(expected);
      // 候補の全ての欄（按分の内訳と丸める前の値・伏せ方を含む）が画面の API と同じ
      expect(found.candidates, `画面の API と同じ候補（${label}）`).toEqual(onScreen.candidates);
      expect(found.omittedCount, `入らなかった候補は無い（${label}）`).toBe(0);
      results.push(found.candidates);
    }
    // 全ての条件を付けた 1 つ目の組の候補（8 件）で、欄の中身を確かめる
    const fullCandidates = results[0]!;
    const byId = new Map(fullCandidates.map((candidate) => [candidate.lineItemId, candidate]));

    // 8.2: 候補ごとの欄と按分の内訳（10,000÷3 の単価、諸経費の率 1,500÷12,000、値引きの率 -600÷12,000）
    expect(byId.get(keyLineId)).toEqual({
      lineItemId: keyLineId,
      vendorName: `E2E似単価_分類キー業者_${mark}`,
      submittedAt: '2026-05-01',
      projectName: inProjectName,
      projectId: inProjectId,
      receivedQuotationId: keyQuotation.id,
      ledgerSourcePath: null,
      name: queryName,
      specification: 'グラスウール 25mm',
      unit: 'm',
      quantity: expect.stringMatching(/^3(?:\.0+)?$/),
      category: 'DIRECT',
      classificationKeyMatched: true,
      adoption: 'ADOPTED',
      readingStatus: 'CONFIRMED',
      isReference: true,
      referenceReason: '範囲内の参考の理由',
      allocation: {
        allocationStatus: 'ALLOCATED',
        unitPrice: '3333',
        overheadAllocation: '417',
        discountAllocation: '-167',
        appliedUnitPrice: '3583',
        allocatable: true,
        applicable: true,
        unrounded: {
          unitPrice: '3333.3333333333',
          overheadAllocation: '416.6666666667',
          discountAllocation: '-166.6666666667',
          appliedUnitPrice: '3583.3333333333',
        },
      },
    });
    // 単価を決められない行は、按分の金額と丸める前の値が null
    expect(byId.get(undeterminedLineId)?.allocation).toEqual({
      allocationStatus: 'UNIT_PRICE_UNDETERMINED',
      unitPrice: null,
      overheadAllocation: null,
      discountAllocation: null,
      appliedUnitPrice: null,
      allocatable: false,
      applicable: false,
      unrounded: null,
    });
    expect(byId.get(undeterminedLineId)?.readingStatus).toBe('UNCONFIRMED');

    // 8.3: 閲覧範囲の外の案件の候補は、案件名を「他案件」とし、案件・受領見積書の ID・原本の場所・参考の理由を伏せる
    expect(byId.get(outLineId)).toEqual(
      expect.objectContaining({
        lineItemId: outLineId,
        vendorName: `E2E似単価_範囲外業者_${mark}`,
        submittedAt: '2026-03-01',
        projectName: OTHER_PROJECT_NAME,
        projectId: null,
        receivedQuotationId: null,
        ledgerSourcePath: null,
        isReference: true,
        referenceReason: null,
        classificationKeyMatched: false,
      })
    );
    expect(JSON.stringify(fullCandidates), '範囲外の案件の名称と ID は結果に出ない').not.toMatch(
      new RegExp(`${outProjectName}|${outProjectId}|${outQuotation.id}`)
    );
    // 案件の無い受領見積書の候補は、台帳の案件名と原本の場所を返す
    expect(byId.get(ledgerLineId)).toEqual(
      expect.objectContaining({
        projectName: ledgerProjectName,
        projectId: null,
        receivedQuotationId: ledgerQuotation.id,
        ledgerSourcePath,
        adoption: 'REJECTED',
      })
    );

    // 8.4・4.3: 名称が空・空白だけ・上限の超過と、各欄の上限の超過は、検索の前に欄と理由で拒まれる
    const invalidCases: ReadonlyArray<{
      label: string;
      args: Record<string, unknown>;
      issues: string[];
    }> = [
      { label: '名称が空', args: { name: '' }, issues: ['name: 名称を入力してください'] },
      {
        label: '名称が空白だけ',
        args: { name: '   ' },
        issues: ['name: 名称を入力してください'],
      },
      { label: '名称が無い', args: { unit: 'm' }, issues: ['name: 名称を入力してください'] },
      {
        label: '名称が空で単位も長い（通らない欄をすべて示す）',
        args: { name: '', unit: 'あ'.repeat(51) },
        issues: ['name: 名称を入力してください', 'unit: 単位は50文字以内で入力してください'],
      },
      {
        label: '名称が 201 字',
        args: { name: `${queryName}${'あ'.repeat(201 - queryName.length)}` },
        issues: ['name: 名称は200文字以内で入力してください'],
      },
      {
        label: '規格が 201 字',
        args: { name: queryName, specification: 'あ'.repeat(201) },
        issues: ['specification: 規格は200文字以内で入力してください'],
      },
      {
        label: '単位が 51 字',
        args: { name: queryName, unit: 'あ'.repeat(51) },
        issues: ['unit: 単位は50文字以内で入力してください'],
      },
      {
        label: '分類キーが 51 字',
        args: { name: queryName, classificationKey: 'あ'.repeat(51) },
        issues: ['classificationKey: 分類キーは50文字以内で入力してください'],
      },
      {
        label: '工種が 501 字',
        args: { name: queryName, workType: 'あ'.repeat(501) },
        issues: ['workType: 工種は500文字以内で入力してください'],
      },
      {
        label: '場所が 101 字',
        args: { name: queryName, siteLocation: 'あ'.repeat(101) },
        issues: ['siteLocation: 場所は100文字以内で入力してください'],
      },
      {
        label: '改修か新営かが不正',
        args: { name: queryName, constructionKind: 'REPAIR' },
        issues: ['constructionKind: 改修／新営の区分が不正です'],
      },
    ];
    const exportsBefore = await getPrismaClient().auditLog.count({
      where: { action: 'DATA_EXPORTED', actorId: user.id },
    });
    for (const { label, args, issues } of invalidCases) {
      expectInputRejected(
        await mcpCallTool(token, 'search_similar_prices', args),
        label,
        'search_similar_prices',
        issues
      );
      // 画面の API も同じ入力を検査の誤り（400）で拒む
      expect((await screenSimilarPrices(page, screen, args)).status, `画面の API（${label}）`).toBe(
        400
      );
    }
    // 知らない欄も、欄の名前を示して拒む（画面の API は知らない欄を読み捨てるので比べない）
    expectInputRejected(
      await mcpCallTool(token, 'search_similar_prices', { name: queryName, keyword: '天井' }),
      '知らない欄',
      'search_similar_prices',
      ['知らない欄があります（keyword）。この操作が受ける欄だけを渡してください']
    );
    // 検索を行わないので、出力の記録も増えない
    expect(
      await getPrismaClient().auditLog.count({
        where: { action: 'DATA_EXPORTED', actorId: user.id },
      }),
      '入力の誤りでは出力の記録が増えない'
    ).toBe(exportsBefore);
  });

  /**
   * @requirement claude-connector/REQ-11.1
   * @requirement claude-connector/REQ-11.2
   * @requirement claude-connector/REQ-11.3
   * @requirement claude-connector/REQ-11.4
   * @requirement estimate-request/REQ-14.9
   */
  test('受領見積書の一覧と詳細は画面と同じ値を返し、論理削除と削除された見積依頼の配下は出ず、同じ指紋の件数は閲覧範囲の中だけを数え、明細行の多い詳細は続きで全件が取れる', async ({
    page,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const role = await createConnectorRole([['estimate_request', 'read']]);
    const user = await createUser('quotations', [role.name]);
    const colleague = await createUser('quotations-colleague', TEST_USERS.REGULAR_USER.roles);
    const mark = randomBytes(5).toString('hex');
    const projectId = await createProject(`E2E受領見積書の読み取り_${mark}`, user.id);
    const outsideProjectId = await createProject(`E2E受領見積書の範囲外_${mark}`, colleague.id);
    const partnerId = await createTradingPartner(`E2E受領見積書の取引先_${mark}`);
    const liveRequestId = await createEstimateRequest({
      projectId,
      tradingPartnerId: partnerId,
      name: `E2E見積依頼_${mark}`,
    });
    const deletedRequestId = await createEstimateRequest({
      projectId,
      tradingPartnerId: partnerId,
      name: `E2E削除された見積依頼_${mark}`,
      deletedAt: new Date(),
    });
    const shared = fingerprint(`shared-${mark}`);
    const confirmedAt = new Date('2026-10-06T02:03:04.000Z');

    // 見積依頼の無い受領見積書（確認済み・経路 ArchiBench）。合計は別途を除く 10,000＋(-500)
    const noRequest = await createQuotation({
      projectId,
      vendorName: `E2E業者A_${mark}`,
      name: `E2E見積依頼の無い受領見積書_${mark}`,
      submittedAt: '2026-10-05',
      fileSha256: shared,
      reading: { confirmedById: user.id, confirmedAt, route: 'ARCHIBENCH' },
      lines: [
        {
          sortOrder: 0,
          name: '天井下地',
          specification: 'LGS 19 形',
          unit: 'm2',
          quantity: 20,
          unitPrice: 500,
          amount: 10000,
          classificationKey: 'K-01',
          quantityRowKey: 'row-1',
          condition: '夜間',
        },
        { sortOrder: 1, category: 'DISCOUNT', name: '値引き', amount: -500 },
        { sortOrder: 2, category: 'EXCLUDED', name: '別途工事', amount: 50000 },
      ],
    });
    // 見積依頼の配下の受領見積書（同じ指紋・見積の区別が違う・未確認）。見積日が同じなので ID の昇順で並ぶ
    const withRequest = await createQuotation({
      projectId,
      estimateRequestId: liveRequestId,
      vendorName: `E2E業者B_${mark}`,
      name: `E2E見積依頼の受領見積書_${mark}`,
      submittedAt: '2026-10-05',
      fileSha256: shared,
      quoteDiscriminator: '別紙',
      lines: [
        { sortOrder: 0, name: '壁下地', unit: 'm2', quantity: 4, unitPrice: 250, amount: 1000 },
      ],
    });
    // 明細行の多い受領見積書（原本なし）。1 行を約 4,500 字にし、40 行で結果の上限を超える
    const longText = (label: string, index: number): string =>
      `${label}${String(index).padStart(2, '0')}${'あ'.repeat(1_500)}`;
    const manyLineCount = 40;
    const manyLines = await createQuotation({
      projectId,
      vendorName: `E2E業者C_${mark}`,
      name: `E2E明細行の多い受領見積書_${mark}`,
      submittedAt: '2026-11-01',
      lines: Array.from({ length: manyLineCount }, (_, index) => ({
        // 並び順の同点は ID で決まる（2 行ずつ同じ並び順）
        sortOrder: Math.floor(index / 2),
        name: longText('名称', index),
        specification: longText('規格', index),
        remarks: longText('備考', index),
        unit: 'm',
        quantity: index + 1,
        unitPrice: 100,
        amount: (index + 1) * 100,
      })),
    });
    // 論理削除された受領見積書と、論理削除された見積依頼の配下（同じ指紋。一覧・詳細・件数のどれにも出ない）
    const deleted = await createQuotation({
      projectId,
      vendorName: `E2E業者D_${mark}`,
      name: `E2E論理削除された受領見積書_${mark}`,
      submittedAt: '2026-10-20',
      fileSha256: shared,
      quoteDiscriminator: '削除',
      deletedAt: new Date(),
      lines: [{ sortOrder: 0, name: '削除された明細', amount: 100 }],
    });
    const underDeletedRequest = await createQuotation({
      projectId,
      estimateRequestId: deletedRequestId,
      vendorName: `E2E業者E_${mark}`,
      name: `E2E削除された見積依頼の受領見積書_${mark}`,
      submittedAt: '2026-10-21',
      fileSha256: shared,
      quoteDiscriminator: '削除依頼',
      lines: [{ sortOrder: 0, name: '削除された見積依頼の明細', amount: 100 }],
    });
    // 閲覧範囲の外の案件の同じ指紋（数えない）
    await createQuotation({
      projectId: outsideProjectId,
      vendorName: `E2E業者F_${mark}`,
      name: `E2E範囲外の受領見積書_${mark}`,
      submittedAt: '2026-10-22',
      fileSha256: shared,
      lines: [],
    });

    const token = (await connectViaConsent(page, user, { recordUid })).access_token;
    const screen = await screenAuthorizationOf(page);

    // 11.1・11.3: 一覧は見積依頼の無いものを含み、論理削除と削除された見積依頼の配下を出さない。
    // 並びは見積日の新しい順・同点は ID の昇順
    const listResult = await mcpCallTool(token, 'list_received_quotations', { projectId });
    expectToolSucceeded(listResult, 'list_received_quotations');
    expect(resultChars(listResult), '結果は 15 万文字以内').toBeLessThanOrEqual(RESULT_MAX_CHARS);
    const listed = toolResultJson<ListReceivedQuotationsBody>(listResult);
    const sameDate = [noRequest.id, withRequest.id].sort();
    expect(
      listed.receivedQuotations.map((quotation) => quotation.id),
      '一覧の受領見積書と並び'
    ).toEqual([manyLines.id, ...sameDate]);
    expect(listed.total, '一覧の総数').toBe(3);
    expect(listed.nextCursor, '一覧は 1 回で返る').toBeUndefined();
    // 画面の案件の受領見積書の一覧（見積依頼の無いものを含む）と同じ受領見積書と値
    const screenList = await screenGet<ScreenQuotation[]>(
      page,
      screen,
      `/api/projects/${projectId}/quotations?include=all`
    );
    expect(screenList.status, '画面の一覧').toBe(200);
    expect(
      [...listed.receivedQuotations].sort((a, b) => (a.id < b.id ? -1 : 1)),
      '一覧の欄は画面の一覧と同じ値'
    ).toEqual(screenList.body.map(toListFields).sort((a, b) => (a.id < b.id ? -1 : 1)));
    // 欄の値（試料のとおり）
    const listedById = new Map(listed.receivedQuotations.map((item) => [item.id, item]));
    expect(listedById.get(noRequest.id)).toEqual({
      id: noRequest.id,
      name: `E2E見積依頼の無い受領見積書_${mark}`,
      estimateRequestId: null,
      vendorName: `E2E業者A_${mark}`,
      submittedAt: '2026-10-05',
      quoteDiscriminator: '',
      totalAmount: 9500,
      fileSha256: shared,
      readingStatus: 'CONFIRMED',
      readingConfirmedAt: confirmedAt.toISOString(),
      readingConfirmationRoute: 'ARCHIBENCH',
    });
    expect(listedById.get(withRequest.id)).toEqual({
      id: withRequest.id,
      name: `E2E見積依頼の受領見積書_${mark}`,
      estimateRequestId: liveRequestId,
      vendorName: `E2E業者B_${mark}`,
      submittedAt: '2026-10-05',
      quoteDiscriminator: '別紙',
      totalAmount: 1000,
      fileSha256: shared,
      readingStatus: 'UNCONFIRMED',
      readingConfirmedAt: null,
      readingConfirmationRoute: null,
    });
    expect(listedById.get(manyLines.id)).toEqual(
      expect.objectContaining({ fileSha256: null, readingStatus: 'UNCONFIRMED' })
    );

    // 11.2・11.4: 詳細は一覧の欄・明細行・同じ指紋の件数（同じ案件の生きている自分以外。範囲外・論理削除・
    // 削除された見積依頼の配下は数えない）を返し、画面の詳細と同じ値
    for (const { quotationId, sharedCount } of [
      { quotationId: noRequest.id, sharedCount: 1 },
      { quotationId: withRequest.id, sharedCount: 1 },
    ]) {
      const detail = await getReceivedQuotation(token, {
        projectId,
        receivedQuotationId: quotationId,
      });
      const screenDetail = await screenGet<ScreenQuotation>(
        page,
        screen,
        `/api/quotations/${quotationId}`
      );
      expect(screenDetail.status, `画面の詳細（${quotationId}）`).toBe(200);
      expect(detail).toEqual({
        receivedQuotationId: quotationId,
        receivedQuotation: toListFields(screenDetail.body),
        sharedOriginalCount: sharedCount,
        lineItems: toToolLineItems(screenDetail.body),
        lineItemCount: screenDetail.body.lineItems.length,
        asOf: expect.any(String),
      });
      expect(detail.receivedQuotation, '詳細の欄は一覧の欄と同じ').toEqual(
        listedById.get(quotationId)
      );
    }
    // 明細行の中身（試料のとおり）
    const firstDetail = await getReceivedQuotation(token, {
      projectId,
      receivedQuotationId: noRequest.id,
    });
    expect(firstDetail.lineItems.map((line) => [line.sortOrder, line.name, line.category])).toEqual(
      [
        [0, '天井下地', 'DIRECT'],
        [1, '値引き', 'DISCOUNT'],
        [2, '別途工事', 'EXCLUDED'],
      ]
    );
    expect(firstDetail.lineItems[0]).toEqual(
      expect.objectContaining({
        specification: 'LGS 19 形',
        unit: 'm2',
        quantity: 20,
        unitPrice: 500,
        amount: 10000,
        classificationKey: 'K-01',
        quantityRowKey: 'row-1',
        condition: '夜間',
      })
    );
    // 原本の無い受領見積書の同じ指紋の件数は 0
    const manyFirst = await getReceivedQuotation(token, {
      projectId,
      receivedQuotationId: manyLines.id,
    });
    expect(manyFirst.sharedOriginalCount, '原本の無い受領見積書の同じ指紋の件数').toBe(0);

    // 11.2: 明細行の多い詳細は分けて返り、続きの手掛かりで残りが重なりも抜けもなく取れる。2 回目からは明細行だけ
    const screenMany = await screenGet<ScreenQuotation>(
      page,
      screen,
      `/api/quotations/${manyLines.id}`
    );
    expect(screenMany.status, '画面の詳細（明細行の多い受領見積書）').toBe(200);
    expect(manyFirst.lineItemCount).toBe(manyLineCount);
    expect(manyFirst.lineItems.length, '1 回目は全件を返さない').toBeLessThan(manyLineCount);
    expect(manyFirst.lineItems.length, '1 回目は明細行を返す').toBeGreaterThan(0);
    expect(manyFirst.nextCursor, '1 回目は続きの手掛かりを返す').toEqual(expect.any(String));
    expect(manyFirst.receivedQuotation).toEqual(listedById.get(manyLines.id));
    const collected = [...manyFirst.lineItems];
    let cursor = manyFirst.nextCursor;
    let pages = 1;
    while (cursor !== undefined) {
      expect(pages, '続きは明細行の数より少ない回数で終わる').toBeLessThan(manyLineCount);
      const next = await getReceivedQuotation(token, {
        projectId,
        receivedQuotationId: manyLines.id,
        cursor,
      });
      pages += 1;
      expect(next.receivedQuotationId).toBe(manyLines.id);
      expect(next.lineItemCount).toBe(manyLineCount);
      expect(next.lineItems.length, `${pages} 回目も明細行を返す`).toBeGreaterThan(0);
      expect(
        {
          receivedQuotation: next.receivedQuotation,
          sharedOriginalCount: next.sharedOriginalCount,
        },
        `${pages} 回目は明細行だけ`
      ).toEqual({ receivedQuotation: undefined, sharedOriginalCount: undefined });
      collected.push(...next.lineItems);
      cursor = next.nextCursor;
    }
    expect(pages, '明細行の多い詳細は 2 回以上に分かれる').toBeGreaterThanOrEqual(2);
    // 集めた明細行は、画面の詳細の明細行と同じ（並び順・ID の順で、重なりも抜けも無い）
    expect(collected, '続きで集めた明細行は画面の詳細と同じ').toEqual(
      toToolLineItems(screenMany.body)
    );

    // 11.3: 論理削除された受領見積書と、削除された見積依頼の配下の詳細は、存在しないと返る
    for (const [label, quotationId] of [
      ['論理削除された受領見積書', deleted.id],
      ['削除された見積依頼の配下', underDeletedRequest.id],
    ] as const) {
      expectNotFound(
        await mcpCallTool(token, 'get_received_quotation', {
          projectId,
          receivedQuotationId: quotationId,
        }),
        `get_received_quotation（${label}）`
      );
    }
    // 画面の詳細も、論理削除された受領見積書と削除された見積依頼の配下を出さない（estimate-request の 14.9）
    for (const [label, quotationId] of [
      ['論理削除された受領見積書', deleted.id],
      ['削除された見積依頼の配下', underDeletedRequest.id],
    ] as const) {
      const onScreen = await page.request.get(`${API_BASE_URL}/api/quotations/${quotationId}`, {
        headers: screen,
      });
      expect(onScreen.status(), `画面の詳細（${label}）`).toBe(404);
    }
  });
});
