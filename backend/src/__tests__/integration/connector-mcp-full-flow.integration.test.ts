/**
 * @fileoverview /mcp の全体を実 DB で確かめる統合の試験（claude-connector タスク 9.1）
 *
 * app.ts が組み立てた connector（本物の操作の表・判定・出力の記録）に、既存の同意の流れで得た外部アプリの
 * トークンで JSON-RPC を送る（試験の手助けは connector-mcp-client.ts）。実 DB・実 Redis・ローカルの保存先を使う。
 *
 * - 読み取りだけの接続と書き込みの接続のそれぞれで、11 の操作を次の場合に流す（2.1, 2.3, 2.4, 2.5, 3.4）
 *   - 範囲内：結果を返し、読み取りは出力を外部アプリつきで記録する（3.1）。書き込みは業務の監査を外部アプリつきで残す
 *   - 範囲外：案件を指定する操作は「存在しない」になり、外部アプリつきの範囲外の記録（PROJECT_SCOPE_DENIED）を残す。
 *     案件を指定しない 2 つ（list_projects・search_similar_prices）は、範囲外の案件を返さない・伏せる
 *   - 親の食い違い：親と子を指定する 5 つの操作は、範囲外と同じ「存在しない」を返し、何も記録しない
 *     （子の実際の案件は範囲内。範囲外の子の食い違いの記録は ConnectorGuard の単体の試験が持つ）
 *   - 権限が無い：「権限が無い」を返し、外部アプリつきの権限の拒否（PERMISSION_CHECK_FAILED）を残す
 *   - 読み取りだけの接続の書き込みの 2 つは、どの場合も判定の前に 403 の step-up になる
 *     （step-up の応答の形はタスク 7 の試験が持つ。本書は判定に届かないこと＝範囲外と権限の記録が無いことを確かめる）
 * - Claude 経由の出力が、利用者ごとのデータの出力の急増の検知（data_export）に呼び出し 1 回で 1 件として数えられ、
 *   閾値を超えると通知される（3.5）
 * - サーバーの側の失敗を注入すると、11 の操作のどれも内部の失敗の決まりの文を返し、例外の中身（SQL・トークン・URL・
 *   格納先）を出さない。書き込みでは何も保存しない（4.5, 3.6）
 * - 写真 10 枚の調査の作業（詳細 → 写真のまとめ取りと続き → 原寸の URL）が、初めの接続（initialize と tools/list）を
 *   除いて 7 回以内の呼び出しで済む（4.5 の要求の数の決まり。design Testing Strategy の要求の数の試験）
 *
 * タスク 7 の試験（読み取りの 9 件の最小の出力の記録と step-up の応答）とは重ねない。
 *
 * Design: Testing Strategy（/mcp の統合）、ConnectorGuard、runTool、ToolErrors、ResultBudget、Monitoring
 *
 * @requirement claude-connector/REQ-2.1
 * @requirement claude-connector/REQ-2.3
 * @requirement claude-connector/REQ-2.4
 * @requirement claude-connector/REQ-2.5
 * @requirement claude-connector/REQ-3.1
 * @requirement claude-connector/REQ-3.4
 * @requirement claude-connector/REQ-3.5
 * @requirement claude-connector/REQ-3.6
 * @requirement claude-connector/REQ-4.5
 */

import { generateKeyPairSync, randomBytes, randomUUID } from 'crypto';
import type { Express } from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadSecurityAlertConfig } from '../../config/security-alert.js';
import { CONNECTOR_TOOL_PERMISSIONS } from '../../connector/connector-guard.js';
import { TOOL_ERROR_MESSAGES } from '../../connector/tool-errors.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import redis, { initRedis } from '../../redis.js';
import type { IAdminNotificationService } from '../../services/admin-notification.service.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { ProjectService } from '../../services/project.service.js';
import { ReceivedQuotationService } from '../../services/received-quotation.service.js';
import {
  SecurityAnomalyMonitor,
  setSharedSecurityAnomalyMonitor,
} from '../../services/security-anomaly-monitor.service.js';
import { SiteSurveyService } from '../../services/site-survey.service.js';
import {
  OTHER_PROJECT_NAME,
  SimilarPriceService,
} from '../../services/unit-price-ledger/similar-price.service.js';
import {
  cleanupConnectorTestData,
  connectExternalApp,
  createConnectorTestRecords,
  createConsentingUser,
  mcpCallTool,
  mcpCallToolRaw,
  mcpInitialize,
  mcpListTools,
  type ConnectorTestClient,
  type ConsentFlowContext,
  type McpCallToolResult,
  type McpTarget,
} from './connector-mcp-client.js';

/** 流すたびの印。並行して流しても、もう一方の外部アプリ・案件・取引先を消さない */
const RUN = randomUUID().slice(0, 8);
const MARK = `test-cc91-mcp-full-${RUN}`;
const ISSUER = 'http://localhost:5174';
const RESOURCE = `${ISSUER}/mcp`;
const PUBLIC_HOST = 'localhost:5174';
const CLIENT: ConnectorTestClient = {
  clientId: `${MARK}-client`,
  clientSecret: randomBytes(24).toString('hex'),
  redirectUri: 'https://client.example/callback',
  resourceUrl: RESOURCE,
};
const OAUTH_KEYS = [
  'OAUTH_ALLOWED_CLIENTS',
  'OAUTH_ISSUER',
  'OAUTH_RESOURCE_URL',
  'OAUTH_JWKS',
  'OAUTH_COOKIE_KEYS',
  'OAUTH_TOKEN_HMAC_KEY',
] as const;

/** 11 の操作に要る権限（ConnectorGuard の CONNECTOR_TOOL_PERMISSIONS の値の全て） */
const MEMBER_PERMISSIONS = [...new Set(Object.values(CONNECTOR_TOOL_PERMISSIONS))];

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
const ALL_TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;
type ToolName = (typeof ALL_TOOL_NAMES)[number];
type ReadToolName = (typeof READ_TOOL_NAMES)[number];

