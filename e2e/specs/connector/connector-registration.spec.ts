/**
 * @fileoverview connector の受領見積書の登録（register_received_quotation）の E2E テスト
 *
 * claude-connector タスク9.7。design.md の Testing Strategy（E2E「登録」）・ReceivedQuotationTools・
 * UploadSlotService・ReceivedQuotationService（外部アプリの監査）・監査ログの画面の外部アプリの名称（タスク8）。
 * 外部アプリのトークンは同意の画面の流れ（`connectViaConsent`）で得て、試験の環境の公開の origin
 * （frontend の nginx）を通して /mcp へ JSON-RPC を送り、原本は発行の結果の `uploadUrl` へ PUT する
 * （e2e/helpers/connector-mcp.ts）。
 *
 * Requirements coverage (claude-connector):
 * - REQ-3.2: connector の登録（書き込みの操作）の成功は、作成の監査ログに実行した利用者と外部アプリを残し、
 *   監査ログの画面に外部アプリの名称つきで並ぶ
 * - REQ-10.1: 画面の登録と同じ欄（案件・見積依頼の有無・業者名・見積日・見積の区別・見積の情報・明細行の区分・
 *   条件・換算・分類キー・数量表の行のキー・参考の印）を受けて登録する（見積依頼の配下では業者名を見積依頼から写す）
 * - REQ-10.2: 発行 → PUT → 登録の本当の経路で、アップロード先に上げたファイルが原本として添えられる
 *   （保存先のファイルの SHA-256 と、受領見積書の指紋が PUT の応答の SHA-256 と一致する）
 * - REQ-10.3: 別の案件のアップロード先・別の用途のアップロード先（DB の試料）・まだ上げていないアップロード先・
 *   使用済みのアップロード先を添えた登録は、受領見積書も原本のファイルも作らない
 * - REQ-10.4: 確認済みの登録は、確認済み・確認者は接続した利用者・確認の日時は送った値・経路は ARCHIBENCH で
 *   保存され、受領見積書の画面に「経路: ArchiBench」と確認者・確認の日時が出る
 * - REQ-10.5: 確認済みの指定の無い登録は未確認（経路なし）で保存される
 * - REQ-10.6: 確認済みの指定に日時が無い登録と、日時が受け付けた時刻より後の登録は、受領見積書を作らない
 * - REQ-10.7: 同じ案件・同じ原本の指紋・同じ見積の区別の登録は DUPLICATE_ORIGINAL と既存の受領見積書の識別子を
 *   返し、登録しない（アップロード先は上げ済みに戻り、見積の区別を変えてやり直せる）
 * - REQ-10.8: 登録の成功は、識別子・原本の指紋・読取の確認と経路・同じ指紋の件数を返す
 * - REQ-10.9: 数量表の行のキーは、前後の空白・結合文字・半角カナ・記号を含めて受け取った文字のまま、
 *   サロゲートペアを含む 1000 字（符号位置）まで保存される
 * - REQ-10.10: 数量×単価と合わない金額は送った値のまま保存される
 * - REQ-10.11: 区分「端数調整」は正・負・0 のどの金額でも保存される
 *
 * 観測の方針:
 * - ArchiTrack の応答は差し替えない。接続は同意の画面の流れでだけ作る（DB へ接続の行を書かない）
 * - 発行の操作で作れない状態（別の用途）だけを DB の試料（`createUploadSlotFixture`）で作り、受け口へ PUT して
 *   上げ済みにする（用途のほかは条件を満たす状態で拒まれることを確かめる）
 * - 保存の結果は DB の行と、backend のコンテナの中の保存先のファイルで確かめる
 * - 受領見積書の画面は、案件の受領見積書の一覧（`/projects/:id/quotations`）を接続した利用者のブラウザで開く。
 *   経路は一覧の行の読取の確認の要約で確かめる。画面は原本の指紋を文字で出さないため、指紋は画面が受け取った
 *   一覧の応答の `fileSha256` と、編集のフォームが開く原本（プレビューの URL）の内容の SHA-256 で確かめる
 * - 監査ログの画面（管理者のブラウザ）には受領見積書の作成の種別の絞り込みが無いため、新しい順の 20 件から
 *   実行者と対象（受領見積書の ID）で行を引く（tasks.md 9.3 の注記と同じ引き方）
 * - 後片付けでは、受領見積書の保存先のファイル（本体と `.meta.json`）と、仮置きのファイル（本体と `.meta.json`）を
 *   消し、コンテナの中に残っていないことを確かめる（保存先は tmpfs）
 */

import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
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
  createUploadSlotFixture,
  mcpCallTool,
  putConnectorUpload,
  removeStagedUploadFiles,
  toolResultJson,
  type ConnectorToolErrorBody,
  type McpCallToolResult,
} from '../../helpers/connector-mcp';
import {
  OAUTH_TEST_CLIENT,
  cleanupOAuthArtifacts,
  connectViaConsent,
  startOAuthCallbackServer,
  type OAuthCallbackServer,
} from '../../helpers/oauth-consent-flow';
import { TEST_USERS } from '../../helpers/test-users';
import { getTimeout } from '../../helpers/wait-helpers';

const PDF_TYPE = 'application/pdf';

const TOOL = 'register_received_quotation';

/** アップロード先が使えないときのエラー（tool-errors.ts の UPLOAD_SLOT_UNAVAILABLE と再試行しない旨） */
const UPLOAD_SLOT_UNAVAILABLE_ERROR = {
  code: 'UPLOAD_SLOT_UNAVAILABLE',
  message:
    'アップロード先が使えません（見つからない・期限切れ・使用済み・まだ受け取っていない）。新しいアップロード先を発行し、原本を送ってから指定してください。同じ入力でやり直しても結果は変わりません',
  retryable: false,
} as const;

