/**
 * @fileoverview connector の現場調査と写真の操作（list_site_surveys・get_site_survey・get_survey_photos・
 * get_survey_photo_original_urls）と、原寸の URL の発行の記録の E2E テスト
 *
 * claude-connector タスク9.4。design.md の Testing Strategy（E2E「現場調査と写真」）・SiteSurveyTools・
 * PhotoRenderer・AnnotationSummary・ResultBudget・監査ログの画面の外部アプリの名称（タスク8）。
 * 外部アプリのトークンは同意の画面の流れ（`connectViaConsent`）で得て、試験の環境の公開の origin
 * （frontend の nginx）を通して /mcp へ JSON-RPC を送る（e2e/helpers/connector-mcp.ts）。
 *
 * Requirements coverage (claude-connector):
 * - REQ-2.5: 指定した親（案件・現場調査）と、指定したデータの実際の親が食い違うと、存在しないデータと同じエラーを返す
 *   （詳細・写真・原寸の URL のそれぞれで確かめる。写真と URL は 1 枚でも食い違えば全体を拒み、画像も URL も返さない）
 * - REQ-3.3: 期限付きの URL の発行は、発行した利用者・外部アプリ・対象とともに記録され、URL そのものは記録されない。
 *   記録は監査ログの画面に、発行した利用者・外部アプリの名称・期限（種別で決まる 900 秒）つきで並ぶ
 * - REQ-4.1: どの操作の結果も 15 万文字以内（text の塊の文字と画像の base64 の文字の和。UTF-16 の単位）
 * - REQ-4.2: 一度に返せない詳細（写真の多い調査）と原寸の URL は分けて返り、続きの手掛かり（nextCursor）で残りが取れる
 * - REQ-6.1: 案件の現場調査の一覧は、現場調査ごとに名称・調査日・写真の枚数を返す（論理削除は出ない）
 * - REQ-6.2: 現場調査の詳細は、調査の情報と、写真ごとの識別子・並び順・コメントを返す
 * - REQ-6.3: 写真は、注釈付きの縮小画像があればそれを、無ければ原画像を縮小した画像を返す
 * - REQ-6.4: 写真（詳細とまとめ取り）は、注釈の内容（種類・文字・寸法の値）を文字で返す
 * - REQ-6.5: 写真は、返した画像が注釈付きか注釈なしかを結果に示す（annotated）
 * - REQ-7.1: 写真の原寸の取得は、原画像を取り出せる期限付きの URL を返す（URL から取り出した画像のバイト列は原本と同じ）
 * - REQ-7.2: 期限付きの URL の期限は 900 秒と結果に示される
 * - REQ-7.4: 期限付きの URL は閲覧範囲の中の写真にだけ発行される（範囲外は存在しないと返り、範囲外の参照として記録される）
 * - REQ-7.5: 期限付きの URL は、利用者のトークンなしで取り出せる
 *
 * 観測の方針:
 * - ArchiTrack の応答は差し替えない。接続は同意の画面の流れでだけ作る（DB へ接続の行を書かない）
 * - 画像を返さない確かめ（一覧・詳細・原寸の URL の続き）の試料は DB に置く（写真の行と注釈の行。保存先のファイルは
 *   作らない）。写真の多い調査は 60 枚で、1 枚ごとに 2,000 字のコメントと 4,500 字ほどの注釈を持たせ、
 *   詳細の 1 回が 50 枚に届く前に結果の上限で分かれるようにする
 * - 画像を返す確かめ（写真のまとめ取り・原寸の取り出し）の試料は、画面の API で作る（原画像の登録・注釈の保存・
 *   コメントの保存・画像編集画面が送る合成済みの注釈付き画像の保存）。原画像と注釈付きの画像は色の違う単色の PNG で、
 *   返った JPEG をブラウザで解いて中央の画素の色で、どちらの画像が返ったかを確かめる
 * - 原画像は 300KB 以下なので、登録で圧縮されず送ったバイト列のまま保存される（ImageProcessorService の
 *   COMPRESSION_START_THRESHOLD_BYTES）。取り出しの確かめは、送ったバイト列の SHA-256 と比べる
 * - 試験の環境の保存先はローカル（docker-compose.test.yml の STORAGE_TYPE=local・LOCAL_STORAGE_URL）。URL の期限は
 *   ローカルの保存先では測れないため、期限は結果の expiresInSeconds で確かめる（期限の後の拒否は対象外の 7.3）。
 *   URL が http(s) で取り出せない形（LOCAL_STORAGE_URL が無いときの file://）なら失敗させる
 * - 記録は DB の監査の行で中身（外部アプリ・種別・対象・件数・URL を含まないこと）を確かめ、監査ログの画面
 *   （管理者のブラウザ）で並ぶことを確かめる。試験の環境は workers=1 で、監査ログの画面は新しい順の 20 件を出す
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import zlib from 'node:zlib';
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
  mcpCallTool,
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

/** 一つの操作の結果の上限（要件4.1） */
const RESULT_MAX_CHARS = 150_000;

/** 原寸の URL の期限（秒。画面の写真の URL と同じ。要件7.2） */
const ORIGINAL_URL_EXPIRES_IN_SECONDS = 900;

/** 現場調査の詳細と原寸の URL が 1 回に返す写真の上限（design §Connector / Tools） */
const PAGE_SIZE = 50;

/** 監査ログの画面の外部アプリの欄（タスク8。許可の一覧の表示名と識別子） */
const EXTERNAL_APP_DETAIL = `外部アプリ: ${OAUTH_TEST_CLIENT.displayName}（${OAUTH_TEST_CLIENT.clientId}）`;

/** 監査ログの画面の、原寸の URL の発行の出力の種別（タスク1.3） */
const ORIGINAL_URLS_KIND_DETAIL = '出力の種別: 外部アプリでの調査写真の原寸のURL';

/** 監査ログの一覧の API */
const AUDIT_LOGS_PATH = '/api/v1/audit-logs';

/** backend のコンテナの中のローカルの保存先（docker-compose.test.yml・docker-compose.ci.yml の LOCAL_STORAGE_PATH） */
const STORAGE_DIR_IN_BACKEND = '/app/storage';