/** 親と子を指定する操作（親の食い違いを起こせるもの） */
const PARENT_CHILD_TOOL_NAMES: readonly ToolName[] = [
  'get_site_survey',
  'get_survey_photos',
  'get_survey_photo_original_urls',
  'get_received_quotation',
  'register_received_quotation',
];

/** 案件を指定しない操作（範囲外は記録でなく、返さない・伏せることで守る） */
const PROJECTLESS_TOOL_NAMES: readonly ToolName[] = ['list_projects', 'search_similar_prices'];

/** 読み取りの操作の出力の種別 */
const EXPORT_KINDS: Readonly<Record<ReadToolName, string>> = {
  list_projects: 'connector_project_list',
  get_project: 'connector_project_detail',
  list_site_surveys: 'connector_site_survey_list',
  get_site_survey: 'connector_site_survey_detail',
  get_survey_photos: 'connector_survey_images',
  get_survey_photo_original_urls: 'connector_original_image_urls',
  search_similar_prices: 'connector_similar_prices',
  list_received_quotations: 'connector_received_quotation_list',
  get_received_quotation: 'connector_received_quotation_detail',
};

/** 似た単価の検索で他の試験の行と混ざらないよう、明細行の単位を試験ごとにする */
const LINE_NAME = '軽量鉄骨天井下地';
const LINE_UNIT = `m2-${RUN}`;

/** 写真 10 枚の作業の写真（縮小画像が 1 枚 60,000 文字に近く、1 回に 2 枚ずつしか入らない大きさ） */
const FLOW_PHOTO_COUNT = 10;
const FLOW_PHOTO_WIDTH = 1600;
const FLOW_PHOTO_HEIGHT = 1200;

/** 注入する例外の文（結果に出てはならない中身を含む） */
const SECRET_PARTS = [
  'SELECT "passwordHash" FROM "users" WHERE "id" = $1',
  'tok_cc91_SECRET_upload_token',
  'https://r2.example.test/architrack/quotations/secret.pdf?X-Amz-Signature=deadbeef',
  '/var/lib/architrack/storage/received-quotations/secret-original.pdf',
] as const;
const INJECTED_MESSAGE = `injected failure: ${SECRET_PARTS.join(' | ')}`;

type AdminNotification = Parameters<IAdminNotificationService['notifyAllAdmins']>[0];

interface ToolErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly retryable: boolean;
  };
}

interface NewAuditLog {
  readonly action: string;
  readonly targetId: string | null;
  readonly metadata: Record<string, unknown>;
}

function oauthEnv(): Record<(typeof OAUTH_KEYS)[number], string> {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    OAUTH_ALLOWED_CLIENTS: JSON.stringify([
      {
        clientId: CLIENT.clientId,
        clientSecret: CLIENT.clientSecret,
        displayName: 'Connector Full Flow Test App',
        redirectUris: [CLIENT.redirectUri],
      },
    ]),
    OAUTH_ISSUER: ISSUER,
    OAUTH_RESOURCE_URL: RESOURCE,
    OAUTH_JWKS: JSON.stringify({
      keys: [{ ...privateKey.export({ format: 'jwk' }), kid: 'cc91-k1', use: 'sig', alg: 'RS256' }],
    }),
    OAUTH_COOKIE_KEYS: JSON.stringify([randomBytes(32).toString('hex')]),
    OAUTH_TOKEN_HMAC_KEY: randomBytes(32).toString('hex'),
  };
}

/** 結果の最初の text の塊を JSON として読む */
function bodyOf<T>(result: McpCallToolResult): T {
  const text = result.content.find((block) => block.type === 'text')?.text;
  if (text === undefined) {
    throw new Error('結果に text の塊が無い');
  }
  return JSON.parse(text) as T;
}

function textOf(result: McpCallToolResult): string {
  return result.content.map((block) => block.text ?? '').join('\n');
}

/** 固定の模様と雑音の写真（JPEG）。長辺 768px・品質 75 の縮小で base64 が約 55,000 文字になる */
async function createFlowPhoto(): Promise<Buffer> {
  const width = FLOW_PHOTO_WIDTH;
  const height = FLOW_PHOTO_HEIGHT;
  const raw = Buffer.alloc(width * height * 3);
  const noise = 20;
  let seed = 12345;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const n = (seed % (noise * 2 + 1)) - noise;
      const i = (y * width + x) * 3;
      raw[i] = Math.max(0, Math.min(255, (x * 255) / width + n));
      raw[i + 1] = Math.max(0, Math.min(255, (y * 255) / height + n));
      raw[i + 2] = Math.max(0, Math.min(255, 128 + n));
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 92 })
    .toBuffer();
}