/** 二重登録のエラーの文（tool-errors.ts の DUPLICATE_ORIGINAL と再試行しない旨） */
const DUPLICATE_ORIGINAL_MESSAGE =
  '同じ原本の受領見積書が既にこの案件に登録されています。existingId の受領見積書を確かめてください。同じ入力でやり直しても結果は変わりません';

/** 確認の日時が受け付けた時刻より後のときのエラー（サービスの ReadingConfirmedAtInvalidError を欄つきで返す） */
const FUTURE_CONFIRMED_AT_ERROR = {
  code: 'VALIDATION_FAILED',
  message:
    '入力が正しくありません。fields の欄と理由を見て、入力を直してください。同じ入力でやり直しても結果は変わりません',
  retryable: false,
  fields: [
    {
      path: 'readingConfirmation.confirmedAt',
      reason: '確認の日時が正しくありません（欠けているか、受け付けた時刻より後です）',
    },
  ],
} as const;

/** 監査ログの画面の外部アプリの欄（タスク8。許可の一覧の表示名と識別子） */
const EXTERNAL_APP_DETAIL = `外部アプリ: ${OAUTH_TEST_CLIENT.displayName}（${OAUTH_TEST_CLIENT.clientId}）`;

/** 監査ログの一覧の API */
const AUDIT_LOGS_PATH = '/api/v1/audit-logs';

/** backend のコンテナの中のローカルの保存先（docker-compose.test.yml・docker-compose.ci.yml の LOCAL_STORAGE_PATH） */
const STORAGE_DIR_IN_BACKEND = '/app/storage';

/** 仮置きの場所（UploadSlotService の stagingKeyOf の `connector-uploads/<slotId>`） */
const STAGING_DIR_IN_BACKEND = `${STORAGE_DIR_IN_BACKEND}/connector-uploads`;

/** 見積依頼の無い受領見積書の原本の格納先（ReceivedQuotationService の generateFilePath） */
const STORED_KEY_PATTERN = /^quotations\/projects\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[\w.-]+$/;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