/** 画面の API で登録した画像の保存先のキーの形（原画像・縮小画像・注釈付きの縮小画像） */
const STORED_KEY_PATTERN = /^(?:surveys\/[0-9a-f-]{36}\/[\w.-]+|annotated-thumbnails\/[\w.-]+)$/;

/** 現場調査の識別子の形（保存先のディレクトリの名前に使う前に確かめる） */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const ROLE_NAME_PREFIX = 'e2e-connector-site-surveys-';

const createdUserIds: string[] = [];
const createdRoleIds: string[] = [];
const createdProjectIds: string[] = [];
/** 画面の API で登録した写真（後始末で保存先のファイルを消す） */
const uploadedImageIds: string[] = [];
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
 * 外部アプリの接続の権限と、案件と現場調査の閲覧の権限を持つロールを作る（システムロールでない）。
 * `extraPermissions` で権限を足せる（画面の API で写真を登録するときの現場調査の編集）
 */
async function createSurveyReaderRole(
  extraPermissions: ReadonlyArray<readonly [string, string]> = []
): Promise<{ id: string; name: string }> {
  const prisma = getPrismaClient();
  const role = await prisma.role.create({
    data: {
      name: `${ROLE_NAME_PREFIX}${uniqueSuffix()}`,
      description: 'E2E: connector の現場調査と写真の操作の検証',
      priority: 0,
      isSystem: false,
    },
    select: { id: true, name: true },
  });
  createdRoleIds.push(role.id);
  for (const [resource, action] of [
    ['external_app', 'connect'],
    ['project', 'read'],
    ['site_survey', 'read'],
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
    email: `${SESSION_USER_EMAIL_PREFIX}connector-site-surveys-${label}-${uniqueSuffix()}@example.com`,
    password: TEST_USERS.REGULAR_USER.password,
    displayName: `connector の検証 ${label}`,
    roles: [...roles],
  });
  createdUserIds.push(user.id);
  return user;
}

/** 案件を作る（営業担当と作成者が同じ利用者。閲覧範囲はその利用者） */
async function createProject(name: string, salesPersonId: string): Promise<string> {
  const project = await getPrismaClient().project.create({
    data: { name, salesPersonId, createdById: salesPersonId, status: 'SURVEYING' },
    select: { id: true },
  });
  createdProjectIds.push(project.id);
  return project.id;
}

/** 現場調査を作る */
async function createSurvey(input: {
  projectId: string;
  name: string;
  surveyDate: string;
  memo?: string;
  deletedAt?: Date;
}): Promise<{ id: string; createdAt: Date; updatedAt: Date }> {
  return getPrismaClient().siteSurvey.create({
    data: {
      projectId: input.projectId,
      name: input.name,
      surveyDate: new Date(`${input.surveyDate}T00:00:00.000Z`),
      memo: input.memo ?? null,
      deletedAt: input.deletedAt ?? null,
    },
    select: { id: true, createdAt: true, updatedAt: true },
  });
}

/** DB の試料の写真（保存先のファイルは作らない） */
interface PhotoRowFixture {
  readonly id: string;
  readonly displayOrder: number;
  readonly comment: string | null;
}

/**
 * 写真の行を DB に置く（画像を返さない確かめに使う。保存先のキーは実在しない）。
 * `annotationData` を渡した写真には、その注釈の行も置く
 */
async function createPhotoRows(
  surveyId: string,
  photos: ReadonlyArray<PhotoRowFixture & { readonly annotationData?: object }>
): Promise<void> {
  const prisma = getPrismaClient();
  await prisma.surveyImage.createMany({
    data: photos.map((photo) => ({
      id: photo.id,
      surveyId,
      originalPath: `surveys/${surveyId}/e2e-fixture-${photo.displayOrder}.png`,
      thumbnailPath: `surveys/${surveyId}/e2e-fixture-${photo.displayOrder}_thumb.png`,
      fileName: `e2e-fixture-${photo.displayOrder}.png`,
      fileSize: 1024,
      width: 400,
      height: 400,
      displayOrder: photo.displayOrder,
      comment: photo.comment,
    })),
  });
  const annotated = photos.filter((photo) => photo.annotationData !== undefined);
  if (annotated.length > 0) {
    await prisma.imageAnnotation.createMany({
      data: annotated.map((photo) => ({
        imageId: photo.id,
        data: photo.annotationData!,
        hasDrawnAnnotations: true,
      })),
    });
  }
}

// ============================================================================
// 単色の PNG（画面の API で登録する原画像と、合成済みの注釈付きの画像）
// ============================================================================

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** 原画像（注釈付きでない画像）の色 */
const ORIGINAL_COLORS: Readonly<Record<'annotated' | 'plain', Rgb>> = {
  annotated: { r: 0, g: 0, b: 255 },
  plain: { r: 0, g: 160, b: 0 },
};
/** 合成済みの注釈付きの画像の色（原画像のどちらとも違う） */
const ANNOTATED_IMAGE_COLOR: Rgb = { r: 255, g: 0, b: 0 };

/** 原画像の一辺（px）。縮小の上限（長辺 768px）より小さいので、原画像を縮めた画像はこの大きさのまま */
const SOURCE_IMAGE_SIZE = 400;

const CRC_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

