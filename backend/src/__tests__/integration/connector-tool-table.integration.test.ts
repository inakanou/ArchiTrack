/**
 * @fileoverview 本物の操作の表を /mcp を通して確かめる統合の試験（claude-connector タスク 7）
 *
 * app.ts が組み立てた connector（操作の表・既存の部品・アップロード先のサービス）に、既存の同意の流れで得た
 * 外部アプリのトークンで JSON-RPC を送る（試験の手助けは connector-mcp-client.ts）。実 DB とローカルの保存先を使う。
 * - 操作の一覧（tools/list）が固定の 11 件で、更新・削除・読取の確認の戻しの操作が無い（10.13）
 * - 一覧に範囲が示され（説明の末尾と readOnlyHint）、create_upload_slot の contentType の enum が出る（1.5）
 * - 読み取りの集まりが固定の 9 件であることを先に確かめてから、9 件すべてを最小の結果（一覧は 0 件、
 *   詳細と写真は 1 件、原寸の URL は写真 0 枚の調査）で呼び、それぞれが外部アプリつきで出力を記録する（3.1）
 * - 読み取りの接続で書き込みの操作を呼ぶと 403 の step-up になり、操作を実行しない（2.2）
 *
 * Design: McpServerFactory、mountConnector と ConnectorConfig、runTool、Testing Strategy
 *
 * @requirement claude-connector/REQ-1.5
 * @requirement claude-connector/REQ-2.2
 * @requirement claude-connector/REQ-3.1
 * @requirement claude-connector/REQ-10.13
 */

import { generateKeyPairSync, randomBytes, randomUUID } from 'crypto';
import type { Express } from 'express';
import request from 'supertest';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { ALLOWED_MIME_TYPES } from '../../schemas/received-quotation.schema.js';
import {
  cleanupConnectorTestData,
  connectExternalApp,
  createConnectorTestRecords,
  createConsentingUser,
  mcpCallTool,
  mcpCallToolRaw,
  mcpListTools,
  type ConnectorTestClient,
  type ConsentFlowContext,
  type McpTarget,
  type McpToolListEntry,
} from './connector-mcp-client.js';

const MARK = 'test-cc7-tool-table';
const ISSUER = 'http://localhost:5174';
const RESOURCE = `${ISSUER}/mcp`;
const PUBLIC_HOST = 'localhost:5174';
const METADATA_URL = `${ISSUER}/.well-known/oauth-protected-resource/mcp`;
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

/** 読み取りの操作に要る権限（ConnectorGuard の CONNECTOR_TOOL_PERMISSIONS の読み取りの分） */
const READ_PERMISSIONS = [
  'project:read',
  'site_survey:read',
  'estimate_request:read',
  'estimate:update',
] as const;

/** 固定の操作の名前（読み取りの 9 件） */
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

/** 固定の操作の名前（書き込みの 2 件） */
const WRITE_TOOL_NAMES = ['create_upload_slot', 'register_received_quotation'] as const;

function oauthEnv(): Record<(typeof OAUTH_KEYS)[number], string> {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    OAUTH_ALLOWED_CLIENTS: JSON.stringify([
      {
        clientId: CLIENT.clientId,
        clientSecret: CLIENT.clientSecret,
        displayName: 'Connector Tool Table Test App',
        redirectUris: [CLIENT.redirectUri],
      },
    ]),
    OAUTH_ISSUER: ISSUER,
    OAUTH_RESOURCE_URL: RESOURCE,
    OAUTH_JWKS: JSON.stringify({
      keys: [{ ...privateKey.export({ format: 'jwk' }), kid: 'cc7-k1', use: 'sig', alg: 'RS256' }],
    }),
    OAUTH_COOKIE_KEYS: JSON.stringify([randomBytes(32).toString('hex')]),
    OAUTH_TOKEN_HMAC_KEY: randomBytes(32).toString('hex'),
  };
}

function toolNamed(tools: readonly McpToolListEntry[], name: string): McpToolListEntry {
  const tool = tools.find((candidate) => candidate.name === name);
  if (tool === undefined) {
    throw new Error(`操作の一覧に ${name} が無い`);
  }
  return tool;
}