const ROLE_NAME_PREFIX = 'e2e-connector-registration-';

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

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/** PDF の見出しと試験の印で始まる本文 */
function pdfBody(marker: string): Buffer {
  return Buffer.from(`%PDF-1.4\n%${marker}\n${randomBytes(16).toString('hex')}\n%%EOF\n`, 'latin1');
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
 * 外部アプリの接続・案件の閲覧・見積依頼の閲覧と編集の権限（create_upload_slot と register_received_quotation と、
 * 案件の受領見積書の一覧の画面の権限）を持つロールを作る（システムロールでない）
 */
async function createRegistrantRole(): Promise<{ id: string; name: string }> {
  const prisma = getPrismaClient();
  const role = await prisma.role.create({
    data: {
      name: `${ROLE_NAME_PREFIX}${uniqueSuffix()}`,
      description: 'E2E: connector の受領見積書の登録の検証',
      priority: 0,
      isSystem: false,
    },
    select: { id: true, name: true },
  });
  createdRoleIds.push(role.id);
  for (const [resource, action] of [
    ['external_app', 'connect'],
    ['project', 'read'],
    ['estimate_request', 'read'],
    ['estimate_request', 'update'],
  ] as const) {
    await prisma.rolePermission.create({
      data: { roleId: role.id, permissionId: await permissionIdOf(resource, action) },
    });
  }
  return role;
}

/** 登録する利用者（2FA 登録済み）を作る */
async function createRegistrant(): Promise<CreatedUser> {
  const role = await createRegistrantRole();
  const user = await createCustomUser({
    email: `${SESSION_USER_EMAIL_PREFIX}connector-registration-${uniqueSuffix()}@example.com`,
    password: TEST_USERS.REGULAR_USER.password,
    displayName: `connector の登録の検証 ${randomBytes(3).toString('hex')}`,
    roles: [role.name],
  });
  createdUserIds.push(user.id);
  return user;
}

/** 案件を作る（営業担当と作成者は利用者） */
async function createProject(name: string, ownerId: string): Promise<string> {
  const project = await getPrismaClient().project.create({
    data: { name, salesPersonId: ownerId, createdById: ownerId },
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

/** 未ログインのブラウザのコンテキストを開く（後始末で閉じる） */
async function openPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ timezoneId: SCREEN_TIME_ZONE });
  openedContexts.push(context);
  return context.newPage();
}

/**
 * 画面のブラウザの時間帯。画面は日時を `toLocaleDateString('ja-JP')` でブラウザの時間帯で出すので、
 * この spec のブラウザ（`test.use` の timezoneId）をこの時間帯に固定して比べる
 */
const SCREEN_TIME_ZONE = 'Asia/Tokyo';

/** 画面と同じ書式（ja-JP の年月日と時分。frontend の formatDateTime）の日時の文字を作る */
function formatAsScreen(date: Date): string {
  return date.toLocaleDateString('ja-JP', {
    timeZone: SCREEN_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// ============================================================================
// 操作
// ============================================================================

/** create_upload_slot の結果のうち使う欄（upload-tools.ts の CreateUploadSlotResult） */
interface CreateUploadSlotBody {
  slotId: string;
  uploadUrl: string;
  uploadToken: string;
}

/** register_received_quotation の成功の結果（received-quotation-tools.ts の RegisterReceivedQuotationResult） */
interface RegisterResultBody {
  receivedQuotationId: string;
  fileSha256: string | null;
  readingStatus: string;
  readingConfirmationRoute: string | null;
  sharedOriginalCount: number;
}

/** 受領見積書の原本のアップロード先を発行する */
async function issueUploadSlot(
  token: string,
  projectId: string,
  fileName: string
): Promise<CreateUploadSlotBody> {
  const result = await mcpCallTool(token, 'create_upload_slot', {
    projectId,
    purpose: RECEIVED_QUOTATION_UPLOAD_PURPOSE,
    fileName,
    contentType: PDF_TYPE,
  });
  expect(result.isError, `create_upload_slot（${fileName}）: ${result.content[0]?.text}`).not.toBe(
    true
  );
  return toolResultJson<CreateUploadSlotBody>(result);
}

/** アップロード先へ原本を PUT し、受け口が計算した SHA-256 と大きさが返ることを確かめて SHA-256 を返す */
async function uploadOriginal(
  uploadUrlOrPath: string,
  token: string,
  slotId: string,
  body: Buffer
): Promise<string> {
  const response = await putConnectorUpload(uploadUrlOrPath, {
    token,
    contentType: PDF_TYPE,
    body,
  });
  expect(response.status, `PUT（${slotId}）: ${response.body.slice(0, 300)}`).toBe(200);
  const received = JSON.parse(response.body) as { slotId: string; sha256: string; size: number };
  expect(received).toEqual({ slotId, sha256: sha256Hex(body), size: body.length });
  return received.sha256;
}

/** 登録が成功したことを主張し、結果を返す */
function expectRegistered(result: McpCallToolResult, label: string): RegisterResultBody {
  expect(result.isError, `${label}: ${result.content[0]?.text?.slice(0, 500)}`).not.toBe(true);
  expect(
    result.content.map((block) => block.type),
    `${label} は text の塊 1 つだけを返す`
  ).toEqual(['text']);
  return toolResultJson<RegisterResultBody>(result);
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

/** アップロード先の状態 */
async function slotStatus(slotId: string): Promise<string> {
  return (
    await getPrismaClient().connectorUploadSlot.findUniqueOrThrow({
      where: { id: slotId },
      select: { status: true },
    })
  ).status;
}

/** 案件の受領見積書（論理削除を含む）の ID */
async function quotationIdsOf(projectId: string): Promise<string[]> {
  return (
    await getPrismaClient().receivedQuotation.findMany({
      where: { projectId },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    })
  ).map((row) => row.id);
}

// ============================================================================
// backend のコンテナの中のファイル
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

/** backend のコンテナの中のディレクトリの配下のファイルを、並べて返す（ディレクトリが無ければ失敗する） */
function filesUnder(dir: string): string[] {
  return execFileSync('docker', ['exec', backendContainer(), 'find', dir, '-type', 'f'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter((line) => line !== '')
    .sort();
}

/** 原本の格納先のキーの、本体と `.meta.json` のパス（並べたもの） */
function storedPathsOf(key: string): string[] {
  return [`${STORAGE_DIR_IN_BACKEND}/${key}`, `${STORAGE_DIR_IN_BACKEND}/${key}.meta.json`].sort();
}

/** 見積依頼の無い受領見積書の原本の、案件ごとの格納先のディレクトリ */
function projectStorageDirOf(projectId: string): string {
  if (!UUID_PATTERN.test(projectId)) {
    throw new Error(`案件の識別子の形が違います: ${projectId}`);
  }
  return `${STORAGE_DIR_IN_BACKEND}/quotations/projects/${projectId}`;
}

/** 保存先のファイルの SHA-256 を backend のコンテナの中で求める */
function storedFileSha256(key: string): string {
  if (!STORED_KEY_PATTERN.test(key)) {
    throw new Error(`受領見積書の格納先の形が違います: ${key}`);
  }
  const output = execFileSync(
    'docker',
    ['exec', backendContainer(), 'sha256sum', '--', `${STORAGE_DIR_IN_BACKEND}/${key}`],
    { encoding: 'utf8' }
  );
  return output.split(/\s+/)[0]!;
}

/** 仮置きのファイル（本体と `.meta.json`）のパス */
function stagingPathsOf(slotIds: readonly string[]): string[] {
  return slotIds.flatMap((slotId) => {
    if (!UUID_PATTERN.test(slotId)) {
      throw new Error(`アップロード先の識別子の形が違います: ${slotId}`);
    }
    return [`${STAGING_DIR_IN_BACKEND}/${slotId}`, `${STAGING_DIR_IN_BACKEND}/${slotId}.meta.json`];
  });
}

/**
 * この spec の案件の受領見積書の保存先のファイル（本体と `.meta.json`）を消し、受領見積書ごとと案件ごとの
 * ディレクトリを rmdir する（空でなければ失敗する）。そのあと、どの案件の格納先も残っていないことを確かめる
 */
async function removeStoredQuotationFiles(projectIds: readonly string[]): Promise<void> {
  if (projectIds.length === 0) return;
  const rows = await getPrismaClient().receivedQuotation.findMany({
    where: { projectId: { in: [...projectIds] }, filePath: { not: null } },
    select: { filePath: true },
  });
  const keys = rows.map((row) => row.filePath!);
  for (const key of keys) {
    if (!STORED_KEY_PATTERN.test(key)) {
      throw new Error(`受領見積書の格納先の形が違います: ${key}`);
    }
  }
  const container = backendContainer();
  if (keys.length > 0) {
    const files = keys.flatMap((key) => [
      `${STORAGE_DIR_IN_BACKEND}/${key}`,
      `${STORAGE_DIR_IN_BACKEND}/${key}.meta.json`,
    ]);
    const quotationDirs = [
      ...new Set(keys.map((key) => `${STORAGE_DIR_IN_BACKEND}/${key.replace(/\/[^/]+$/, '')}`)),
    ];
    const projectDirs = [
      ...new Set(quotationDirs.map((dir) => dir.replace(/\/[0-9a-f-]{36}$/, ''))),
    ];
    execFileSync('docker', ['exec', container, 'rm', '-f', '--', ...files]);
    execFileSync('docker', ['exec', container, 'rmdir', '--', ...quotationDirs, ...projectDirs]);
    // 上の共有の階層（quotations/projects と quotations）は、空になったときだけ消す（他の試験のファイルは残す）
    execFileSync('docker', [
      'exec',
      container,
      'rmdir',
      '--ignore-fail-on-non-empty',
      '--',
      `${STORAGE_DIR_IN_BACKEND}/quotations/projects`,
      `${STORAGE_DIR_IN_BACKEND}/quotations`,
    ]);
  }
  expect(
    existingPathsInBackend(projectIds.map(projectStorageDirOf)),
    '後片付け: 受領見積書の保存先のファイルとディレクトリが残らない'
  ).toEqual([]);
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

test.describe('connector の受領見積書の登録（claude-connector 9.7）', () => {
  test.use({ timezoneId: SCREEN_TIME_ZONE });

  let callbackServer: OAuthCallbackServer;

  test.beforeEach(async () => {
    callbackServer = await startOAuthCallbackServer();
  });

  test.afterEach(async () => {
    try {
      await Promise.all(openedContexts.map((context) => context.close()));
      await callbackServer.close();
      // ファイルは DB の行から引くので、行の片付けより先に消す
      await removeStoredQuotationFiles(createdProjectIds);
      await removeUploadSlotsOf(createdUserIds);
    } finally {
      // ファイルの片付けが失敗しても、DB の片付けは必ず行う（失敗はそのまま試験の失敗として残る）
      openedContexts.length = 0;
      const prisma = getPrismaClient();
      await prisma.connectorUploadSlot.deleteMany({ where: { userId: { in: createdUserIds } } });
      await cleanupOAuthArtifacts(createdUserIds, consentUids);
      await prisma.receivedQuotation.deleteMany({
        where: { projectId: { in: createdProjectIds } },
      });
      // 見積依頼は案件の削除で消える（onDelete: Cascade）
      await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } });
      await prisma.tradingPartner.deleteMany({ where: { id: { in: createdTradingPartnerIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      await prisma.role.deleteMany({ where: { id: { in: createdRoleIds } } });
      createdUserIds.length = 0;
      createdRoleIds.length = 0;
      createdProjectIds.length = 0;
      createdTradingPartnerIds.length = 0;
      consentUids.length = 0;
    }
  });

  /**
   * @requirement claude-connector/REQ-10.2
   * @requirement claude-connector/REQ-10.4
   * @requirement claude-connector/REQ-10.7
   * @requirement claude-connector/REQ-10.8
   * @requirement claude-connector/REQ-3.2
   */
  test('発行・PUT・登録の経路で原本つきの確認済みの受領見積書ができ、二重登録は既存の識別子を返し、画面に経路 ArchiBench と原本の指紋が出て、作成の監査ログに外部アプリの名称が出る', async ({
    page,
    browser,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const prisma = getPrismaClient();
    const user = await createRegistrant();
    const mark = randomBytes(5).toString('hex');
    const projectId = await createProject(`${mark}-registration-project`, user.id);

    const token = (await connectViaConsent(page, user, { grantWrite: true, recordUid }))
      .access_token;

    // 10.2: 発行 → 公開の origin の受け口へ PUT（受け口が SHA-256 を計算して返す）
    const original = pdfBody(`e2e-connector-registration-${mark}`);
    const slot = await issueUploadSlot(token, projectId, 'vendor-quote.pdf');
    const uploadedSha256 = await uploadOriginal(
      slot.uploadUrl,
      slot.uploadToken,
      slot.slotId,
      original
    );
    expect(uploadedSha256).toMatch(SHA256_PATTERN);

    // 10.4: 確認済みの登録（確認の日時は時差つきで送る。Claude が利用者の確認の時刻を渡す形）
    const confirmedAt = new Date(Date.now() - 2 * 60 * 1000);
    confirmedAt.setMilliseconds(0);
    const confirmedAtText = `${new Date(confirmedAt.getTime() + 9 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 19)}+09:00`;
    const registerArgs = (uploadSlotId: string, quoteDiscriminator?: string) => ({
      projectId,
      name: `${mark} 原本つきの見積`,
      submittedAt: '2026-11-01T00:00:00.000Z',
      vendorName: `${mark} 業者`,
      ...(quoteDiscriminator !== undefined ? { quoteDiscriminator } : {}),
      lineItems: [{ sortOrder: 0, name: '内装解体', quantity: 2, unitPrice: 5000, amount: 10000 }],
      uploadSlotId,
      readingConfirmation: { confirmedAt: confirmedAtText },
    });
    const first = expectRegistered(
      await mcpCallTool(token, TOOL, registerArgs(slot.slotId)),
      '確認済みの原本つきの登録'
    );
    // 10.8: 識別子・原本の指紋（PUT の応答の SHA-256）・読取の確認と経路・同じ指紋の件数を返す
    expect(first).toEqual({
      receivedQuotationId: expect.stringMatching(UUID_PATTERN),
      fileSha256: uploadedSha256,
      readingStatus: 'CONFIRMED',
      readingConfirmationRoute: 'ARCHIBENCH',
      sharedOriginalCount: 0,
    });
    const saved = await prisma.receivedQuotation.findUniqueOrThrow({
      where: { id: first.receivedQuotationId },
      select: {
        projectId: true,
        estimateRequestId: true,
        vendorName: true,
        fileName: true,
        fileMimeType: true,
        fileSize: true,
        fileSha256: true,
        filePath: true,
        readingStatus: true,
        readingConfirmedById: true,
        readingConfirmedAt: true,
        readingConfirmationRoute: true,
      },
    });
    // 10.4: 確認者は接続した利用者、確認の日時は送った値、経路は ARCHIBENCH
    expect({ ...saved, filePath: undefined, readingConfirmedAt: undefined }).toEqual({
      projectId,
      estimateRequestId: null,
      vendorName: `${mark} 業者`,
      fileName: 'vendor-quote.pdf',
      fileMimeType: PDF_TYPE,
      fileSize: original.length,
      fileSha256: uploadedSha256,
      filePath: undefined,
      readingStatus: 'CONFIRMED',
      readingConfirmedById: user.id,
      readingConfirmedAt: undefined,
      readingConfirmationRoute: 'ARCHIBENCH',
    });
    expect(saved.readingConfirmedAt?.getTime(), '確認の日時は送った値').toBe(confirmedAt.getTime());
    // 10.2: 原本は格納先に保存され、その内容の SHA-256 は PUT の応答と同じ。アップロード先は使用済みになり仮置きは消える
    expect(saved.filePath).toMatch(STORED_KEY_PATTERN);
    expect(storedFileSha256(saved.filePath!), '保存した原本の内容').toBe(uploadedSha256);
    expect(await slotStatus(slot.slotId)).toBe('CONSUMED');
    expect(existingPathsInBackend(stagingPathsOf([slot.slotId])), '使った仮置きは消える').toEqual(
      []
    );

    // 10.7: 同じ原本（同じ内容のファイル）を別のアップロード先で上げ、同じ見積の区別で登録すると、
    // 既存の受領見積書の識別子つきで拒まれ、受領見積書も原本のファイルも増えない
    const again = await issueUploadSlot(token, projectId, 'vendor-quote-again.pdf');
    expect(await uploadOriginal(again.uploadUrl, again.uploadToken, again.slotId, original)).toBe(
      uploadedSha256
    );
    expectToolError(
      await mcpCallTool(token, TOOL, registerArgs(again.slotId)),
      {
        code: 'DUPLICATE_ORIGINAL',
        message: DUPLICATE_ORIGINAL_MESSAGE,
        retryable: false,
        existingId: first.receivedQuotationId,
      },
      '同じ原本・同じ見積の区別の登録'
    );
    expect(await quotationIdsOf(projectId), '二重登録は受領見積書を作らない').toEqual([
      first.receivedQuotationId,
    ]);
    expect(
      filesUnder(projectStorageDirOf(projectId)),
      '二重登録は原本のファイルを保存しない（格納先は 1 件目の原本の本体と .meta.json だけ）'
    ).toEqual(storedPathsOf(saved.filePath!));
    // 拒まれた登録のアップロード先は上げ済みに戻り、見積の区別を変えてやり直せる。同じ指紋の件数は 1
    expect(await slotStatus(again.slotId)).toBe('UPLOADED');
    const second = expectRegistered(
      await mcpCallTool(token, TOOL, registerArgs(again.slotId, '第2案')),
      '見積の区別を変えた登録'
    );
    expect(second).toEqual({
      receivedQuotationId: expect.stringMatching(UUID_PATTERN),
      fileSha256: uploadedSha256,
      readingStatus: 'CONFIRMED',
      readingConfirmationRoute: 'ARCHIBENCH',
      sharedOriginalCount: 1,
    });
    expect(await quotationIdsOf(projectId)).toEqual([
      first.receivedQuotationId,
      second.receivedQuotationId,
    ]);

    // 10.4: 受領見積書の画面（案件の受領見積書の一覧）に、確認者・確認の日時・経路「ArchiBench」が出る。
    // 原本の指紋は、画面が受け取った一覧の応答と、編集のフォームが開く原本の内容で確かめる
    const listed = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/api/projects/${projectId}/quotations`,
      { timeout: getTimeout(30000) }
    );
    await page.goto(`/projects/${projectId}/quotations`);
    const listResponse = await listed;
    expect(listResponse.status()).toBe(200);
    const listBody = (await listResponse.json()) as Array<{
      id: string;
      fileSha256: string | null;
      readingConfirmationRoute: string | null;
    }>;
    expect(
      listBody
        .map((q) => ({
          id: q.id,
          fileSha256: q.fileSha256,
          readingConfirmationRoute: q.readingConfirmationRoute,
        }))
        .sort((a, b) => a.id.localeCompare(b.id))
    ).toEqual(
      [first.receivedQuotationId, second.receivedQuotationId]
        .map((id) => ({ id, fileSha256: uploadedSha256, readingConfirmationRoute: 'ARCHIBENCH' }))
        .sort((a, b) => a.id.localeCompare(b.id))
    );
    await expect(page.getByTestId('project-received-quotation-list-page')).toBeVisible({
      timeout: getTimeout(15000),
    });
    const row = page.getByTestId(`project-quotation-row-${first.receivedQuotationId}`);
    await expect(row.getByTestId('received-quotation-reading-status')).toHaveText('読取: 確認済み');
    await expect(row.getByTestId('received-quotation-reading-confirmation')).toHaveText(
      `確認者: ${user.displayName}　確認日時: ${formatAsScreen(confirmedAt)}　経路: ArchiBench`
    );

    const preview = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/api/quotations/${first.receivedQuotationId}/preview`,
      { timeout: getTimeout(30000) }
    );
    await row.getByRole('button', { name: `${mark} 原本つきの見積を編集`, exact: true }).click();
    await expect(page.getByRole('heading', { name: '受領見積書の編集' })).toBeVisible({
      timeout: getTimeout(10000),
    });
    await expect(page.getByText('vendor-quote.pdf', { exact: true })).toBeVisible();
    const previewResponse = await preview;
    expect(previewResponse.status()).toBe(200);
    const previewUrl = ((await previewResponse.json()) as { url: string }).url;
    const previewed = await fetch(previewUrl, { redirect: 'error' });
    expect(previewed.status, '画面が開く原本').toBe(200);
    expect(
      sha256Hex(Buffer.from(await previewed.arrayBuffer())),
      '画面が開く原本の指紋は PUT の応答の SHA-256'
    ).toBe(uploadedSha256);

    // 3.2: 作成の監査ログは、実行者が接続した利用者で、外部アプリを metadata に残す
    const created = await prisma.auditLog.findMany({
      where: {
        action: 'RECEIVED_QUOTATION_CREATED',
        targetId: { in: [first.receivedQuotationId, second.receivedQuotationId] },
      },
      select: { actorId: true, targetId: true, metadata: true },
    });
    expect(created.sort((a, b) => (a.targetId ?? '').localeCompare(b.targetId ?? ''))).toEqual(
      [first.receivedQuotationId, second.receivedQuotationId]
        .sort((a, b) => a.localeCompare(b))
        .map((targetId) => ({
          actorId: user.id,
          targetId,
          metadata: { source: 'claude_connector', externalClientId: OAUTH_TEST_CLIENT.clientId },
        }))
    );

    // 3.2: 監査ログの画面（管理者）で、作成の記録が実行者・対象・外部アプリの名称つきで並ぶ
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
    const createdRow = adminPage
      .getByRole('table')
      .locator('tbody tr')
      .filter({ has: adminPage.getByRole('cell', { name: user.email, exact: true }) })
      .filter({
        has: adminPage.getByRole('cell', { name: first.receivedQuotationId, exact: true }),
      });
    await expect(createdRow, '受領見積書の作成の行').toHaveCount(1);
    const cells = createdRow.getByRole('cell');
    await expect(cells.nth(4).getByText(EXTERNAL_APP_DETAIL, { exact: true })).toBeVisible();
    await expect(cells.nth(4).getByText(/^外部アプリ: /)).toHaveCount(1);
    await expect(cells.nth(4)).toContainText('"readingConfirmationRoute":"ARCHIBENCH"');
  });

  /**
   * @requirement claude-connector/REQ-10.1
   * @requirement claude-connector/REQ-10.5
   * @requirement claude-connector/REQ-10.6
   * @requirement claude-connector/REQ-10.9
   * @requirement claude-connector/REQ-10.10
   * @requirement claude-connector/REQ-10.11
   */
  test('画面と同じ欄の未確認の登録で、行のキーは字のまま・金額は送った値のまま・端数調整は正負 0 で保存され、確認の日時の未来と欠けは拒まれる', async ({
    page,
  }) => {
    test.setTimeout(getTimeout(180_000));
    const prisma = getPrismaClient();
    const user = await createRegistrant();
    const mark = randomBytes(5).toString('hex');
    const projectId = await createProject(`${mark}-registration-fields`, user.id);
    const partner = await prisma.tradingPartner.create({
      data: {
        name: `${mark} 協力業者`,
        nameKana: 'イーツーイーキョウリョクギョウシャ',
        address: '東京都千代田区1-1-1',
      },
      select: { id: true, name: true },
    });
    createdTradingPartnerIds.push(partner.id);
    const estimateRequest = await prisma.estimateRequest.create({
      data: { projectId, tradingPartnerId: partner.id, name: `${mark} 見積依頼` },
      select: { id: true },
    });

    const token = (await connectViaConsent(page, user, { grantWrite: true, recordUid }))
      .access_token;

    // 10.9: 前後の空白・結合文字（か＋濁点）・半角カナ・記号・タブを含むキーと、サロゲートペアを含む 1000 字のキー
    const rawKey = '  IFC:2O2Fr$t4X7Zf8NOew3FLOH#壁/W-1 ｶﾀｶﾅ が\t末尾  ';
    const longKey = `${'𠮷'.repeat(10)}${'k'.repeat(990)}`;
    expect(Array.from(longKey), '長いキーは 1000 字（符号位置）').toHaveLength(1000);
    expect(longKey.length, '長いキーは UTF-16 では 1000 を超える').toBe(1010);

    const fields = {
      projectId,
      estimateRequestId: estimateRequest.id,
      name: `${mark} 全欄の見積`,
      submittedAt: '2026-10-15T00:00:00.000Z',
      netAmount: 1150000,
      quoteNumber: 'Q-2026-001',
      overallConditions: '搬入は夜間',
      siteLocation: '東京都港区',
      constructionKind: 'RENOVATION',
      useType: '事務所',
      constructionPrice: 1200000,
      workConditions: '休日作業あり',
      distanceKm: 12.5,
      adoption: 'ADOPTED',
      confirmedAmount: 1100000,
      quoteDiscriminator: '第1案',
      lineItems: [
        {
          sortOrder: 0,
          name: '壁の撤去',
          customCategory: '解体',
          workType: '内装',
          specification: 'LGS 下地',
          unit: 'm2',
          // 10.10: 数量×単価（3 × 1,000 = 3,000）と合わない金額
          quantity: 3,
          unitPrice: 1000,
          amount: 2500,
          remarks: '端部は手壊し',
          category: 'DIRECT',
          condition: '養生込み',
          conversion: { quantity: 1.5, unit: '人工', unitPrice: 25000, basis: '歩掛り' },
          classificationKey: 'A-01',
          quantityRowKey: rawKey,
          isReference: true,
          referenceReason: '過去の単価',
        },
        // 10.11: 端数調整は正・負・0 のどれでも受ける
        { sortOrder: 1, name: '端数調整（正）', category: 'ROUNDING', amount: 7 },
        { sortOrder: 2, name: '端数調整（負）', category: 'ROUNDING', amount: -13 },
        { sortOrder: 3, name: '端数調整（0）', category: 'ROUNDING', amount: 0 },
        {
          sortOrder: 4,
          name: '長いキーの行',
          quantity: 1,
          unitPrice: 100,
          quantityRowKey: longKey,
        },
      ],
    };

    // 10.5: 確認済みの指定が無い登録は未確認・経路なし。原本の無い登録の指紋は null
    const registered = expectRegistered(
      await mcpCallTool(token, TOOL, fields),
      '画面と同じ欄の未確認の登録'
    );
    expect(registered).toEqual({
      receivedQuotationId: expect.stringMatching(UUID_PATTERN),
      fileSha256: null,
      readingStatus: 'UNCONFIRMED',
      readingConfirmationRoute: null,
      sharedOriginalCount: 0,
    });

    const saved = await prisma.receivedQuotation.findUniqueOrThrow({
      where: { id: registered.receivedQuotationId },
      include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
    });
    // 10.1: 見積依頼の配下に登録され、業者名と取引先は見積依頼から写り、見積の情報は送った値で保存される
    expect({
      projectId: saved.projectId,
      estimateRequestId: saved.estimateRequestId,
      vendorName: saved.vendorName,
      tradingPartnerId: saved.tradingPartnerId,
      name: saved.name,
      submittedAt: saved.submittedAt.toISOString(),
      netAmount: saved.netAmount?.toString(),
      quoteNumber: saved.quoteNumber,
      overallConditions: saved.overallConditions,
      siteLocation: saved.siteLocation,
      constructionKind: saved.constructionKind,
      useType: saved.useType,
      constructionPrice: saved.constructionPrice?.toString(),
      workConditions: saved.workConditions,
      distanceKm: saved.distanceKm?.toString(),
      adoption: saved.adoption,
      confirmedAmount: saved.confirmedAmount?.toString(),
      quoteDiscriminator: saved.quoteDiscriminator,
      filePath: saved.filePath,
      fileSha256: saved.fileSha256,
      readingStatus: saved.readingStatus,
      readingConfirmedById: saved.readingConfirmedById,
      readingConfirmedAt: saved.readingConfirmedAt,
      readingConfirmationRoute: saved.readingConfirmationRoute,
    }).toEqual({
      projectId,
      estimateRequestId: estimateRequest.id,
      vendorName: partner.name,
      tradingPartnerId: partner.id,
      name: `${mark} 全欄の見積`,
      submittedAt: '2026-10-15T00:00:00.000Z',
      netAmount: '1150000',
      quoteNumber: 'Q-2026-001',
      overallConditions: '搬入は夜間',
      siteLocation: '東京都港区',
      constructionKind: 'RENOVATION',
      useType: '事務所',
      constructionPrice: '1200000',
      workConditions: '休日作業あり',
      distanceKm: '12.5',
      adoption: 'ADOPTED',
      confirmedAmount: '1100000',
      quoteDiscriminator: '第1案',
      filePath: null,
      fileSha256: null,
      readingStatus: 'UNCONFIRMED',
      readingConfirmedById: null,
      readingConfirmedAt: null,
      readingConfirmationRoute: null,
    });
    expect(
      saved.lineItems.map((line) => ({
        sortOrder: line.sortOrder,
        name: line.name,
        customCategory: line.customCategory,
        workType: line.workType,
        specification: line.specification,
        unit: line.unit,
        quantity: line.quantity?.toString() ?? null,
        unitPrice: line.unitPrice?.toString() ?? null,
        amount: line.amount?.toString() ?? null,
        remarks: line.remarks,
        category: line.category,
        condition: line.condition,
        conversion: [
          line.conversionQuantity?.toString() ?? null,
          line.conversionUnit,
          line.conversionUnitPrice?.toString() ?? null,
          line.conversionBasis,
        ],
        classificationKey: line.classificationKey,
        quantityRowKey: line.quantityRowKey,
        isReference: line.isReference,
        referenceReason: line.referenceReason,
      }))
    ).toEqual([
      {
        sortOrder: 0,
        name: '壁の撤去',
        customCategory: '解体',
        workType: '内装',
        specification: 'LGS 下地',
        unit: 'm2',
        quantity: '3',
        unitPrice: '1000',
        amount: '2500',
        remarks: '端部は手壊し',
        category: 'DIRECT',
        condition: '養生込み',
        conversion: ['1.5', '人工', '25000', '歩掛り'],
        classificationKey: 'A-01',
        quantityRowKey: rawKey,
        isReference: true,
        referenceReason: '過去の単価',
      },
      ...[
        ['端数調整（正）', '7'],
        ['端数調整（負）', '-13'],
        ['端数調整（0）', '0'],
      ].map(([name, amount], index) => ({
        sortOrder: index + 1,
        name,
        customCategory: null,
        workType: null,
        specification: null,
        unit: null,
        quantity: null,
        unitPrice: null,
        amount,
        remarks: null,
        category: 'ROUNDING',
        condition: null,
        conversion: [null, null, null, null],
        classificationKey: null,
        quantityRowKey: null,
        isReference: false,
        referenceReason: null,
      })),
      {
        sortOrder: 4,
        name: '長いキーの行',
        customCategory: null,
        workType: null,
        specification: null,
        unit: null,
        quantity: '1',
        unitPrice: '100',
        // 金額を省くと数量×単価で求める（画面の登録と同じ）
        amount: '100',
        remarks: null,
        category: 'DIRECT',
        condition: null,
        conversion: [null, null, null, null],
        classificationKey: null,
        quantityRowKey: longKey,
        isReference: false,
        referenceReason: null,
      },
    ]);
    // 10.9: 字のまま（正規化しない）。結合文字は合成済みの「が」にならない
    expect(saved.lineItems[0]!.quantityRowKey).not.toBe(rawKey.normalize('NFC'));

    // 10.6: 確認の日時が受け付けた時刻より後の登録と、確認済みの指定に日時が無い登録は、受領見積書を作らない
    const projectLevel = {
      projectId,
      name: `${mark} 確認の日時の誤り`,
      submittedAt: '2026-10-16T00:00:00.000Z',
      vendorName: `${mark} 業者`,
      lineItems: [{ sortOrder: 0, name: '行', amount: 100 }],
    };
    expectToolError(
      await mcpCallTool(token, TOOL, {
        ...projectLevel,
        readingConfirmation: { confirmedAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() },
      }),
      FUTURE_CONFIRMED_AT_ERROR,
      '確認の日時が受け付けた時刻より後の登録'
    );
    expect(
      await mcpCallTool(token, TOOL, { ...projectLevel, readingConfirmation: {} }),
      '確認の日時が無い登録'
    ).toEqual({
      content: [
        {
          type: 'text',
          text: `Input validation error: Invalid arguments for tool ${TOOL}: readingConfirmation.confirmedAt: 確認の日時は ISO 8601 の日時（例 2026-11-28T09:00:00+09:00）で指定してください`,
        },
      ],
      isError: true,
    });
    expect(await quotationIdsOf(projectId), '誤った確認の日時の登録は受領見積書を作らない').toEqual(
      [registered.receivedQuotationId]
    );
  });

  /**
   * @requirement claude-connector/REQ-10.3
   */
  test('別の案件・別の用途・まだ上げていない・使用済みのアップロード先を添えた登録は拒まれ、受領見積書も原本のファイルもできない', async ({
    page,
  }) => {
    test.setTimeout(getTimeout(180_000));
    const prisma = getPrismaClient();
    const user = await createRegistrant();
    const mark = randomBytes(5).toString('hex');
    const projectId = await createProject(`${mark}-registration-slots`, user.id);
    const otherProjectId = await createProject(`${mark}-registration-other`, user.id);

    const token = (await connectViaConsent(page, user, { grantWrite: true, recordUid }))
      .access_token;

    const registerArgs = (targetProjectId: string, uploadSlotId: string, label: string) => ({
      projectId: targetProjectId,
      name: `${mark} ${label}`,
      submittedAt: '2026-11-01T00:00:00.000Z',
      vendorName: `${mark} 業者`,
      quoteDiscriminator: label,
      uploadSlotId,
    });

    // 別の案件：案件 A で発行して上げたアップロード先を、利用者の閲覧範囲の中の案件 B の登録に添える
    const forA = await issueUploadSlot(token, projectId, 'for-a.pdf');
    await uploadOriginal(forA.uploadUrl, forA.uploadToken, forA.slotId, pdfBody(`${mark}-a`));
    expectToolError(
      await mcpCallTool(token, TOOL, registerArgs(otherProjectId, forA.slotId, '別の案件')),
      UPLOAD_SLOT_UNAVAILABLE_ERROR,
      '別の案件のアップロード先の登録'
    );

    // 別の用途：同じ利用者・同じ外部アプリ・同じ案件で、用途だけが違うアップロード先（DB の試料）に上げて添える
    const otherPurpose = await createUploadSlotFixture({
      userId: user.id,
      projectId,
      purpose: 'site_survey_photo_original',
      fileName: 'other-purpose.pdf',
      contentType: PDF_TYPE,
    });
    await uploadOriginal(
      otherPurpose.path,
      otherPurpose.token,
      otherPurpose.slotId,
      pdfBody(`${mark}-purpose`)
    );
    expectToolError(
      await mcpCallTool(token, TOOL, registerArgs(projectId, otherPurpose.slotId, '別の用途')),
      UPLOAD_SLOT_UNAVAILABLE_ERROR,
      '別の用途のアップロード先の登録'
    );

    // まだ上げていない：発行しただけのアップロード先
    const notUploaded = await issueUploadSlot(token, projectId, 'not-uploaded.pdf');
    expectToolError(
      await mcpCallTool(token, TOOL, registerArgs(projectId, notUploaded.slotId, '未送信')),
      UPLOAD_SLOT_UNAVAILABLE_ERROR,
      'まだ上げていないアップロード先の登録'
    );

    // ここまでの拒否は受領見積書も原本のファイルも作らない
    expect(await quotationIdsOf(projectId)).toEqual([]);
    expect(await quotationIdsOf(otherProjectId)).toEqual([]);
    expect(
      existingPathsInBackend([projectStorageDirOf(projectId), projectStorageDirOf(otherProjectId)]),
      '拒まれた登録は原本のファイルを保存しない'
    ).toEqual([]);
    // 拒まれたアップロード先は、使用中・使用済みにならない（上げたものは上げ済みのまま、仮置きも残る）
    expect({
      forA: await slotStatus(forA.slotId),
      otherPurpose: await slotStatus(otherPurpose.slotId),
      notUploaded: await slotStatus(notUploaded.slotId),
    }).toEqual({ forA: 'UPLOADED', otherPurpose: 'UPLOADED', notUploaded: 'ISSUED' });
    const stagedBodies = stagingPathsOf([forA.slotId, otherPurpose.slotId]).filter(
      (path) => !path.endsWith('.meta.json')
    );
    expect(existingPathsInBackend(stagedBodies), '拒まれた登録の仮置きは残る').toEqual(
      stagedBodies
    );

    // 使用済み：案件 A のアップロード先は案件 A の登録には使え、そのあとの 2 度目の登録（見積の区別を変えて
    // 二重登録にならないようにする）は拒まれる
    const used = expectRegistered(
      await mcpCallTool(token, TOOL, registerArgs(projectId, forA.slotId, '1 度目')),
      '案件 A のアップロード先の 1 度目の登録'
    );
    expect(await slotStatus(forA.slotId)).toBe('CONSUMED');
    expectToolError(
      await mcpCallTool(token, TOOL, registerArgs(projectId, forA.slotId, '2 度目')),
      UPLOAD_SLOT_UNAVAILABLE_ERROR,
      '使用済みのアップロード先の登録'
    );
    expect(await quotationIdsOf(projectId), '使用済みの登録は受領見積書を作らない').toEqual([
      used.receivedQuotationId,
    ]);
    const storedKeys = (
      await prisma.receivedQuotation.findMany({
        where: { projectId: { in: [projectId, otherProjectId] }, filePath: { not: null } },
        select: { filePath: true },
      })
    ).map((row) => row.filePath!);
    expect(storedKeys, '原本のファイルは 1 度目の登録のものだけ').toHaveLength(1);
    expect(
      filesUnder(projectStorageDirOf(projectId)),
      '案件 A の格納先には 1 度目の原本（本体と .meta.json）だけがある'
    ).toEqual(storedPathsOf(storedKeys[0]!));
  });
});