describe('/mcp の全体を実 DB で確かめる（タスク 9.1）', () => {
  let app: Express;
  let prisma: PrismaClient;
  let flow: ConsentFlowContext;
  let fileMonitor: SecurityAnomalyMonitor;
  const fileMonitorPrefix = `test-cc91-anomaly:${RUN}:`;
  const records = createConnectorTestRecords();
  const saved = new Map<string, string | undefined>();
  const uploadedKeys: string[] = [];
  const projectIds: string[] = [];
  const anomalyPrefixes: string[] = [fileMonitorPrefix];

  /** 利用者ごとの接続（読み取りだけ・読み取りと書き込み） */
  let memberRead: { readonly userId: string; readonly target: McpTarget };
  let memberWrite: { readonly userId: string; readonly target: McpTarget };
  let noPermRead: { readonly userId: string; readonly target: McpTarget };
  let noPermWrite: { readonly userId: string; readonly target: McpTarget };

  // 範囲内の案件（2 つの member の利用者が営業担当と工事担当）と、範囲外の案件（別の利用者のもの）
  let projectInId: string;
  let projectIn2Id: string;
  let projectOutId: string;
  let projectFlowId: string;
  let surveyInId: string;
  let surveyIn2Id: string;
  let surveyOutId: string;
  let surveyFlowId: string;
  let imageInId: string;
  let imageIn2Id: string;
  let imageOutId: string;
  const flowImageIds: string[] = [];
  let quotationInId: string;
  let quotationIn2Id: string;
  let quotationOutId: string;
  let lineOutId: string;
  let lineInId: string;
  let estimateRequestIn2Id: string;

  async function cleanupData(): Promise<void> {
    const found = await prisma.project.findMany({
      where: { name: { contains: MARK } },
      select: { id: true },
    });
    const ids = [...new Set([...projectIds, ...found.map((project) => project.id)])];
    await prisma.connectorUploadSlot.deleteMany({ where: { clientId: CLIENT.clientId } });
    await prisma.receivedQuotation.deleteMany({ where: { projectId: { in: ids } } });
    await prisma.estimateRequest.deleteMany({ where: { projectId: { in: ids } } });
    // 写真は現場調査の削除に連なって消える
    await prisma.siteSurvey.deleteMany({ where: { projectId: { in: ids } } });
    await prisma.projectStatusHistory.deleteMany({ where: { projectId: { in: ids } } });
    await prisma.project.deleteMany({ where: { id: { in: ids } } });
    await prisma.tradingPartner.deleteMany({ where: { name: { contains: MARK } } });
  }

  async function deleteAnomalyKeys(prefix: string): Promise<void> {
    const client = redis.getClient();
    if (client === null) {
      return;
    }
    let cursor = '0';
    do {
      const [next, keys] = await client.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 500);
      cursor = next;
      if (keys.length > 0) {
        await client.del(...keys);
      }
    } while (cursor !== '0');
  }

  function createMonitor(
    keyPrefix: string,
    dataExportThreshold: number,
    sent: AdminNotification[]
  ): SecurityAnomalyMonitor {
    return new SecurityAnomalyMonitor({
      getRedisClient: () => redis.getClient(),
      getNotifier: () => ({
        notifyAllAdmins: async (notification: AdminNotification) => {
          sent.push(notification);
        },
      }),
      config: loadSecurityAlertConfig({
        SECURITY_ALERT_DATA_EXPORT_THRESHOLD: String(dataExportThreshold),
      }),
      keyPrefix,
    });
  }

  /** 利用者の監査ログの ID の集まり（呼び出しの前後の差を取る） */
  async function auditIdsOf(userId: string): Promise<Set<string>> {
    const logs = await prisma.auditLog.findMany({
      where: { actorId: userId },
      select: { id: true },
    });
    return new Set(logs.map((log) => log.id));
  }

  async function newAuditLogsOf(userId: string, before: Set<string>): Promise<NewAuditLog[]> {
    const logs = await prisma.auditLog.findMany({
      where: { actorId: userId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, action: true, targetId: true, metadata: true },
    });
    return logs
      .filter((log) => !before.has(log.id))
      .map((log) => ({
        action: log.action,
        targetId: log.targetId,
        metadata: (log.metadata ?? {}) as Record<string, unknown>,
      }));
  }

  /** 操作を呼び、結果と、その間に増えた監査ログを返す */
  async function callRecorded(
    who: { readonly userId: string; readonly target: McpTarget },
    name: ToolName,
    args: Record<string, unknown>
  ): Promise<{ readonly result: McpCallToolResult; readonly logs: NewAuditLog[] }> {
    const before = await auditIdsOf(who.userId);
    const result = await mcpCallTool(who.target, name, args);
    const logs = await newAuditLogsOf(who.userId, before);
    return { result, logs };
  }

  function lineItem(name: string): Record<string, unknown> {
    return { name, sortOrder: 0, quantity: 1, unitPrice: 1000 };
  }

  function registerArgs(overrides: Record<string, unknown>): Record<string, unknown> {
    return {
      projectId: projectInId,
      name: `${MARK}-登録`,
      submittedAt: '2026-11-20T00:00:00.000Z',
      vendorName: `${MARK}-業者`,
      lineItems: [lineItem(`${MARK}-登録の明細`)],
      ...overrides,
    };
  }

  function uploadSlotArgs(projectId: string): Record<string, unknown> {
    return {
      projectId,
      purpose: 'received_quotation_original',
      fileName: 'quote.pdf',
      contentType: 'application/pdf',
    };
  }

  /** 範囲内の入力 */
  function inScopeArgs(name: ToolName): Record<string, unknown> {
    switch (name) {
      case 'list_projects':
        return { search: MARK };
      case 'get_project':
        return { projectId: projectInId };
      case 'list_site_surveys':
        return { projectId: projectInId };
      case 'get_site_survey':
        return { projectId: projectInId, siteSurveyId: surveyInId };
      case 'get_survey_photos':
        return { siteSurveyId: surveyInId, imageIds: [imageInId] };
      case 'get_survey_photo_original_urls':
        return { siteSurveyId: surveyInId, imageIds: [imageInId] };
      case 'search_similar_prices':
        return { name: LINE_NAME, unit: LINE_UNIT };
      case 'list_received_quotations':
        return { projectId: projectInId };
      case 'get_received_quotation':
        return { projectId: projectInId, receivedQuotationId: quotationInId };
      case 'create_upload_slot':
        return uploadSlotArgs(projectInId);
      case 'register_received_quotation':
        return registerArgs({});
    }
  }

  /** 範囲外の案件（またはそれに属するデータ）を指す入力 */
  function outOfScopeArgs(name: ToolName): Record<string, unknown> {
    switch (name) {
      case 'list_projects':
        // 範囲外の案件の名前で探しても出ない
        return { search: `${MARK}-out` };
      case 'get_project':
        return { projectId: projectOutId };
      case 'list_site_surveys':
        return { projectId: projectOutId };
      case 'get_site_survey':
        return { projectId: projectOutId, siteSurveyId: surveyOutId };
      case 'get_survey_photos':
        return { siteSurveyId: surveyOutId, imageIds: [imageOutId] };
      case 'get_survey_photo_original_urls':
        return { siteSurveyId: surveyOutId, imageIds: [imageOutId] };
      case 'search_similar_prices':
        // 範囲内と範囲外の案件の明細行が同じ名前と単位で並ぶ
        return { name: LINE_NAME, unit: LINE_UNIT };
      case 'list_received_quotations':
        return { projectId: projectOutId };
      case 'get_received_quotation':
        return { projectId: projectOutId, receivedQuotationId: quotationOutId };
      case 'create_upload_slot':
        return uploadSlotArgs(projectOutId);
      case 'register_received_quotation':
        return registerArgs({ projectId: projectOutId });
    }
  }

  /** 範囲内の別の親に属する子を指す入力（親と子を指定する操作だけ） */
  function mismatchArgs(name: ToolName): Record<string, unknown> | null {
    switch (name) {
      case 'get_site_survey':
        return { projectId: projectInId, siteSurveyId: surveyIn2Id };
      case 'get_survey_photos':
        return { siteSurveyId: surveyInId, imageIds: [imageIn2Id] };
      case 'get_survey_photo_original_urls':
        return { siteSurveyId: surveyInId, imageIds: [imageIn2Id] };
      case 'get_received_quotation':
        return { projectId: projectInId, receivedQuotationId: quotationIn2Id };
      case 'register_received_quotation':
        return registerArgs({ estimateRequestId: estimateRequestIn2Id });
      default:
        return null;
    }
  }

  /** 範囲内の読み取りの出力の記録の案件（案件の無い種別は null） */
  function exportProjectOf(name: ReadToolName): string | null {
    return name === 'list_projects' || name === 'search_similar_prices' ? null : projectInId;
  }

  const notFoundBody: ToolErrorBody = {
    error: {
      code: 'NOT_FOUND',
      message: `${TOOL_ERROR_MESSAGES.NOT_FOUND}。同じ入力でやり直しても結果は変わりません`,
      retryable: false,
    },
  };

  beforeAll(async () => {
    for (const key of OAUTH_KEYS) {
      saved.set(key, process.env[key]);
    }
    Object.assign(process.env, oauthEnv());
    ({ default: app } = await import('../../app.js'));
    const { default: getPrismaClient } = await import('../../db.js');
    prisma = getPrismaClient();
    await initRedis();
    // 前提: 実 Redis に接続できていること（できなければ急増の検知の計数が捨てられるため赤にする）
    expect(redis.getClient()?.status).toBe('ready');
    const { getEnv } = await import('../../config/env.js');
    const { getStorageProvider, getStorageType } = await import('../../storage/index.js');
    const { seedPermissions, seedRolePermissions, seedRoles } =
      await import('../../utils/seed-helpers.js');
    if (getStorageType() !== 'local') {
      throw new Error('前提の欠落: 試験の保存先がローカル（LOCAL_STORAGE_PATH）でない');
    }
    const storage = getStorageProvider();
    if (storage === null) {
      throw new Error('前提の欠落: 保存先が設定されていない');
    }

    // 検知の観測は、この試験だけの鍵の接頭辞と通知の受け手で数える（他の試験と共有の通知を起こさない）
    fileMonitor = createMonitor(fileMonitorPrefix, 1_000_000, []);
    setSharedSecurityAnomalyMonitor(fileMonitor);

    await cleanupData();
    await seedRoles(prisma);
    await seedPermissions(prisma);
    await seedRolePermissions(prisma);

    const csrfResponse = await request(app).get('/csrf-token');
    expect(csrfResponse.status).toBe(200);
    flow = {
      app,
      prisma,
      client: CLIENT,
      csrfToken: csrfResponse.body.csrfToken as string,
      frontendOrigin: new URL(getEnv().FRONTEND_URL).origin,
    };

    const connect = async (
      permissions: readonly string[],
      scopes: readonly ('read' | 'write')[]
    ): Promise<{ readonly userId: string; readonly target: McpTarget }> => {
      const user = await createConsentingUser(prisma, records, permissions);
      const tokens = await connectExternalApp(flow, records, user, scopes);
      return { userId: user.id, target: { app, host: PUBLIC_HOST, token: tokens.accessToken } };
    };
    memberRead = await connect(MEMBER_PERMISSIONS, ['read']);
    memberWrite = await connect(MEMBER_PERMISSIONS, ['read', 'write']);
    noPermRead = await connect([], ['read']);
    noPermWrite = await connect([], ['read', 'write']);
    // 前提: member の利用者は project:read_all を持たない（範囲外の案件が在る）
    expect(MEMBER_PERMISSIONS).not.toContain('project:read_all');
    const owner = await createConsentingUser(prisma, records);

    const createProject = async (suffix: string, inScope: boolean): Promise<string> => {
      const project = await prisma.project.create({
        data: {
          name: `${MARK}-${suffix}`,
          salesPersonId: inScope ? memberRead.userId : owner.id,
          constructionPersonId: inScope ? memberWrite.userId : null,
          createdById: owner.id,
        },
        select: { id: true },
      });
      projectIds.push(project.id);
      return project.id;
    };
    projectInId = await createProject('in', true);
    projectIn2Id = await createProject('in2', true);
    projectOutId = await createProject('out', false);
    projectFlowId = await createProject('flow', true);

    const createSurvey = async (projectId: string, suffix: string): Promise<string> =>
      (
        await prisma.siteSurvey.create({
          data: { projectId, name: `${MARK}-${suffix}`, surveyDate: new Date('2026-11-20') },
          select: { id: true },
        })
      ).id;
    surveyInId = await createSurvey(projectInId, 'survey-in');
    surveyIn2Id = await createSurvey(projectIn2Id, 'survey-in2');
    surveyOutId = await createSurvey(projectOutId, 'survey-out');
    surveyFlowId = await createSurvey(projectFlowId, 'survey-flow');

    const createImage = async (
      surveyId: string,
      displayOrder: number,
      content: Buffer | null,
      size: { readonly width: number; readonly height: number }
    ): Promise<string> => {
      const originalPath = `${MARK}/${surveyId}/original-${randomUUID()}.jpg`;
      if (content !== null) {
        await storage.upload(originalPath, content, { contentType: 'image/jpeg' });
        uploadedKeys.push(originalPath);
      }
      return (
        await prisma.surveyImage.create({
          data: {
            surveyId,
            originalPath,
            thumbnailPath: `${MARK}/${surveyId}/thumb-${randomUUID()}.jpg`,
            fileName: `photo-${displayOrder}.jpg`,
            fileSize: content?.length ?? 1024,
            width: size.width,
            height: size.height,
            displayOrder,
            comment: `${MARK}-写真-${displayOrder}`,
          },
          select: { id: true },
        })
      ).id;
    };
    const small = await sharp({
      create: { width: 64, height: 48, channels: 3, background: { r: 10, g: 120, b: 200 } },
    })
      .jpeg()
      .toBuffer();
    imageInId = await createImage(surveyInId, 0, small, { width: 64, height: 48 });
    imageIn2Id = await createImage(surveyIn2Id, 0, small, { width: 64, height: 48 });
    imageOutId = await createImage(surveyOutId, 0, small, { width: 64, height: 48 });
    const flowPhoto = await createFlowPhoto();
    for (let i = 0; i < FLOW_PHOTO_COUNT; i++) {
      flowImageIds.push(
        await createImage(surveyFlowId, i, flowPhoto, {
          width: FLOW_PHOTO_WIDTH,
          height: FLOW_PHOTO_HEIGHT,
        })
      );
    }

    const createQuotation = async (
      projectId: string,
      suffix: string
    ): Promise<{ readonly id: string; readonly lineId: string }> => {
      const quotation = await prisma.receivedQuotation.create({
        data: {
          projectId,
          vendorName: `${MARK}-業者-${suffix}`,
          name: `${MARK}-見積-${suffix}`,
          submittedAt: new Date('2026-11-21T00:00:00.000Z'),
          quoteDiscriminator: '',
          lineItems: {
            create: [
              {
                sortOrder: 0,
                name: LINE_NAME,
                unit: LINE_UNIT,
                quantity: '1',
                unitPrice: '1000',
                amount: '1000',
                category: 'DIRECT',
              },
            ],
          },
        },
        select: { id: true, lineItems: { select: { id: true } } },
      });
      const lineId = quotation.lineItems[0]?.id;
      if (lineId === undefined) {
        throw new Error('前提の欠落: 明細行が作られていない');
      }
      return { id: quotation.id, lineId };
    };
    const quotationIn = await createQuotation(projectInId, 'in');
    quotationInId = quotationIn.id;
    lineInId = quotationIn.lineId;
    quotationIn2Id = (await createQuotation(projectIn2Id, 'in2')).id;
    const quotationOut = await createQuotation(projectOutId, 'out');
    quotationOutId = quotationOut.id;
    lineOutId = quotationOut.lineId;

    const tradingPartner = await prisma.tradingPartner.create({
      data: {
        name: `${MARK}-partner`,
        nameKana: 'テストキョウリョクギョウシャ',
        address: `${MARK}-東京都千代田区1-1-1`,
        email: `cc91-partner-${RUN}@example.com`,
        types: { create: [{ type: 'SUBCONTRACTOR' }] },
      },
      select: { id: true },
    });
    estimateRequestIn2Id = (
      await prisma.estimateRequest.create({
        data: {
          projectId: projectIn2Id,
          tradingPartnerId: tradingPartner.id,
          name: `${MARK}-in2-request`,
        },
        select: { id: true },
      })
    ).id;
  }, 240_000);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    setSharedSecurityAnomalyMonitor(null);
    const { getStorageProvider } = await import('../../storage/index.js');
    const storage = getStorageProvider();
    for (const key of uploadedKeys) {
      await storage?.delete(key);
    }
    await cleanupData();
    await cleanupConnectorTestData(prisma, [CLIENT.clientId], records);
    for (const prefix of anomalyPrefixes) {
      await deleteAnomalyKeys(prefix);
    }
    await redis.disconnect();
    for (const [key, value] of saved) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  describe.each([
    { label: '読み取りだけの接続', connection: () => memberRead, writable: false },
    { label: '書き込みの接続', connection: () => memberWrite, writable: true },
  ])('$label で範囲内（2.1, 3.1）', ({ connection, writable }) => {
    it.each(READ_TOOL_NAMES)(
      '%s は結果を返し、出力を外部アプリつきで 1 件記録する',
      async (name) => {
        const { result, logs } = await callRecorded(connection(), name, inScopeArgs(name));

        expect({ name, isError: result.isError === true }).toEqual({ name, isError: false });
        expect(logs.map((log) => log.action)).toEqual(['DATA_EXPORTED']);
        expect(logs[0]?.metadata).toEqual(
          expect.objectContaining({
            kind: EXPORT_KINDS[name],
            projectId: exportProjectOf(name),
            externalClientId: CLIENT.clientId,
          })
        );
        const text = textOf(result);
        if (name === 'list_projects') {
          expect(text).toContain(projectInId);
        }
        if (name === 'search_similar_prices') {
          expect(text).toContain(lineInId);
        }
      }
    );

    if (writable) {
      it('create_upload_slot はアップロード先を発行し、発行の監査を外部アプリつきで残す', async () => {
        const { result, logs } = await callRecorded(
          memberWrite,
          'create_upload_slot',
          inScopeArgs('create_upload_slot')
        );

        expect(result.isError).not.toBe(true);
        const { slotId } = bodyOf<{ slotId: string }>(result);
        expect(await prisma.connectorUploadSlot.count({ where: { id: slotId } })).toBe(1);
        expect(logs.map((log) => log.action)).toEqual(['CONNECTOR_UPLOAD_ISSUED']);
        expect(logs[0]?.metadata).toEqual(
          expect.objectContaining({ externalClientId: CLIENT.clientId, projectId: projectInId })
        );
      });

      it('register_received_quotation は受領見積書を登録し、作成の監査に外部アプリを残す', async () => {
        const { result, logs } = await callRecorded(
          memberWrite,
          'register_received_quotation',
          inScopeArgs('register_received_quotation')
        );

        expect(result.isError).not.toBe(true);
        const { receivedQuotationId } = bodyOf<{ receivedQuotationId: string }>(result);
        const stored = await prisma.receivedQuotation.findUnique({
          where: { id: receivedQuotationId },
          select: { projectId: true },
        });
        expect(stored?.projectId).toBe(projectInId);
        expect(logs.map((log) => log.action)).toEqual(['RECEIVED_QUOTATION_CREATED']);
        expect(JSON.stringify(logs[0]?.metadata)).toContain(CLIENT.clientId);
      });
    }
  });

  describe.each([
    { label: '読み取りだけの接続', connection: () => memberRead, writable: false },
    { label: '書き込みの接続', connection: () => memberWrite, writable: true },
  ])('$label で範囲外（2.4, 3.4）', ({ connection, writable }) => {
    const projectBound = (writable ? ALL_TOOL_NAMES : READ_TOOL_NAMES).filter(
      (name) => !PROJECTLESS_TOOL_NAMES.includes(name)
    );

    it.each(projectBound)(
      '%s は「存在しない」を返し、範囲外の参照を外部アプリつきで記録し、出力を記録しない',
      async (name) => {
        const slotsBefore = await prisma.connectorUploadSlot.count({
          where: { clientId: CLIENT.clientId },
        });
        const quotationsBefore = await prisma.receivedQuotation.count({
          where: { projectId: projectOutId },
        });

        const { result, logs } = await callRecorded(connection(), name, outOfScopeArgs(name));

        expect(result.isError).toBe(true);
        expect(bodyOf<ToolErrorBody>(result)).toEqual(notFoundBody);
        expect(logs.map((log) => log.action)).toEqual(['PROJECT_SCOPE_DENIED']);
        expect(logs[0]?.targetId).toBe(projectOutId);
        expect(logs[0]?.metadata).toEqual(
          expect.objectContaining({ externalClientId: CLIENT.clientId })
        );
        // 範囲外の案件を特定できる値を返さない
        const text = textOf(result);
        for (const hidden of [projectOutId, surveyOutId, imageOutId, quotationOutId]) {
          expect(text).not.toContain(hidden);
        }
        // 書き込みは何も作らない
        expect(
          await prisma.connectorUploadSlot.count({ where: { clientId: CLIENT.clientId } })
        ).toBe(slotsBefore);
        expect(await prisma.receivedQuotation.count({ where: { projectId: projectOutId } })).toBe(
          quotationsBefore
        );
      }
    );

    it('list_projects は範囲外の案件を一覧に出さず、範囲外の参照の記録も残さない', async () => {
      const { result, logs } = await callRecorded(
        connection(),
        'list_projects',
        outOfScopeArgs('list_projects')
      );

      expect(result.isError).not.toBe(true);
      expect(textOf(result)).not.toContain(projectOutId);
      expect(logs.map((log) => log.action)).toEqual(['DATA_EXPORTED']);
      expect(logs[0]?.metadata).toEqual(
        expect.objectContaining({ itemCount: 0, externalClientId: CLIENT.clientId })
      );
    });

    it('search_similar_prices は範囲外の案件の候補の案件と受領見積書を伏せる', async () => {
      const { result, logs } = await callRecorded(
        connection(),
        'search_similar_prices',
        outOfScopeArgs('search_similar_prices')
      );

      expect(result.isError).not.toBe(true);
      const { candidates } = bodyOf<{
        candidates: ReadonlyArray<{
          lineItemId: string;
          projectId: string | null;
          projectName: string;
          receivedQuotationId: string | null;
        }>;
      }>(result);
      expect(candidates.find((candidate) => candidate.lineItemId === lineOutId)).toEqual(
        expect.objectContaining({
          projectId: null,
          projectName: OTHER_PROJECT_NAME,
          receivedQuotationId: null,
        })
      );
      const text = textOf(result);
      expect(text).not.toContain(projectOutId);
      expect(text).not.toContain(quotationOutId);
      expect(logs.map((log) => log.action)).toEqual(['DATA_EXPORTED']);
    });
  });

  describe.each([
    { label: '読み取りだけの接続', connection: () => memberRead, writable: false },
    { label: '書き込みの接続', connection: () => memberWrite, writable: true },
  ])('$label で親の食い違い（2.5）', ({ connection, writable }) => {
    const names = (writable ? ALL_TOOL_NAMES : READ_TOOL_NAMES).filter((name) =>
      PARENT_CHILD_TOOL_NAMES.includes(name)
    );

    it('親と子を指定する操作は固定の 5 件（他の 6 件は親と子を指定しない）', () => {
      const withMismatch = ALL_TOOL_NAMES.filter((name) => mismatchArgs(name) !== null);
      expect(withMismatch).toEqual([...PARENT_CHILD_TOOL_NAMES]);
    });

    it.each(names)(
      '%s は範囲外と同じ「存在しない」を返し、範囲内の食い違いでは何も記録しない',
      async (name) => {
        const args = mismatchArgs(name);
        if (args === null) {
          throw new Error(`${name} に親の食い違いの入力が無い`);
        }
        const quotationsBefore = await prisma.receivedQuotation.count({
          where: { projectId: { in: [projectInId, projectIn2Id] } },
        });

        const { result, logs } = await callRecorded(connection(), name, args);

        expect(result.isError).toBe(true);
        expect(bodyOf<ToolErrorBody>(result)).toEqual(notFoundBody);
        expect(logs).toEqual([]);
        const text = textOf(result);
        for (const hidden of [surveyIn2Id, imageIn2Id, quotationIn2Id, estimateRequestIn2Id]) {
          expect(text).not.toContain(hidden);
        }
        expect(
          await prisma.receivedQuotation.count({
            where: { projectId: { in: [projectInId, projectIn2Id] } },
          })
        ).toBe(quotationsBefore);
      }
    );
  });

  describe.each([
    { label: '読み取りだけの接続', connection: () => noPermRead, writable: false },
    { label: '書き込みの接続', connection: () => noPermWrite, writable: true },
  ])('$label で権限が無い（2.3, 3.4）', ({ connection, writable }) => {
    it.each(writable ? ALL_TOOL_NAMES : READ_TOOL_NAMES)(
      '%s は「権限が無い」を返し、権限の拒否を外部アプリつきで記録する',
      async (name) => {
        const { result, logs } = await callRecorded(connection(), name, inScopeArgs(name));

        expect(result.isError).toBe(true);
        expect(bodyOf<ToolErrorBody>(result).error).toEqual({
          code: 'FORBIDDEN',
          message: `${TOOL_ERROR_MESSAGES.FORBIDDEN}。同じ入力でやり直しても結果は変わりません`,
          retryable: false,
        });
        expect(logs.map((log) => log.action)).toEqual(['PERMISSION_CHECK_FAILED']);
        expect(logs[0]?.targetId).toBe(CONNECTOR_TOOL_PERMISSIONS[name]);
        expect(logs[0]?.metadata).toEqual(
          expect.objectContaining({
            required: CONNECTOR_TOOL_PERMISSIONS[name],
            externalClientId: CLIENT.clientId,
          })
        );
      }
    );
  });

  describe('読み取りだけの接続の書き込みの操作（2.1）', () => {
    const cases = WRITE_TOOL_NAMES.flatMap((name) => [
      { name, label: '範囲内', who: () => memberRead, args: () => inScopeArgs(name) },
      { name, label: '範囲外', who: () => memberRead, args: () => outOfScopeArgs(name) },
      { name, label: '権限が無い', who: () => noPermRead, args: () => inScopeArgs(name) },
      ...(name === 'register_received_quotation'
        ? [
            {
              name,
              label: '親の食い違い',
              who: () => memberRead,
              args: () => mismatchArgs(name) ?? {},
            },
          ]
        : []),
    ]);

    it.each(cases)(
      '$name（$label）は判定の前に 403 の step-up になり、範囲外も権限の拒否も記録しない',
      async ({ name, who, args }) => {
        const { userId, target } = who();
        const before = await auditIdsOf(userId);
        const slotsBefore = await prisma.connectorUploadSlot.count({ where: { userId } });

        const response = await mcpCallToolRaw(target, name, args());

        expect(response.status).toBe(403);
        expect(response.headers['www-authenticate'] ?? '').toContain('insufficient_scope');
        const logs = await newAuditLogsOf(userId, before);
        // 記録は範囲の不足（scope:write）の 1 件だけで、操作の権限・閲覧範囲の判定に届いていない
        expect(logs.map((log) => [log.action, log.targetId])).toEqual([
          ['PERMISSION_CHECK_FAILED', 'scope:write'],
        ]);
        expect(await prisma.connectorUploadSlot.count({ where: { userId } })).toBe(slotsBefore);
      }
    );
  });

  describe('データの出力の急増の検知（3.5）', () => {
    it('Claude 経由の読み取りは呼び出し 1 回で 1 件として利用者ごとに数えられ、閾値を超えると通知される', async () => {
      const prefix = `test-cc91-anomaly-burst:${randomUUID()}:`;
      anomalyPrefixes.push(prefix);
      const sent: AdminNotification[] = [];
      const threshold = 3;
      const monitor = createMonitor(prefix, threshold, sent);
      setSharedSecurityAnomalyMonitor(monitor);
      try {
        const client = redis.getClient();
        if (client === null) {
          throw new Error('前提の欠落: Redis のクライアントが無い');
        }
        const countOf = async (): Promise<number> => {
          const keys: string[] = [];
          let cursor = '0';
          do {
            const [next, found] = await client.scan(
              cursor,
              'MATCH',
              `${prefix}data_export:user:${memberRead.userId}:*`,
              'COUNT',
              500
            );
            cursor = next;
            // 分ごとの桶（末尾が分の番号）だけを数える（送信元・利用者・信号の順位の集合を除く）
            keys.push(...found.filter((key) => /:\d+$/.test(key)));
          } while (cursor !== '0');
          if (keys.length === 0) {
            return 0;
          }
          const values = await client.mget(...keys);
          return values.reduce((sum, value) => sum + (value === null ? 0 : Number(value)), 0);
        };

        // 複数件を返す操作（写真 1 枚・明細行・一覧）を含め、呼び出し 1 回が 1 件になる
        const calls: ReadonlyArray<readonly [ReadToolName, Record<string, unknown>]> = [
          ['list_projects', inScopeArgs('list_projects')],
          ['get_survey_photos', inScopeArgs('get_survey_photos')],
          ['get_received_quotation', inScopeArgs('get_received_quotation')],
          ['list_site_surveys', inScopeArgs('list_site_surveys')],
        ];
        for (const [index, [name, args]] of calls.entries()) {
          const result = await mcpCallTool(memberRead.target, name, args);
          expect({ name, isError: result.isError === true }).toEqual({ name, isError: false });
          await monitor.flush();
          expect(await countOf()).toBe(index + 1);
          // 閾値（3 件）を超えた 4 件目で初めて通知する
          expect(sent).toHaveLength(index + 1 > threshold ? 1 : 0);
        }

        const lines = sent[0]?.lines.join('\n') ?? '';
        expect(lines).toContain('data_export');
        expect(lines).toContain(`対象の利用者 ID: ${memberRead.userId}`);
        expect(lines).toContain(`件数: ${calls.length} 件（閾値 ${threshold} 件）`);
      } finally {
        await monitor.flush();
        setSharedSecurityAnomalyMonitor(fileMonitor);
      }
    });
  });

  describe('サーバーの側の失敗（4.5, 3.6）', () => {
    const injectedError = (): Error => new Error(INJECTED_MESSAGE);

    /** 操作の途中（判定の後の業務のサービス、書き込みは保存のトランザクションの中）で投げさせる */
    function injectFailure(name: ToolName): void {
      switch (name) {
        case 'list_projects':
          vi.spyOn(ProjectService.prototype, 'getProjects').mockRejectedValue(injectedError());
          return;
        case 'get_project':
          vi.spyOn(ProjectService.prototype, 'getProject').mockRejectedValue(injectedError());
          return;
        case 'list_site_surveys':
          vi.spyOn(SiteSurveyService.prototype, 'findByProjectId').mockRejectedValue(
            injectedError()
          );
          return;
        case 'get_site_survey':
        case 'get_survey_photos':
        case 'get_survey_photo_original_urls':
          vi.spyOn(SiteSurveyService.prototype, 'findById').mockRejectedValue(injectedError());
          return;
        case 'search_similar_prices':
          vi.spyOn(SimilarPriceService.prototype, 'search').mockRejectedValue(injectedError());
          return;
        case 'list_received_quotations':
          vi.spyOn(ReceivedQuotationService.prototype, 'findByProjectId').mockRejectedValue(
            injectedError()
          );
          return;
        case 'get_received_quotation':
          vi.spyOn(ReceivedQuotationService.prototype, 'findById').mockRejectedValue(
            injectedError()
          );
          return;
        case 'create_upload_slot':
        case 'register_received_quotation': {
          // 保存と同じトランザクションの中の監査ログの書き込みで投げる（他の監査ログはそのまま書く）
          const failingAction =
            name === 'create_upload_slot'
              ? 'CONNECTOR_UPLOAD_ISSUED'
              : 'RECEIVED_QUOTATION_CREATED';
          const original = AuditLogService.prototype.createLog;
          vi.spyOn(AuditLogService.prototype, 'createLog').mockImplementation(function (
            this: AuditLogService,
            input,
            tx
          ) {
            if (input.action === failingAction) {
              return Promise.reject(injectedError());
            }
            return original.call(this, input, tx);
          });
          return;
        }
      }
    }

    it.each(ALL_TOOL_NAMES)(
      '%s は内部の失敗の決まりの文を返し、例外の中身を出さず、何も保存しない',
      async (name) => {
        const slotsBefore = await prisma.connectorUploadSlot.count({
          where: { userId: memberWrite.userId },
        });
        const quotationsBefore = await prisma.receivedQuotation.count({
          where: { projectId: projectInId },
        });
        const lineItemsBefore = await prisma.receivedQuotationLineItem.count({
          where: { receivedQuotation: { projectId: projectInId } },
        });
        injectFailure(name);

        const { result, logs } = await callRecorded(memberWrite, name, inScopeArgs(name));

        expect(result.isError).toBe(true);
        expect(bodyOf<ToolErrorBody>(result)).toEqual({
          error: { code: 'INTERNAL', message: TOOL_ERROR_MESSAGES.INTERNAL, retryable: true },
        });
        const text = textOf(result);
        expect(text).not.toContain('injected failure');
        for (const secret of SECRET_PARTS) {
          expect(text).not.toContain(secret);
        }
        // 読み取りは出力を記録せず、書き込みは行も監査も残さない
        expect(logs).toEqual([]);
        expect(
          await prisma.connectorUploadSlot.count({ where: { userId: memberWrite.userId } })
        ).toBe(slotsBefore);
        expect(await prisma.receivedQuotation.count({ where: { projectId: projectInId } })).toBe(
          quotationsBefore
        );
        expect(
          await prisma.receivedQuotationLineItem.count({
            where: { receivedQuotation: { projectId: projectInId } },
          })
        ).toBe(lineItemsBefore);
      }
    );
  });

  describe('写真 10 枚の調査の作業の呼び出しの回数（4.5）', () => {
    it('詳細 → 写真のまとめ取りと続き → 原寸の URL が、初めの接続を除いて 7 回以内で済む', async () => {
      // 初めの接続（数えない）
      await mcpInitialize(memberRead.target);
      const listed = (await mcpListTools(memberRead.target)).map((tool) => tool.name);
      expect([...listed].sort()).toEqual([...ALL_TOOL_NAMES].sort());

      let calls = 0;
      const call = async (
        name: ReadToolName,
        args: Record<string, unknown>
      ): Promise<McpCallToolResult> => {
        calls += 1;
        const result = await mcpCallTool(memberRead.target, name, args);
        expect({ name, isError: result.isError === true }).toEqual({ name, isError: false });
        return result;
      };

      // 詳細：写真 10 枚の識別子・コメント・注釈の要約を 1 回で得る
      const detail = bodyOf<{
        photos: ReadonlyArray<{ imageId: string }>;
        nextCursor?: string;
      }>(await call('get_site_survey', { projectId: projectFlowId, siteSurveyId: surveyFlowId }));
      expect(detail.photos.map((photo) => photo.imageId)).toEqual(flowImageIds);
      expect(detail.nextCursor).toBeUndefined();

      // 写真：10 枚を渡し、入らなかった分は remainingImageIds で続ける
      let remaining: readonly string[] = detail.photos.map((photo) => photo.imageId);
      const received: Array<{ imageId: string; imageOmitted?: unknown }> = [];
      let imageBlocks = 0;
      let photoCalls = 0;
      while (remaining.length > 0 && photoCalls < FLOW_PHOTO_COUNT) {
        photoCalls += 1;
        const result = await call('get_survey_photos', {
          siteSurveyId: surveyFlowId,
          imageIds: remaining,
        });
        const body = bodyOf<{
          photos: Array<{ imageId: string; imageOmitted?: unknown }>;
          remainingImageIds: string[];
        }>(result);
        expect(body.photos.length).toBeGreaterThan(0);
        received.push(...body.photos);
        imageBlocks += result.content.filter((block) => block.type === 'image').length;
        remaining = body.remainingImageIds;
      }
      expect(remaining).toEqual([]);
      expect(received.map((photo) => photo.imageId)).toEqual(flowImageIds);
      expect(received.filter((photo) => photo.imageOmitted !== undefined)).toEqual([]);
      expect(imageBlocks).toBe(FLOW_PHOTO_COUNT);
      // 縮小画像が 1 枚約 55,000 文字で 1 回に 2 枚しか入らない最悪の場合を通り、ちょうど 5 回になる
      expect(photoCalls).toBe(5);

      // 原寸の URL：調査の全写真を 1 回で得る
      const urls = bodyOf<{
        photos: ReadonlyArray<{ imageId: string; url: string }>;
        nextCursor?: string;
      }>(await call('get_survey_photo_original_urls', { siteSurveyId: surveyFlowId }));
      expect(urls.photos.map((photo) => photo.imageId)).toEqual(flowImageIds);
      expect(urls.nextCursor).toBeUndefined();

      expect(calls).toBeLessThanOrEqual(7);
    });
  });
});