describe('本物の操作の表を /mcp を通して確かめる（タスク7）', () => {
  let app: Express;
  let prisma: PrismaClient;
  let flow: ConsentFlowContext;
  const records = createConnectorTestRecords();
  const saved = new Map<string, string | undefined>();
  const uploadedKeys: string[] = [];
  const projectIds: string[] = [];

  let userId: string;
  let readTarget: McpTarget;
  let projectId: string;
  let emptyProjectId: string;
  let surveyId: string;
  let emptySurveyId: string;
  let imageId: string;
  let quotationId: string;

  async function cleanupData(): Promise<void> {
    const found = await prisma.project.findMany({
      where: { name: { contains: MARK } },
      select: { id: true },
    });
    const ids = [...new Set([...projectIds, ...found.map((project) => project.id)])];
    await prisma.receivedQuotation.deleteMany({ where: { projectId: { in: ids } } });
    // 写真は現場調査の削除に連なって消える
    await prisma.siteSurvey.deleteMany({ where: { projectId: { in: ids } } });
    await prisma.projectStatusHistory.deleteMany({ where: { projectId: { in: ids } } });
    await prisma.project.deleteMany({ where: { id: { in: ids } } });
  }

  beforeAll(async () => {
    for (const key of OAUTH_KEYS) {
      saved.set(key, process.env[key]);
    }
    Object.assign(process.env, oauthEnv());
    ({ default: app } = await import('../../app.js'));
    const { default: getPrismaClient } = await import('../../db.js');
    prisma = getPrismaClient();
    const redisModule = await import('../../redis.js');
    await redisModule.initRedis();
    expect(redisModule.default.getClient()?.status).toBe('ready');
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

    const user = await createConsentingUser(prisma, records, READ_PERMISSIONS);
    userId = user.id;
    const tokens = await connectExternalApp(flow, records, user, ['read']);
    readTarget = { app, host: PUBLIC_HOST, token: tokens.accessToken };

    // 利用者が営業担当の案件（閲覧範囲の中）。片方は現場調査も受領見積書も持たない
    const createProject = async (suffix: string): Promise<string> => {
      const project = await prisma.project.create({
        data: { name: `${MARK}-${suffix}`, salesPersonId: userId, createdById: userId },
        select: { id: true },
      });
      projectIds.push(project.id);
      return project.id;
    };
    projectId = await createProject('main');
    emptyProjectId = await createProject('empty');

    const createSurvey = async (suffix: string): Promise<string> =>
      (
        await prisma.siteSurvey.create({
          data: { projectId, name: `${MARK}-${suffix}`, surveyDate: new Date('2026-11-20') },
          select: { id: true },
        })
      ).id;
    surveyId = await createSurvey('one-photo');
    emptySurveyId = await createSurvey('no-photo');

    const originalPath = `${MARK}/${surveyId}/original-${randomUUID()}.png`;
    imageId = (
      await prisma.surveyImage.create({
        data: {
          surveyId,
          originalPath,
          thumbnailPath: `${MARK}/${surveyId}/thumb.jpg`,
          fileName: 'photo.png',
          fileSize: 1024,
          width: 64,
          height: 48,
          displayOrder: 0,
        },
        select: { id: true },
      })
    ).id;
    const png = await sharp({
      create: { width: 64, height: 48, channels: 3, background: { r: 10, g: 120, b: 200 } },
    })
      .png()
      .toBuffer();
    await storage.upload(originalPath, png, { contentType: 'image/png' });
    uploadedKeys.push(originalPath);

    quotationId = (
      await prisma.receivedQuotation.create({
        data: {
          projectId,
          vendorName: `${MARK}-業者`,
          name: `${MARK}-見積`,
          submittedAt: new Date('2026-11-21T00:00:00.000Z'),
          quoteDiscriminator: '',
        },
        select: { id: true },
      })
    ).id;
    await prisma.receivedQuotationLineItem.create({
      data: {
        receivedQuotationId: quotationId,
        sortOrder: 0,
        name: `${MARK}-明細`,
        unit: '式',
        quantity: '1',
        unitPrice: '1000',
        amount: '1000',
      },
    });
  }, 120_000);

  afterAll(async () => {
    const { getStorageProvider } = await import('../../storage/index.js');
    const storage = getStorageProvider();
    for (const key of uploadedKeys) {
      await storage?.delete(key);
    }
    await cleanupData();
    await cleanupConnectorTestData(prisma, [CLIENT.clientId], records);
    const { default: redis } = await import('../../redis.js');
    await redis.disconnect();
    for (const [key, value] of saved) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  describe('操作の一覧（1.5, 10.13）', () => {
    it('固定の 11 件だけを示し、受領見積書の更新・削除・読取の確認の戻しの操作が無い', async () => {
      const tools = await mcpListTools(readTarget);
      const names = tools.map((tool) => tool.name);

      expect(names).toHaveLength(11);
      expect([...names].sort()).toEqual([...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES].sort());
      for (const name of names) {
        expect(name).not.toMatch(/update|delete|remove|edit|revert|unconfirm|reset|undo/);
      }
    });

    it('読み取りだけの接続にも書き込みの操作を示し、それぞれに範囲を示す', async () => {
      const tools = await mcpListTools(readTarget);

      for (const name of READ_TOOL_NAMES) {
        const tool = toolNamed(tools, name);
        expect(tool.description).toMatch(/（範囲：読み取り）$/);
        expect(tool.annotations).toEqual(expect.objectContaining({ readOnlyHint: true }));
      }
      for (const name of WRITE_TOOL_NAMES) {
        const tool = toolNamed(tools, name);
        expect(tool.description).toMatch(/（範囲：書き込み）$/);
        expect(tool.annotations).toEqual(expect.objectContaining({ readOnlyHint: false }));
      }
    });

    it('create_upload_slot の contentType に、受領見積書の原本の種類の enum が出る', async () => {
      const tools = await mcpListTools(readTarget);
      const schema = toolNamed(tools, 'create_upload_slot').inputSchema as {
        properties?: Record<string, { enum?: unknown }>;
        required?: unknown;
      };

      expect(schema.properties?.contentType?.enum).toEqual([...ALLOWED_MIME_TYPES]);
      expect(schema.required).toEqual(expect.arrayContaining(['contentType']));
    });
  });

  describe('読み取りの操作の出力の記録（3.1）', () => {
    it('9 件すべてが最小の結果でも、外部アプリつきで出力を記録する', async () => {
      // 先に、読み取りの集まりが固定の 9 件であることを確かめる（空回りで緑にしない）
      const listed = await mcpListTools(readTarget);
      const readNames = listed
        .filter((tool) => tool.annotations?.readOnlyHint === true)
        .map((tool) => tool.name);
      expect([...readNames].sort()).toEqual([...READ_TOOL_NAMES].sort());

      const cases: ReadonlyArray<{
        readonly name: (typeof READ_TOOL_NAMES)[number];
        readonly args: Record<string, unknown>;
        readonly kind: string;
        readonly itemCount: number;
      }> = [
        // 一覧は 0 件
        {
          name: 'list_projects',
          args: { search: `${MARK}-no-match-${randomUUID()}` },
          kind: 'connector_project_list',
          itemCount: 0,
        },
        {
          name: 'list_site_surveys',
          args: { projectId: emptyProjectId },
          kind: 'connector_site_survey_list',
          itemCount: 0,
        },
        {
          name: 'list_received_quotations',
          args: { projectId: emptyProjectId },
          kind: 'connector_received_quotation_list',
          itemCount: 0,
        },
        {
          name: 'search_similar_prices',
          // 接頭辞を付けると、前提で作る明細の名前との近さがしきい値の前後になり、まれに一致する
          args: { name: randomUUID() },
          kind: 'connector_similar_prices',
          itemCount: 0,
        },
        // 詳細と写真は 1 件
        {
          name: 'get_project',
          args: { projectId },
          kind: 'connector_project_detail',
          itemCount: 1,
        },
        {
          name: 'get_site_survey',
          args: { projectId, siteSurveyId: surveyId },
          kind: 'connector_site_survey_detail',
          itemCount: 1,
        },
        {
          name: 'get_survey_photos',
          args: { siteSurveyId: surveyId, imageIds: [imageId] },
          kind: 'connector_survey_images',
          itemCount: 1,
        },
        {
          name: 'get_received_quotation',
          args: { projectId, receivedQuotationId: quotationId },
          kind: 'connector_received_quotation_detail',
          itemCount: 1,
        },
        // 原寸の URL は写真 0 枚の調査
        {
          name: 'get_survey_photo_original_urls',
          args: { siteSurveyId: emptySurveyId },
          kind: 'connector_original_image_urls',
          itemCount: 0,
        },
      ];
      expect(cases.map((c) => c.name).sort()).toEqual([...readNames].sort());

      for (const { name, args, kind, itemCount } of cases) {
        const before = await prisma.auditLog.count({
          where: { actorId: userId, action: 'DATA_EXPORTED' },
        });

        const result = await mcpCallTool(readTarget, name, args);

        expect({ name, isError: result.isError === true }).toEqual({ name, isError: false });
        const logs = await prisma.auditLog.findMany({
          where: { actorId: userId, action: 'DATA_EXPORTED' },
          orderBy: { createdAt: 'desc' },
        });
        expect({ name, added: logs.length - before }).toEqual({ name, added: 1 });
        expect(logs[0]?.metadata).toEqual(
          expect.objectContaining({ kind, itemCount, externalClientId: CLIENT.clientId })
        );
      }

      const kinds = (
        await prisma.auditLog.findMany({
          where: { actorId: userId, action: 'DATA_EXPORTED' },
          select: { metadata: true },
        })
      ).map((log) => (log.metadata as { kind?: unknown } | null)?.kind);
      expect([...kinds].sort()).toEqual(cases.map((c) => c.kind).sort());
    });
  });

  describe('書き込みの範囲の不足（2.2）', () => {
    it.each(WRITE_TOOL_NAMES)(
      '読み取りの接続で %s を呼ぶと 403 の step-up を返し、操作を実行しない',
      async (name) => {
        const args =
          name === 'create_upload_slot'
            ? {
                projectId,
                purpose: 'received_quotation_original',
                fileName: 'quote.pdf',
                contentType: 'application/pdf',
              }
            : {};

        const response = await mcpCallToolRaw(readTarget, name, args);

        expect(response.status).toBe(403);
        const challenge = response.headers['www-authenticate'] ?? '';
        expect(challenge).toMatch(/^Bearer /);
        expect(challenge).toContain('error="insufficient_scope"');
        expect(challenge).toContain('scope="read write"');
        expect(challenge).toContain(`resource_metadata="${METADATA_URL}"`);
        expect(
          await prisma.auditLog.count({
            where: { actorId: userId, action: 'CONNECTOR_UPLOAD_ISSUED' },
          })
        ).toBe(0);
        expect(await prisma.connectorUploadSlot.count({ where: { userId } })).toBe(0);
        expect(
          await prisma.receivedQuotation.count({ where: { projectId, id: { not: quotationId } } })
        ).toBe(0);
      }
    );
  });
});