/** 単色の正方形の PNG（8bit truecolor・フィルタなし）を Node の zlib だけで作る */
function createSolidPng(size: number, color: Rgb): Buffer {
  const raw = Buffer.alloc(size * (size * 3 + 1));
  let offset = 0;
  for (let y = 0; y < size; y++) {
    raw[offset++] = 0;
    for (let x = 0; x < size; x++) {
      raw[offset++] = color.r;
      raw[offset++] = color.g;
      raw[offset++] = color.b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/** 画像の塊（base64）をブラウザで解き、大きさと中央の画素の色を読む */
async function decodeImageBlock(
  page: Page,
  block: { mimeType: string; base64: string }
): Promise<{ width: number; height: number; center: Rgb }> {
  return page.evaluate(async ({ mimeType, base64 }) => {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const bitmap = await createImageBitmap(new Blob([bytes], { type: mimeType }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('2d の描画の文脈を得られない');
    }
    context.drawImage(bitmap, 0, 0);
    const pixel = context.getImageData(
      Math.floor(bitmap.width / 2),
      Math.floor(bitmap.height / 2),
      1,
      1
    ).data;
    return {
      width: bitmap.width,
      height: bitmap.height,
      center: { r: pixel[0]!, g: pixel[1]!, b: pixel[2]! },
    };
  }, block);
}

/** 色が期待の色に近い（JPEG の劣化を見込んで各成分 40 以内）ことを主張する */
function expectColorNear(actual: Rgb, expected: Rgb, label: string): void {
  for (const channel of ['r', 'g', 'b'] as const) {
    expect(
      Math.abs(actual[channel] - expected[channel]),
      `${label} の色の ${channel}（実際 ${JSON.stringify(actual)}・期待 ${JSON.stringify(expected)}）`
    ).toBeLessThanOrEqual(40);
  }
}

// ============================================================================
// 画面の API（写真の登録・注釈・コメント・合成済みの注釈付きの画像）
// ============================================================================

/** 画面の API で原画像を 1 枚登録し、写真の ID を返す */
async function uploadSurveyPhoto(
  page: Page,
  headers: Readonly<Record<string, string>>,
  surveyId: string,
  fileName: string,
  png: Buffer
): Promise<string> {
  const response = await page.request.post(`${API_BASE_URL}/api/site-surveys/${surveyId}/images`, {
    headers,
    multipart: { images: { name: fileName, mimeType: 'image/png', buffer: png } },
  });
  expect(response.status(), `写真の登録（${fileName}）`).toBe(201);
  const body = (await response.json()) as { successful: Array<{ id: string }> };
  expect(body.successful, `写真の登録（${fileName}）は 1 枚`).toHaveLength(1);
  const imageId = body.successful[0]!.id;
  uploadedImageIds.push(imageId);
  return imageId;
}

/** 画面の API で写真のコメントを保存する */
async function saveComment(
  page: Page,
  headers: Readonly<Record<string, string>>,
  imageId: string,
  comment: string
): Promise<void> {
  const response = await page.request.patch(`${API_BASE_URL}/api/site-surveys/images/${imageId}`, {
    headers,
    data: { comment },
  });
  expect(response.status(), `コメントの保存（${imageId}）`).toBe(200);
}

/** 画面の API（画像編集画面の保存）で注釈を保存する */
async function saveAnnotations(
  page: Page,
  headers: Readonly<Record<string, string>>,
  imageId: string,
  objects: readonly object[]
): Promise<void> {
  const response = await page.request.put(
    `${API_BASE_URL}/api/site-surveys/images/${imageId}/annotations`,
    {
      headers,
      data: {
        data: {
          version: '6.0.0',
          objects,
          canvasWidth: SOURCE_IMAGE_SIZE,
          canvasHeight: SOURCE_IMAGE_SIZE,
        },
      },
    }
  );
  expect(response.ok(), `注釈の保存（${imageId}）: ${response.status()}`).toBe(true);
}

/** 画面の API（画像編集画面の保存）で、合成済みの注釈付きの画像を保存する */
async function saveAnnotatedThumbnail(
  page: Page,
  headers: Readonly<Record<string, string>>,
  imageId: string,
  png: Buffer
): Promise<void> {
  const response = await page.request.patch(
    `${API_BASE_URL}/api/site-surveys/images/${imageId}/annotated-thumbnail`,
    { headers, data: { imageData: `data:image/png;base64,${png.toString('base64')}` } }
  );
  expect(response.status(), `注釈付きの画像の保存（${imageId}）`).toBe(200);
}

/**
 * 画面の API で登録した写真の保存先のファイルを、backend のコンテナの中で消す（保存先は tmpfs）。
 *
 * - ローカルの保存先は、ファイルごとに種類を残す付属のファイル `<key>.meta.json` を置く
 *   （backend/src/storage/local-storage.provider.ts の upload）。本体と付属のファイルの両方を消す
 * - 写真の原画像と縮小画像は調査ごとのディレクトリ `surveys/<surveyId>/` に置かれる。この試験の調査は
 *   この試験の写真だけを持つので、消した後に空になったディレクトリを rmdir する（空でなければ失敗する）。
 *   注釈付きの縮小画像のディレクトリ（annotated-thumbnails）は他の試験と共有なので消さない
 * - 消した後に、どのパスも残っていないことを確かめる
 * - コンテナは API_BASE_URL のポートを公開しているもの。見つからない・消せない・残るときは失敗させる
 */
async function removeStoredPhotoFiles(imageIds: readonly string[]): Promise<void> {
  if (imageIds.length === 0) return;
  const rows = await getPrismaClient().surveyImage.findMany({
    where: { id: { in: [...imageIds] } },
    select: {
      surveyId: true,
      originalPath: true,
      thumbnailPath: true,
      annotatedThumbnailPath: true,
    },
  });
  expect(rows, '後片付け: 画面の API で登録した写真の行がある').toHaveLength(imageIds.length);
  const keys = rows.flatMap((row) =>
    [row.originalPath, row.thumbnailPath, row.annotatedThumbnailPath].filter(
      (key): key is string => key !== null
    )
  );
  for (const key of keys) {
    if (!STORED_KEY_PATTERN.test(key)) {
      throw new Error(`保存先のキーの形が違います: ${key}`);
    }
  }
  const filePaths = keys.flatMap((key) => [
    `${STORAGE_DIR_IN_BACKEND}/${key}`,
    `${STORAGE_DIR_IN_BACKEND}/${key}.meta.json`,
  ]);
  const surveyDirs = [...new Set(rows.map((row) => row.surveyId))].map((surveyId) => {
    if (!UUID_PATTERN.test(surveyId)) {
      throw new Error(`現場調査の識別子の形が違います: ${surveyId}`);
    }
    return `${STORAGE_DIR_IN_BACKEND}/surveys/${surveyId}`;
  });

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
  const container = containers[0]!;
  execFileSync('docker', ['exec', container, 'rm', '-f', '--', ...filePaths]);
  execFileSync('docker', ['exec', container, 'rmdir', '--', ...surveyDirs]);
  // 残ったパスを 1 行ずつ出す（引数は位置の引数で渡し、シェルの文字列に埋め込まない）
  const remaining = execFileSync(
    'docker',
    [
      'exec',
      container,
      'sh',
      '-c',
      'for p in "$@"; do if [ -e "$p" ]; then echo "$p"; fi; done',
      'sh',
      ...filePaths,
      ...surveyDirs,
    ],
    { encoding: 'utf8' }
  )
    .split('\n')
    .filter((line) => line !== '');
  expect(remaining, '後片付け: 保存先のファイルと調査のディレクトリが残らない').toEqual([]);
}

// ============================================================================
// 操作の結果
// ============================================================================

/** 操作の結果の文字の数（text の塊の文字と画像の base64 の文字の和。UTF-16 の単位。要件4.1） */
function resultChars(result: McpCallToolResult): number {
  return result.content.reduce(
    (sum, block) => sum + (block.text?.length ?? 0) + (block.data?.length ?? 0),
    0
  );
}

/** 操作が成功し（isError でない）、結果が 15 万文字以内であることを主張する */
function expectToolSucceeded(result: McpCallToolResult, label: string): void {
  expect(
    { label, isError: result.isError === true, body: result.content[0]?.text?.slice(0, 300) },
    `${label} が通る`
  ).toEqual({ label, isError: false, body: expect.any(String) });
  expect(resultChars(result), `${label} の結果は 15 万文字以内（要件4.1）`).toBeLessThanOrEqual(
    RESULT_MAX_CHARS
  );
}

/** 操作が「存在しない」で拒まれ、画像も URL も返さないことを主張する */
function expectNotFound(result: McpCallToolResult, label: string): void {
  expect(result.isError, `${label} はエラーを返す`).toBe(true);
  expect(toolResultJson<ConnectorToolErrorBody>(result).error, label).toEqual(NOT_FOUND_ERROR);
  expect(
    result.content.map((block) => block.type),
    `${label} は text の塊 1 つだけを返す`
  ).toEqual(['text']);
}

/** 操作の結果の画像の塊（type が image のもの）を並びのまま取り出す */
function imageBlocksOf(result: McpCallToolResult): Array<{ mimeType: string; base64: string }> {
  return result.content
    .filter((block) => block.type === 'image')
    .map((block) => {
      expect(block.data, '画像の塊に base64 がある').toEqual(expect.any(String));
      expect(block.mimeType, '画像の塊に種類がある').toEqual(expect.any(String));
      return { mimeType: block.mimeType!, base64: block.data! };
    });
}

/** 注釈の要約（annotation-summary.ts の AnnotationSummary） */
interface AnnotationSummaryBody {
  items: Array<
    | { kind: 'text'; text: string }
    | { kind: 'dimension'; value: string; unit: string }
    | { kind: 'shape'; shape: string }
    | { kind: 'other'; type: string }
  >;
  truncated: boolean;
  originalCount: number;
}

const EMPTY_ANNOTATION_SUMMARY: AnnotationSummaryBody = {
  items: [],
  truncated: false,
  originalCount: 0,
};

interface ListSiteSurveysBody {
  siteSurveys: Array<{ id: string; name: string; surveyDate: string; imageCount: number }>;
  total: number;
  nextCursor?: string;
  asOf: string;
}

interface GetSiteSurveyBody {
  siteSurvey: {
    id: string;
    projectId: string;
    name: string;
    surveyDate: string;
    memo: string | null;
    imageCount: number;
    createdAt: string;
    updatedAt: string;
  };
  photos: Array<{
    imageId: string;
    displayOrder: number;
    comment: string | null;
    annotations: AnnotationSummaryBody;
    truncatedFields?: string[];
  }>;
  nextCursor?: string;
  asOf: string;
}

interface GetSurveyPhotosBody {
  siteSurveyId: string;
  photos: Array<{
    imageId: string;
    annotated: boolean;
    comment: string | null;
    annotations: AnnotationSummaryBody;
    width?: number;
    height?: number;
    imageOmitted?: string;
  }>;
  remainingImageIds: string[];
  asOf: string;
}

interface OriginalUrlsBody {
  siteSurveyId: string;
  photos: Array<{ imageId: string; displayOrder: number; url: string }>;
  expiresInSeconds: number;
  total?: number;
  nextCursor?: string;
  asOf: string;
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
  const context = await browser.newContext();
  openedContexts.push(context);
  return context.newPage();
}

/** 監査の行の metadata（JSON オブジェクト） */
function metadataOf(row: { metadata: unknown }): Record<string, unknown> {
  expect(row.metadata, '監査の行の metadata は object').toEqual(expect.any(Object));
  return row.metadata as Record<string, unknown>;
}

/** 写真の多い調査の写真の注釈（9 件の文字・寸法・矩形。文字の合計は 4,500 字ほどで、要約の上限 5,000 字に入る） */
function manyPhotoAnnotation(displayOrder: number): {
  data: object;
  summary: AnnotationSummaryBody;
} {
  const texts = Array.from(
    { length: 9 },
    (_, index) => `写真${displayOrder}の注記${index + 1}：${'梁'.repeat(480)}`
  );
  return {
    data: {
      version: '6.0.0',
      objects: [
        ...texts.map((text) => ({ type: 'textAnnotation', text, left: 10, top: 10 })),
        {
          type: 'dimensionLine',
          customData: { dimensionValue: String(1000 + displayOrder), dimensionUnit: 'mm' },
        },
        { type: 'rectangleShape', left: 5, top: 5, width: 20, height: 20 },
      ],
      canvasWidth: SOURCE_IMAGE_SIZE,
      canvasHeight: SOURCE_IMAGE_SIZE,
    },
    summary: {
      items: [
        ...texts.map((text) => ({ kind: 'text' as const, text })),
        { kind: 'dimension', value: String(1000 + displayOrder), unit: 'mm' },
        { kind: 'shape', shape: 'rectangle' },
      ],
      truncated: false,
      originalCount: 11,
    },
  };
}

test.describe('connector の現場調査と写真の操作（claude-connector 9.4）', () => {
  let callbackServer: OAuthCallbackServer;

  test.beforeEach(async () => {
    callbackServer = await startOAuthCallbackServer();
  });

  test.afterEach(async () => {
    try {
      await Promise.all(openedContexts.map((context) => context.close()));
      await callbackServer.close();
      // 保存先のファイルは写真の行から引くので、DB の片付けより先に消す
      await removeStoredPhotoFiles(uploadedImageIds);
    } finally {
      // 保存先の片付けが失敗しても、DB の片付けは必ず行う（失敗はそのまま試験の失敗として残る）
      openedContexts.length = 0;
      const prisma = getPrismaClient();
      await cleanupOAuthArtifacts(createdUserIds, consentUids);
      // 写真と注釈の行は現場調査の削除で消える（onDelete: Cascade）
      await prisma.siteSurvey.deleteMany({ where: { projectId: { in: createdProjectIds } } });
      await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      await prisma.role.deleteMany({ where: { id: { in: createdRoleIds } } });
      createdUserIds.length = 0;
      createdRoleIds.length = 0;
      createdProjectIds.length = 0;
      uploadedImageIds.length = 0;
      consentUids.length = 0;
    }
  });

  /**
   * @requirement claude-connector/REQ-6.1
   * @requirement claude-connector/REQ-6.2
   * @requirement claude-connector/REQ-6.4
   * @requirement claude-connector/REQ-4.1
   * @requirement claude-connector/REQ-4.2
   * @requirement claude-connector/REQ-2.5
   * @requirement claude-connector/REQ-7.1
   * @requirement claude-connector/REQ-7.2
   */
  test('一覧は名称・調査日・写真の枚数を返し、写真の多い調査の詳細と原寸の URL は続きで全件が取れ、親が食い違うと存在しないと返る', async ({
    page,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const user = await createUser('reader', [(await createSurveyReaderRole()).name]);
    const mark = randomBytes(5).toString('hex');
    const projectId = await createProject(`${mark}-survey-project`, user.id);
    const otherProjectId = await createProject(`${mark}-other-project`, user.id);

    // 写真の多い調査（60 枚。コメント 2,000 字と注釈の要約 4,500 字ほどを持ち、詳細の 1 回が結果の上限で分かれる）
    const manySurvey = await createSurvey({
      projectId,
      name: `${mark} 写真の多い調査`,
      surveyDate: '2026-10-01',
      memo: 'E2E 写真の多い調査のメモ',
    });
    const manyPhotos = Array.from({ length: 60 }, (_, index) => {
      const displayOrder = index + 1;
      const annotation = manyPhotoAnnotation(displayOrder);
      return {
        id: randomUUID(),
        displayOrder,
        // 2,000 字ちょうど（切り詰めの上限と同じなので切られない）
        comment: `写真${displayOrder}：${'柱'.repeat(2000 - `写真${displayOrder}：`.length)}`,
        annotationData: annotation.data,
        summary: annotation.summary,
      };
    });
    // 並び順が行の作成の順に頼らないことを見るため、逆の順で置く
    await createPhotoRows(manySurvey.id, [...manyPhotos].reverse());
    // 写真の少ない調査（調査日が新しい）と、論理削除された調査（一覧に出ない）
    const smallSurvey = await createSurvey({
      projectId,
      name: `${mark} 写真の少ない調査`,
      surveyDate: '2026-11-10',
    });
    const smallPhotos = [
      { id: randomUUID(), displayOrder: 1, comment: '注釈なしの写真' },
      { id: randomUUID(), displayOrder: 2, comment: null },
    ];
    await createPhotoRows(smallSurvey.id, smallPhotos);
    const deletedSurvey = await createSurvey({
      projectId,
      name: `${mark} 論理削除された調査`,
      surveyDate: '2026-11-20',
      deletedAt: new Date(),
    });
    // 別の案件の調査（親の食い違いの確かめに使う）
    const otherSurvey = await createSurvey({
      projectId: otherProjectId,
      name: `${mark} 別の案件の調査`,
      surveyDate: '2026-09-01',
    });

    const token = (await connectViaConsent(page, user, { recordUid })).access_token;

    // 6.1: 一覧は調査日の新しい順に、名称・調査日・写真の枚数を返す（論理削除は出ない）
    const listResult = await mcpCallTool(token, 'list_site_surveys', { projectId });
    expectToolSucceeded(listResult, 'list_site_surveys');
    const listed = toolResultJson<ListSiteSurveysBody>(listResult);
    expect(listed.siteSurveys).toEqual([
      {
        id: smallSurvey.id,
        name: `${mark} 写真の少ない調査`,
        surveyDate: '2026-11-10',
        imageCount: 2,
      },
      {
        id: manySurvey.id,
        name: `${mark} 写真の多い調査`,
        surveyDate: '2026-10-01',
        imageCount: 60,
      },
    ]);
    expect(listed.total).toBe(2);
    expect(listed.nextCursor, '一覧は 1 回で返る').toBeUndefined();
    expect(listed.siteSurveys.map((survey) => survey.id)).not.toContain(deletedSurvey.id);

    // 6.2・6.4・4.2: 詳細は続きの手掛かりで分かれて返り、たどると全写真が並び順に 1 回ずつ取れる
    const expectedSiteSurvey = {
      id: manySurvey.id,
      projectId,
      name: `${mark} 写真の多い調査`,
      surveyDate: '2026-10-01',
      memo: 'E2E 写真の多い調査のメモ',
      imageCount: 60,
      createdAt: manySurvey.createdAt.toISOString(),
      updatedAt: manySurvey.updatedAt.toISOString(),
    };
    const detailPages: GetSiteSurveyBody[] = [];
    let cursor: string | undefined;
    for (let call = 1; call <= 10; call++) {
      const result = await mcpCallTool(token, 'get_site_survey', {
        projectId,
        siteSurveyId: manySurvey.id,
        ...(cursor === undefined ? {} : { cursor }),
      });
      expectToolSucceeded(result, `get_site_survey（${call} 回目）`);
      const body = toolResultJson<GetSiteSurveyBody>(result);
      detailPages.push(body);
      expect(body.siteSurvey, `get_site_survey（${call} 回目）の調査の情報`).toEqual(
        expectedSiteSurvey
      );
      expect(body.photos.length, `get_site_survey（${call} 回目）は写真を返す`).toBeGreaterThan(0);
      cursor = body.nextCursor;
      if (cursor === undefined) break;
    }
    expect(detailPages.at(-1)!.nextCursor, '続きをたどり終えた').toBeUndefined();
    expect(detailPages.length, '写真の多い調査の詳細は分かれて返る').toBeGreaterThanOrEqual(2);
    expect(
      detailPages[0]!.photos.length,
      '1 回目は 50 枚に届く前に結果の上限で分かれる'
    ).toBeLessThan(PAGE_SIZE);
    expect(detailPages.flatMap((body) => body.photos)).toEqual(
      manyPhotos.map((photo) => ({
        imageId: photo.id,
        displayOrder: photo.displayOrder,
        comment: photo.comment,
        annotations: photo.summary,
      }))
    );

    // 7.1・7.2・4.2: 原寸の URL は ID を省くと全写真を並び順に 1 回 50 枚で返し、続きで残りが取れる
    const firstUrlsResult = await mcpCallTool(token, 'get_survey_photo_original_urls', {
      siteSurveyId: manySurvey.id,
    });
    expectToolSucceeded(firstUrlsResult, 'get_survey_photo_original_urls（1 回目）');
    const firstUrls = toolResultJson<OriginalUrlsBody>(firstUrlsResult);
    expect(firstUrls.photos).toHaveLength(PAGE_SIZE);
    expect(firstUrls.total).toBe(60);
    expect(firstUrls.expiresInSeconds).toBe(ORIGINAL_URL_EXPIRES_IN_SECONDS);
    expect(firstUrls.nextCursor, '残りの写真の続きの手掛かり').toEqual(expect.any(String));
    const secondUrlsResult = await mcpCallTool(token, 'get_survey_photo_original_urls', {
      siteSurveyId: manySurvey.id,
      cursor: firstUrls.nextCursor,
    });
    expectToolSucceeded(secondUrlsResult, 'get_survey_photo_original_urls（2 回目）');
    const secondUrls = toolResultJson<OriginalUrlsBody>(secondUrlsResult);
    expect(secondUrls.photos).toHaveLength(10);
    expect(secondUrls.total).toBe(60);
    expect(secondUrls.expiresInSeconds).toBe(ORIGINAL_URL_EXPIRES_IN_SECONDS);
    expect(secondUrls.nextCursor, '2 回目で終わる').toBeUndefined();
    const allUrls = [...firstUrls.photos, ...secondUrls.photos];
    expect(allUrls.map(({ imageId, displayOrder }) => ({ imageId, displayOrder }))).toEqual(
      manyPhotos.map((photo) => ({ imageId: photo.id, displayOrder: photo.displayOrder }))
    );
    for (const { imageId, url } of allUrls) {
      expect(['http:', 'https:'], `原寸の URL（${imageId}）は http(s)`).toContain(
        new URL(url).protocol
      );
    }

    // 2.5: 指定した親と実際の親が食い違うと、存在しないと返る
    expectNotFound(
      await mcpCallTool(token, 'get_site_survey', {
        projectId: otherProjectId,
        siteSurveyId: manySurvey.id,
      }),
      'get_site_survey（別の案件を親に指定）'
    );
    expectNotFound(
      await mcpCallTool(token, 'get_site_survey', { projectId, siteSurveyId: otherSurvey.id }),
      'get_site_survey（別の案件の調査）'
    );
    expectNotFound(
      await mcpCallTool(token, 'get_site_survey', { projectId, siteSurveyId: deletedSurvey.id }),
      'get_site_survey（論理削除された調査）'
    );
    expectNotFound(
      await mcpCallTool(token, 'get_survey_photo_original_urls', {
        siteSurveyId: smallSurvey.id,
        imageIds: [smallPhotos[0]!.id, manyPhotos[0]!.id],
      }),
      'get_survey_photo_original_urls（別の調査の写真が混じる）'
    );
  });

  /**
   * @requirement claude-connector/REQ-6.3
   * @requirement claude-connector/REQ-6.4
   * @requirement claude-connector/REQ-6.5
   * @requirement claude-connector/REQ-2.5
   * @requirement claude-connector/REQ-4.1
   * @requirement claude-connector/REQ-7.1
   * @requirement claude-connector/REQ-7.2
   * @requirement claude-connector/REQ-7.4
   * @requirement claude-connector/REQ-7.5
   * @requirement claude-connector/REQ-3.3
   */
  test('注釈ありとなしの写真をまとめて取り、原寸の URL からトークンなしで原本と同じ画像が取れ、発行の記録が監査ログの画面に並ぶ', async ({
    page,
    browser,
  }) => {
    // 次の TOTP の時間ステップを 1 回実際に待つ（最大 30 秒）
    test.setTimeout(getTimeout(180_000));
    const prisma = getPrismaClient();
    // 画面の API で写真を登録するため、現場調査の編集の権限も持つ
    const user = await createUser('photos', [
      (await createSurveyReaderRole([['site_survey', 'update']])).name,
    ]);
    const colleague = await createUser('photos-colleague', TEST_USERS.REGULAR_USER.roles);
    const mark = randomBytes(5).toString('hex');
    const projectId = await createProject(`${mark}-photos-project`, user.id);
    const survey = await createSurvey({
      projectId,
      name: `${mark} 写真の調査`,
      surveyDate: '2026-11-15',
    });
    // 同じ案件の別の調査の写真（親の食い違いの確かめに使う）
    const siblingSurvey = await createSurvey({
      projectId,
      name: `${mark} 別の調査`,
      surveyDate: '2026-11-14',
    });
    const siblingPhotoId = randomUUID();
    await createPhotoRows(siblingSurvey.id, [
      { id: siblingPhotoId, displayOrder: 1, comment: null },
    ]);
    // 閲覧範囲の外の案件（同僚が営業担当で作成者）の調査と写真
    const outsideProjectId = await createProject(`${mark}-outside`, colleague.id);
    const outsideSurvey = await createSurvey({
      projectId: outsideProjectId,
      name: `${mark} 範囲外の調査`,
      surveyDate: '2026-11-13',
    });
    const outsidePhotoId = randomUUID();
    await createPhotoRows(outsideSurvey.id, [
      { id: outsidePhotoId, displayOrder: 1, comment: null },
    ]);

    const token = (await connectViaConsent(page, user, { recordUid })).access_token;
    const screen = { Authorization: (await screenApiHeadersOf(page)).Authorization };

    // 画面の API で試料を作る：注釈ありの写真（注釈・コメント・合成済みの注釈付きの画像）と注釈なしの写真
    const annotatedOriginal = createSolidPng(SOURCE_IMAGE_SIZE, ORIGINAL_COLORS.annotated);
    const plainOriginal = createSolidPng(SOURCE_IMAGE_SIZE, ORIGINAL_COLORS.plain);
    const annotatedId = await uploadSurveyPhoto(
      page,
      screen,
      survey.id,
      'connector-annotated.png',
      annotatedOriginal
    );
    const plainId = await uploadSurveyPhoto(
      page,
      screen,
      survey.id,
      'connector-plain.png',
      plainOriginal
    );
    await saveComment(page, screen, annotatedId, '北側の梁に欠損あり');
    await saveComment(page, screen, plainId, '注釈なしの全景');
    await saveAnnotations(page, screen, annotatedId, [
      { type: 'textAnnotation', text: '梁の欠損', left: 20, top: 20 },
      {
        type: 'dimensionLine',
        left: 30,
        top: 30,
        customData: { dimensionValue: '1200', dimensionUnit: 'mm' },
      },
      { type: 'arrow', left: 40, top: 40 },
    ]);
    await saveAnnotatedThumbnail(
      page,
      screen,
      annotatedId,
      createSolidPng(SOURCE_IMAGE_SIZE, ANNOTATED_IMAGE_COLOR)
    );
    const storedPhotos = await prisma.surveyImage.findMany({
      where: { id: { in: [annotatedId, plainId] } },
      select: { id: true, displayOrder: true, annotatedThumbnailPath: true },
    });
    const storedById = new Map(storedPhotos.map((row) => [row.id, row]));
    expect(
      storedById.get(annotatedId)?.annotatedThumbnailPath,
      '前提: 注釈ありの写真は注釈付きの縮小画像を持つ'
    ).toEqual(expect.any(String));
    expect(
      storedById.get(plainId)?.annotatedThumbnailPath,
      '前提: 注釈なしの写真は注釈付きの縮小画像を持たない'
    ).toBeNull();
    const annotatedSummary: AnnotationSummaryBody = {
      items: [
        { kind: 'text', text: '梁の欠損' },
        { kind: 'dimension', value: '1200', unit: 'mm' },
        { kind: 'shape', shape: 'arrow' },
      ],
      truncated: false,
      originalCount: 3,
    };
    const startedAt = new Date();

    // 6.3・6.4・6.5: まとめ取りは、写真ごとに annotated の印・コメント・注釈の要約と、指定の順の画像の塊を返す
    for (const order of [
      [annotatedId, plainId],
      [plainId, annotatedId],
    ]) {
      const label = `get_survey_photos（${order.map((id) => (id === annotatedId ? '注釈あり' : '注釈なし')).join('→')}）`;
      const result = await mcpCallTool(token, 'get_survey_photos', {
        siteSurveyId: survey.id,
        imageIds: order,
      });
      expectToolSucceeded(result, label);
      const body = toolResultJson<GetSurveyPhotosBody>(result);
      expect(body.siteSurveyId).toBe(survey.id);
      expect(body.remainingImageIds, `${label} は全部を返す`).toEqual([]);
      const expectedPhotos = {
        [annotatedId]: {
          imageId: annotatedId,
          annotated: true,
          comment: '北側の梁に欠損あり',
          annotations: annotatedSummary,
          width: expect.any(Number),
          height: expect.any(Number),
        },
        [plainId]: {
          imageId: plainId,
          annotated: false,
          comment: '注釈なしの全景',
          annotations: EMPTY_ANNOTATION_SUMMARY,
          // 原画像（400px）を縮めた画像は、長辺 768px の上限より小さいのでこの大きさのまま
          width: SOURCE_IMAGE_SIZE,
          height: SOURCE_IMAGE_SIZE,
        },
      };
      expect(body.photos, label).toEqual(order.map((id) => expectedPhotos[id]));

      // 画像の塊は写真の順に並び、注釈ありは注釈付きの画像（赤）、注釈なしは原画像（緑）を縮めたもの
      const blocks = imageBlocksOf(result);
      expect(blocks, `${label} の画像の塊は 2 つ`).toHaveLength(2);
      for (const [index, imageId] of order.entries()) {
        const block = blocks[index]!;
        expect(block.mimeType).toBe('image/jpeg');
        const decoded = await decodeImageBlock(page, block);
        const photo = body.photos[index]!;
        expect(
          { width: decoded.width, height: decoded.height },
          `${label} の ${index + 1} 枚目の画像の大きさは結果の欄と同じ`
        ).toEqual({ width: photo.width, height: photo.height });
        expectColorNear(
          decoded.center,
          imageId === annotatedId ? ANNOTATED_IMAGE_COLOR : ORIGINAL_COLORS.plain,
          `${label} の ${index + 1} 枚目の画像`
        );
      }
    }

    // 2.5: 1 枚でも別の調査の写真が混じる、または親の調査が違うと、存在しないと返り画像を返さない
    expectNotFound(
      await mcpCallTool(token, 'get_survey_photos', {
        siteSurveyId: survey.id,
        imageIds: [annotatedId, siblingPhotoId],
      }),
      'get_survey_photos（別の調査の写真が混じる）'
    );
    expectNotFound(
      await mcpCallTool(token, 'get_survey_photos', {
        siteSurveyId: siblingSurvey.id,
        imageIds: [plainId],
      }),
      'get_survey_photos（別の調査を親に指定）'
    );

    // 7.1・7.2: 原寸の URL は指定の順に返り、期限は 900 秒と示される
    const urlsResult = await mcpCallTool(token, 'get_survey_photo_original_urls', {
      siteSurveyId: survey.id,
      imageIds: [plainId, annotatedId],
    });
    expectToolSucceeded(urlsResult, 'get_survey_photo_original_urls');
    const urls = toolResultJson<OriginalUrlsBody>(urlsResult);
    expect({
      ...urls,
      photos: urls.photos.map(({ imageId, displayOrder }) => ({ imageId, displayOrder })),
    }).toEqual({
      siteSurveyId: survey.id,
      photos: [plainId, annotatedId].map((imageId) => ({
        imageId,
        displayOrder: storedById.get(imageId)!.displayOrder,
      })),
      expiresInSeconds: ORIGINAL_URL_EXPIRES_IN_SECONDS,
      asOf: expect.any(String),
    });
    // 7.1・7.5: URL から利用者のトークンなし（Authorization もクッキーも付けない）で、原本と同じバイト列が取れる
    const originalOf = { [annotatedId]: annotatedOriginal, [plainId]: plainOriginal };
    for (const { imageId, url } of urls.photos) {
      expect(
        ['http:', 'https:'],
        `前提: 原寸の URL（${imageId}）はローカルの保存先の http(s) の URL`
      ).toContain(new URL(url).protocol);
      const response = await fetch(url, { redirect: 'error' });
      expect(response.status, `原寸の URL（${imageId}）の取り出し`).toBe(200);
      const bytes = Buffer.from(await response.arrayBuffer());
      expect(sha256Hex(bytes), `原寸の URL（${imageId}）の画像は原本と同じ`).toBe(
        sha256Hex(originalOf[imageId]!)
      );
    }

    // 2.5: 原寸の URL も、1 枚でも別の調査の写真が混じると、存在しないと返り URL を返さない
    expectNotFound(
      await mcpCallTool(token, 'get_survey_photo_original_urls', {
        siteSurveyId: survey.id,
        imageIds: [annotatedId, siblingPhotoId],
      }),
      'get_survey_photo_original_urls（別の調査の写真が混じる）'
    );
    // 7.4: 閲覧範囲の外の写真には発行せず、存在しないと返り、範囲外の参照として記録される
    expectNotFound(
      await mcpCallTool(token, 'get_survey_photo_original_urls', {
        siteSurveyId: outsideSurvey.id,
        imageIds: [outsidePhotoId],
      }),
      'get_survey_photo_original_urls（範囲外の写真）'
    );
    expectNotFound(
      await mcpCallTool(token, 'get_survey_photo_original_urls', {
        siteSurveyId: outsideSurvey.id,
      }),
      'get_survey_photo_original_urls（範囲外の調査の全写真）'
    );
    const scopeDenied = await prisma.auditLog.findMany({
      where: { action: 'PROJECT_SCOPE_DENIED', actorId: user.id, createdAt: { gte: startedAt } },
      select: { targetId: true, metadata: true },
    });
    expect(scopeDenied.map((row) => row.targetId)).toEqual([outsideProjectId, outsideProjectId]);
    for (const row of scopeDenied) {
      expect(metadataOf(row).externalClientId).toBe(OAUTH_TEST_CLIENT.clientId);
    }

    // 3.3: 発行は 1 件だけ記録され（拒まれた発行は記録されない）、利用者・外部アプリ・対象を持ち、URL を持たない
    const issued = await prisma.auditLog.findMany({
      where: {
        action: 'DATA_EXPORTED',
        actorId: user.id,
        createdAt: { gte: startedAt },
        metadata: { path: ['kind'], equals: 'connector_original_image_urls' },
      },
      select: { targetType: true, targetId: true, metadata: true },
    });
    expect(issued, '原寸の URL の発行の記録は 1 件').toHaveLength(1);
    expect({ targetType: issued[0]!.targetType, targetId: issued[0]!.targetId }).toEqual({
      targetType: 'Project',
      targetId: projectId,
    });
    expect(metadataOf(issued[0]!)).toMatchObject({
      kind: 'connector_original_image_urls',
      projectId,
      targetIds: [survey.id, plainId, annotatedId],
      itemCount: 2,
      externalClientId: OAUTH_TEST_CLIENT.clientId,
    });
    const recordedText = JSON.stringify(issued[0]!.metadata);
    for (const { url } of urls.photos) {
      expect(recordedText, '記録に URL を残さない').not.toContain(url);
      expect(recordedText, '記録に保存先のキーを残さない').not.toContain(new URL(url).pathname);
    }

    // 3.3: 監査ログの画面（管理者）で、発行の記録が発行した利用者と外部アプリの名称つきで並ぶ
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
    const issuedRow = adminPage
      .getByRole('table')
      .locator('tbody tr')
      .filter({ has: adminPage.getByRole('cell', { name: user.email, exact: true }) })
      .filter({ has: adminPage.getByText(ORIGINAL_URLS_KIND_DETAIL, { exact: true }) });
    await expect(issuedRow, '原寸の URL の発行の行').toHaveCount(1);
    const cells = issuedRow.getByRole('cell');
    await expect(cells.nth(1)).toHaveText('データ出力');
    await expect(cells.nth(2)).toHaveText(user.email);
    await expect(cells.nth(3)).toHaveText(projectId);
    await expect(cells.nth(4).getByText(EXTERNAL_APP_DETAIL, { exact: true })).toBeVisible();
    await expect(cells.nth(4).getByText(/^外部アプリ: /)).toHaveCount(1);
    // 期限は記録の種別で決まり、画面がこの種別の記録に出す（design 636。2026-11-28 の利用者の判断）
    await expect(
      cells.nth(4).getByText(`期限: ${urls.expiresInSeconds} 秒`, { exact: true })
    ).toBeVisible();
  });
});
