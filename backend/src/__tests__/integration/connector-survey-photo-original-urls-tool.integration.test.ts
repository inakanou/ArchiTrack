/**
 * @fileoverview 写真の原寸の期限付き URL をまとめて発行する操作（get_survey_photo_original_urls）の
 * 統合検証（claude-connector タスク 4.4）
 *
 * テスト用の実データベースと、ローカルの保存先（画面の経路と同じ `/storage` の配信）で、
 * 操作の実行（`execute`）を呼び出しの文脈で直に呼んで確かめる。URL の発行は画面と同じ `SignedUrlService`。
 * /mcp の操作の表への登録と /mcp を通した確かめは結合のタスク（7）が持つ。
 * - 発行した URL は、利用者のトークンなしで原画像を返す（7.1, 7.5）
 * - 閲覧範囲の外・別の現場調査・論理削除の写真には発行せず、全体を NOT_FOUND にする（7.4, 2.5）
 * - ID を省くと、調査の全写真を並び順（SURVEY_IMAGE_ORDER_BY）に返す
 * - 1 回は 50 枚まで。ID は 51 個で入力の誤り、ID を省いた 51 枚は続きの手掛かりで 2 回に分かれる
 * - 発行を connector_original_image_urls で外部アプリつきに記録し、URL は記録しない（3.3）
 * - 期限（900 秒）と期限の後の拒否（7.2, 7.3）は、R2 の保存先の単体の試験で確かめる
 *   （ローカルの保存先は期限を持たないため）
 *
 * Requirements (claude-connector): 3.3, 7.1, 7.2, 7.3, 7.4, 7.5
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import type { PrismaClient } from '../../generated/prisma/client.js';
import getPrismaClient from '../../db.js';
import { initRedis } from '../../redis.js';
import app from '../../app.js';
import { getSharedRBACService } from '../../services/rbac.service.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { SiteSurveyService } from '../../services/site-survey.service.js';
import { AnnotationService } from '../../services/annotation.service.js';
import { ExportAuditService } from '../../services/export-audit.service.js';
import { SignedUrlService } from '../../services/signed-url.service.js';
import { getSharedProjectScopeService } from '../../services/project-scope.service.js';
import { getStorageProvider, getStorageType, resetStorageProvider } from '../../storage/index.js';
import { SURVEY_IMAGE_ORDER_BY } from '../../utils/survey-image-order.js';
import { getSharedConnectorGuard } from '../../connector/connector-guard.js';
import { createResultBudget } from '../../connector/result-budget.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  RunToolDeps,
  ToolOutcome,
} from '../../connector/connector.types.js';
import {
  createSiteSurveyToolDefinitions,
  createSiteSurveyTools,
  type GetSurveyPhotoOriginalUrlsResult,
  type SiteSurveyToolDeps,
} from '../../connector/tools/site-survey-tools.js';
import { seedPermissions, seedRolePermissions, seedRoles } from '../../utils/seed-helpers.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import { createTestUser } from './test-user-factory.js';

const MARK = 'test-cc44-original-urls';
const MEMBER_ROLE = `${MARK}-member`;
const NO_PERMISSION_ROLE = `${MARK}-none`;
const CLIENT_ID = `${MARK}-client`;
/** 1 回の上限（50 枚）を 1 枚超える枚数 */
const BIG_PHOTO_COUNT = 51;
const MISSING_ID = '00000000-0000-4000-8000-000000000000';
/** ローカルの保存先の公開の URL（画面の経路と同じ `/storage` の配信を、この試験の中で supertest で叩く） */
const LOCAL_STORAGE_URL = 'http://127.0.0.1/storage';

function contextOf(userId: string): ConnectorCallContext {
  return {
    principal: { userId, clientId: CLIENT_ID, connectionId: `${MARK}-conn`, scopes: ['read'] },
    request: {
      requestId: `${MARK}-req`,
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.44',
      userAgent: 'Claude-User/1.0',
    },
    now: new Date('2026-11-28T00:00:00.000Z'),
  };
}

function expectOk<T>(outcome: ToolOutcome<T>): Extract<ToolOutcome<T>, { ok: true }> {
  if (!outcome.ok) {
    throw new Error(`操作が失敗した: ${outcome.error.code}`);
  }
  return outcome;
}

function errorCodeOf<T>(outcome: ToolOutcome<T>): string | null {
  return outcome.ok ? null : outcome.error.code;
}

/** 写真ごとに色の違う PNG（取り出した中身を写真ごとに見分ける） */
async function colorPng(seed: number): Promise<Buffer> {
  return sharp({
    create: {
      width: 64,
      height: 48,
      channels: 3,
      background: { r: (seed * 40) % 256, g: (seed * 90) % 256, b: 200 },
    },
  })
    .png()
    .toBuffer();
}

describe('写真の原寸の期限付き URL をまとめて発行する操作（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let savedStorageUrl: string | undefined;
  let deps: SiteSurveyToolDeps;
  let tools: ReturnType<typeof createSiteSurveyToolDefinitions>;
  let salesId: string;
  let noPermissionId: string;
  let adminId: string;
  let alphaId: string;
  let outsideId: string;
  let mainSurveyId: string;
  let otherSurveyId: string;
  let deletedSurveyId: string;
  let outsideSurveyId: string;
  let bigSurveyId: string;
  /** 保存先に置いた原画像（写真の ID → 中身） */
  const originals = new Map<string, Buffer>();
  /** main の写真（作った順。並び順とは違う） */
  const mainPhotoIds: string[] = [];
  let otherSurveyPhotoId: string;
  let deletedSurveyPhotoId: string;
  let outsidePhotoId: string;
  const uploadedKeys: string[] = [];

  async function cleanup(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { email: { contains: MARK } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    const rbac = getSharedRBACService();
    for (const id of userIds) {
      await rbac.invalidateUserPermissionsCache(id);
    }
    const found = await prisma.project.findMany({
      where: { name: { contains: MARK } },
      select: { id: true },
    });
    const projectIds = found.map((p) => p.id);
    await deleteAuditLogsWithArchivePermission(prisma, {
      OR: [
        { actorId: { in: userIds } },
        { targetId: { in: userIds } },
        { targetId: { in: projectIds } },
      ],
    });
    // 写真は現場調査の削除に連なって消える
    await prisma.siteSurvey.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.projectStatusHistory.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.rolePermission.deleteMany({
      where: { role: { name: { in: [MEMBER_ROLE, NO_PERMISSION_ROLE] } } },
    });
    await prisma.role.deleteMany({ where: { name: { in: [MEMBER_ROLE, NO_PERMISSION_ROLE] } } });
  }

  async function createUser(suffix: string, roleName: string): Promise<string> {
    const role = await prisma.role.findUnique({ where: { name: roleName } });
    if (!role) {
      throw new Error(`前提の欠落: ロール ${roleName} が試験 DB に無い`);
    }
    const user = await createTestUser(prisma, {
      email: `${MARK}-${suffix}@example.com`,
      displayName: `${MARK}-${suffix}`,
      passwordHash: 'not-used',
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    return user.id;
  }

  async function createProject(suffix: string, salesPersonId: string): Promise<string> {
    const project = await prisma.project.create({
      data: { name: `${MARK}-${suffix}`, salesPersonId, createdById: salesPersonId },
      select: { id: true },
    });
    return project.id;
  }

  async function createSurvey(
    name: string,
    projectId: string,
    deletedAt: Date | null = null
  ): Promise<string> {
    const survey = await prisma.siteSurvey.create({
      data: {
        projectId,
        name: `${MARK}-${name}`,
        surveyDate: new Date('2026-11-20'),
        deletedAt,
      },
      select: { id: true },
    });
    return survey.id;
  }

  /** 写真の行を作り、原画像を保存先に置く */
  async function createPhoto(
    surveyIdValue: string,
    displayOrder: number,
    seed: number
  ): Promise<string> {
    const originalPath = `${MARK}/${surveyIdValue}/original-${seed}.png`;
    const image = await prisma.surveyImage.create({
      data: {
        surveyId: surveyIdValue,
        originalPath,
        thumbnailPath: `${MARK}/${surveyIdValue}/thumb-${seed}.jpg`,
        fileName: `photo-${seed}.png`,
        fileSize: 1024,
        width: 64,
        height: 48,
        displayOrder,
      },
      select: { id: true },
    });
    const body = await colorPng(seed);
    const storage = getStorageProvider();
    if (storage === null) {
      throw new Error('前提の欠落: 保存先が設定されていない');
    }
    await storage.upload(originalPath, body, { contentType: 'image/png' });
    uploadedKeys.push(originalPath);
    originals.set(image.id, body);
    return image.id;
  }

  /** 調査の写真の ID を、画面と同じ並び（SURVEY_IMAGE_ORDER_BY）で読む */
  async function orderedPhotoIds(surveyIdValue: string): Promise<string[]> {
    const rows = await prisma.surveyImage.findMany({
      where: { surveyId: surveyIdValue },
      orderBy: SURVEY_IMAGE_ORDER_BY,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  /** 発行した URL を、利用者のトークンもクッキーも付けずに、画面の経路の `/storage` の配信で取り出す */
  async function fetchWithoutToken(url: string): Promise<{ status: number; body: Buffer }> {
    const parsed = new URL(url);
    expect(parsed.origin).toBe(new URL(LOCAL_STORAGE_URL).origin);
    const response = await request(app).get(parsed.pathname).responseType('blob');
    return { status: response.status, body: response.body as Buffer };
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    await initRedis();
    // 画面の経路の `/storage` の配信と同じローカルの保存先で、公開の URL を付けて発行させる
    if (getStorageType() !== 'local') {
      throw new Error('前提の欠落: 試験の保存先がローカル（LOCAL_STORAGE_PATH）でない');
    }
    savedStorageUrl = process.env.LOCAL_STORAGE_URL;
    process.env.LOCAL_STORAGE_URL = LOCAL_STORAGE_URL;
    resetStorageProvider();

    await cleanup();
    await seedRoles(prisma);
    await seedPermissions(prisma);
    await seedRolePermissions(prisma);

    // site_survey:read を持ち、project:read_all を持たないロール
    const member = await prisma.role.create({
      data: { name: MEMBER_ROLE, description: 'claude-connector タスク 4.4 の検証用' },
    });
    const permission = await prisma.permission.findFirstOrThrow({
      where: { resource: 'site_survey', action: 'read' },
    });
    await prisma.rolePermission.create({
      data: { roleId: member.id, permissionId: permission.id },
    });
    await prisma.role.create({
      data: { name: NO_PERMISSION_ROLE, description: 'claude-connector タスク 4.4 の検証用' },
    });

    salesId = await createUser('sales', MEMBER_ROLE);
    noPermissionId = await createUser('none', NO_PERMISSION_ROLE);
    adminId = await createUser('admin', 'admin');

    alphaId = await createProject('alpha', salesId);
    outsideId = await createProject('outside', adminId);

    mainSurveyId = await createSurvey('main', alphaId);
    otherSurveyId = await createSurvey('other', alphaId);
    deletedSurveyId = await createSurvey('deleted', alphaId, new Date());
    outsideSurveyId = await createSurvey('outside', outsideId);
    bigSurveyId = await createSurvey('big', alphaId);

    // 並び順が作った順と違い、並び順の同点（0 が 2 枚）も含む
    for (const [seed, displayOrder] of [2, 0, 1, 0].entries()) {
      mainPhotoIds.push(await createPhoto(mainSurveyId, displayOrder, seed));
    }
    otherSurveyPhotoId = await createPhoto(otherSurveyId, 0, 10);
    deletedSurveyPhotoId = await createPhoto(deletedSurveyId, 0, 11);
    outsidePhotoId = await createPhoto(outsideSurveyId, 0, 12);

    // 上限を確かめる 51 枚（発行は行と格納先だけを読むので、原画像は置かない）
    await prisma.surveyImage.createMany({
      data: Array.from({ length: BIG_PHOTO_COUNT }, (_, i) => ({
        surveyId: bigSurveyId,
        originalPath: `${MARK}/${bigSurveyId}/original-${i}.png`,
        thumbnailPath: `${MARK}/${bigSurveyId}/thumb-${i}.jpg`,
        fileName: `big-${i}.png`,
        fileSize: 1024,
        width: 64,
        height: 48,
        displayOrder: BIG_PHOTO_COUNT - i,
      })),
    });

    const auditLogService = new AuditLogService({ prisma });
    deps = {
      guard: getSharedConnectorGuard(),
      siteSurveyService: new SiteSurveyService({ prisma, auditLogService }),
      annotationService: new AnnotationService({ prisma }),
      photoRenderer: { renderBatch: vi.fn() },
      signedUrlService: new SignedUrlService({ prisma }),
    };
    tools = createSiteSurveyToolDefinitions(deps);
  }, 120_000);

  afterAll(async () => {
    await cleanup();
    const storage = getStorageProvider();
    for (const key of uploadedKeys) {
      await storage?.delete(key);
    }
    if (savedStorageUrl === undefined) {
      delete process.env.LOCAL_STORAGE_URL;
    } else {
      process.env.LOCAL_STORAGE_URL = savedStorageUrl;
    }
    resetStorageProvider();
  });

  describe('発行と取り出し（7.1, 7.2, 7.5）', () => {
    it('指定の写真に指定の順で発行し、URL は利用者のトークンなしで原画像を返す', async () => {
      const ids = [mainPhotoIds[3]!, mainPhotoIds[0]!];
      const outcome = expectOk(
        await tools.getSurveyPhotoOriginalUrls.execute(
          { siteSurveyId: mainSurveyId, imageIds: ids },
          contextOf(salesId)
        )
      );

      expect(outcome.data.siteSurveyId).toBe(mainSurveyId);
      expect(outcome.data.expiresInSeconds).toBe(900);
      expect(outcome.data.asOf).toBe('2026-11-28T00:00:00.000Z');
      expect(outcome.data).not.toHaveProperty('nextCursor');
      expect(outcome.data.photos.map((p) => [p.imageId, p.displayOrder])).toEqual([
        [mainPhotoIds[3], 0],
        [mainPhotoIds[0], 2],
      ]);
      for (const photo of outcome.data.photos) {
        const fetched = await fetchWithoutToken(photo.url);
        expect(fetched.status).toBe(200);
        expect(fetched.body.equals(originals.get(photo.imageId)!)).toBe(true);
      }

      expect(outcome.export).toEqual({
        kind: 'connector_original_image_urls',
        projectId: alphaId,
        targetIds: [mainSurveyId, ...ids],
        itemCount: 2,
      });
    });

    it('ID を省くと、調査の全写真を並び順（並び順・作成日時・ID）に返す', async () => {
      const outcome = expectOk(
        await tools.getSurveyPhotoOriginalUrls.execute(
          { siteSurveyId: mainSurveyId },
          contextOf(salesId)
        )
      );
      const expected = await orderedPhotoIds(mainSurveyId);
      // 作った順とは違う並びで、全写真を返す
      expect(expected).not.toEqual(mainPhotoIds);
      expect(outcome.data.photos.map((p) => p.imageId)).toEqual(expected);
      expect(outcome.data.photos.map((p) => p.displayOrder)).toEqual([0, 0, 1, 2]);
      expect(outcome.data.total).toBe(4);
      expect(outcome.data).not.toHaveProperty('nextCursor');
      for (const photo of outcome.data.photos) {
        const fetched = await fetchWithoutToken(photo.url);
        expect(fetched.status).toBe(200);
        expect(fetched.body.equals(originals.get(photo.imageId)!)).toBe(true);
      }
      expect(outcome.export).toEqual({
        kind: 'connector_original_image_urls',
        projectId: alphaId,
        targetIds: [mainSurveyId, ...expected],
        itemCount: 4,
      });
    });
  });

  describe('1 回 50 枚の上限', () => {
    it('ID を省いた 51 枚は、50 枚と続きの 1 枚に分かれ、重なりも抜けもなく並び順で取れる', async () => {
      const ctx = contextOf(salesId);
      const first = expectOk(
        await tools.getSurveyPhotoOriginalUrls.execute({ siteSurveyId: bigSurveyId }, ctx)
      );
      expect(first.data.photos).toHaveLength(50);
      expect(first.data.total).toBe(BIG_PHOTO_COUNT);
      expect(first.data.nextCursor).toEqual(expect.any(String));
      expect(first.export?.itemCount).toBe(50);

      const second = expectOk(
        await tools.getSurveyPhotoOriginalUrls.execute(
          { siteSurveyId: bigSurveyId, cursor: first.data.nextCursor },
          ctx
        )
      );
      expect(second.data.photos).toHaveLength(1);
      expect(second.data).not.toHaveProperty('nextCursor');
      expect(second.export).toEqual({
        kind: 'connector_original_image_urls',
        projectId: alphaId,
        targetIds: [bigSurveyId, second.data.photos[0]!.imageId],
        itemCount: 1,
      });

      expect([...first.data.photos, ...second.data.photos].map((p) => p.imageId)).toEqual(
        await orderedPhotoIds(bigSurveyId)
      );
    });
  });

  describe('閲覧範囲の外には発行しない（7.4）', () => {
    it('範囲外・別の現場調査・論理削除・不在の写真が 1 つでも混ざれば、全体を NOT_FOUND にする', async () => {
      const ctx = contextOf(salesId);
      const before = new Date();
      const missing = await tools.getSurveyPhotoOriginalUrls.execute(
        { siteSurveyId: mainSurveyId, imageIds: [mainPhotoIds[0]!, MISSING_ID] },
        ctx
      );
      const otherSurvey = await tools.getSurveyPhotoOriginalUrls.execute(
        { siteSurveyId: mainSurveyId, imageIds: [mainPhotoIds[0]!, otherSurveyPhotoId] },
        ctx
      );
      const deleted = await tools.getSurveyPhotoOriginalUrls.execute(
        { siteSurveyId: deletedSurveyId, imageIds: [deletedSurveyPhotoId] },
        ctx
      );
      const outside = await tools.getSurveyPhotoOriginalUrls.execute(
        { siteSurveyId: outsideSurveyId, imageIds: [outsidePhotoId] },
        ctx
      );
      const mixedOutside = await tools.getSurveyPhotoOriginalUrls.execute(
        { siteSurveyId: mainSurveyId, imageIds: [mainPhotoIds[0]!, outsidePhotoId] },
        ctx
      );
      // ID を省いても、範囲外・論理削除・不在の現場調査には発行しない
      const outsideAll = await tools.getSurveyPhotoOriginalUrls.execute(
        { siteSurveyId: outsideSurveyId },
        ctx
      );
      const deletedAll = await tools.getSurveyPhotoOriginalUrls.execute(
        { siteSurveyId: deletedSurveyId },
        ctx
      );
      const missingAll = await tools.getSurveyPhotoOriginalUrls.execute(
        { siteSurveyId: MISSING_ID },
        ctx
      );

      expect(errorCodeOf(missing)).toBe('NOT_FOUND');
      // 応答は不在と見分けが付かず、URL を含めない
      for (const outcome of [
        otherSurvey,
        deleted,
        outside,
        mixedOutside,
        outsideAll,
        deletedAll,
        missingAll,
      ]) {
        expect(outcome).toEqual(missing);
      }

      // 範囲外の案件だけを、外部アプリつきで記録する
      const logs = await prisma.auditLog.findMany({
        where: { action: 'PROJECT_SCOPE_DENIED', actorId: salesId, createdAt: { gte: before } },
      });
      expect(logs.length).toBeGreaterThan(0);
      expect(new Set(logs.map((l) => l.targetId))).toEqual(new Set([outsideId]));
      for (const log of logs) {
        expect(log.metadata).toMatchObject({ externalClientId: CLIENT_ID });
      }
    });

    it('全案件の閲覧を持つ利用者には、同じ範囲外の写真に発行する（判定は閲覧範囲による）', async () => {
      const outcome = expectOk(
        await tools.getSurveyPhotoOriginalUrls.execute(
          { siteSurveyId: outsideSurveyId, imageIds: [outsidePhotoId] },
          contextOf(adminId)
        )
      );
      const fetched = await fetchWithoutToken(outcome.data.photos[0]!.url);
      expect(fetched.status).toBe(200);
      expect(fetched.body.equals(originals.get(outsidePhotoId)!)).toBe(true);
    });

    it('現場調査の閲覧の権限が無ければ FORBIDDEN にする（ID を省き、現場調査が無いときも）', async () => {
      const ctx = contextOf(noPermissionId);
      const withIds = await tools.getSurveyPhotoOriginalUrls.execute(
        { siteSurveyId: mainSurveyId, imageIds: [mainPhotoIds[0]!] },
        ctx
      );
      const all = await tools.getSurveyPhotoOriginalUrls.execute(
        { siteSurveyId: mainSurveyId },
        ctx
      );
      const missingAll = await tools.getSurveyPhotoOriginalUrls.execute(
        { siteSurveyId: MISSING_ID },
        ctx
      );
      expect(errorCodeOf(withIds)).toBe('FORBIDDEN');
      expect(all).toEqual(withIds);
      expect(missingAll).toEqual(withIds);
    });
  });

  describe('共通の手順を通した出力の記録（3.3）', () => {
    function runDeps(): RunToolDeps {
      return {
        exportAudit: new ExportAuditService({
          auditLogService: new AuditLogService({ prisma }),
          scopeService: getSharedProjectScopeService(),
        }),
        budget: createResultBudget({ tool: 'run', target: {}, paging: 'list' }),
        logger: { error: vi.fn() },
      };
    }

    function originalUrlsTool(): RegisteredTool {
      const tool = createSiteSurveyTools(deps).find(
        (t) => t.name === 'get_survey_photo_original_urls'
      );
      if (tool === undefined) {
        throw new Error('get_survey_photo_original_urls が登録されていない');
      }
      return tool;
    }

    it('発行を外部アプリつきに connector_original_image_urls で記録し、URL は記録しない', async () => {
      const registered = createSiteSurveyTools(deps);
      expect(registered.map((t) => t.name)).toEqual([
        'list_site_surveys',
        'get_site_survey',
        'get_survey_photos',
        'get_survey_photo_original_urls',
      ]);
      expect(registered.every((t) => t.scope === 'read')).toBe(true);

      const before = new Date();
      const result = await originalUrlsTool().run(
        { siteSurveyId: mainSurveyId },
        contextOf(salesId),
        runDeps()
      );
      expect(result.isError).toBeUndefined();
      const block = result.content[0];
      const data = JSON.parse(
        block?.type === 'text' ? block.text : ''
      ) as GetSurveyPhotoOriginalUrlsResult;
      const expected = await orderedPhotoIds(mainSurveyId);
      expect(data.photos.map((p) => p.imageId)).toEqual(expected);

      const logs = await prisma.auditLog.findMany({
        where: { actorId: salesId, createdAt: { gte: before } },
        orderBy: { createdAt: 'asc' },
      });
      expect(logs.map((l) => [l.action, l.metadata])).toEqual([
        [
          'DATA_EXPORTED',
          expect.objectContaining({
            kind: 'connector_original_image_urls',
            projectId: alphaId,
            targetIds: [mainSurveyId, ...expected],
            itemCount: 4,
            externalClientId: CLIENT_ID,
          }),
        ],
      ]);
      // 記録のどこにも URL（と公開の URL の origin）を残さない
      const recorded = JSON.stringify(logs);
      for (const photo of data.photos) {
        expect(recorded).not.toContain(photo.url);
      }
      expect(recorded).not.toContain(LOCAL_STORAGE_URL);
    });

    it('入力の検査に通らない値は VALIDATION_FAILED と、欄と日本語の理由を返す', async () => {
      const ctx = contextOf(salesId);
      const { run } = originalUrlsTool();

      /** 結果の誤りの欄（path → reason）。英語の既定の文が混ざらないことも確かめる */
      async function fieldsOf(input: unknown): Promise<Record<string, string>> {
        const result = await run(input, ctx, runDeps());
        expect(result.isError).toBe(true);
        const block = result.content[0];
        const body = JSON.parse(block?.type === 'text' ? block.text : '') as {
          error: { code: string; fields: Array<{ path: string; reason: string }> };
        };
        expect(body.error.code).toBe('VALIDATION_FAILED');
        for (const field of body.error.fields) {
          expect(field.reason).not.toMatch(/Invalid input|Unrecognized key|expected/);
        }
        return Object.fromEntries(body.error.fields.map((f) => [f.path, f.reason]));
      }

      const bigIds = await orderedPhotoIds(bigSurveyId);
      expect(bigIds).toHaveLength(BIG_PHOTO_COUNT);

      expect(await fieldsOf({})).toEqual({
        siteSurveyId: '現場調査の ID の形が正しくありません',
      });
      expect(await fieldsOf({ siteSurveyId: bigSurveyId, imageIds: bigIds })).toEqual({
        imageIds: '写真の ID は 1 回に 50 個までです。残りは次の呼び出しで指定してください',
      });
      expect(await fieldsOf({ siteSurveyId: mainSurveyId, imageIds: [] })).toEqual({
        imageIds:
          '写真の ID を 1 つ以上指定してください。調査の全写真を取るときは imageIds を省いてください',
      });
      expect(await fieldsOf({ siteSurveyId: mainSurveyId, imageIds: ['x'] })).toEqual({
        'imageIds.0': '写真の ID の形が正しくありません',
      });
      expect(
        await fieldsOf({
          siteSurveyId: mainSurveyId,
          imageIds: [mainPhotoIds[0], mainPhotoIds[0]],
        })
      ).toEqual({ imageIds: '同じ写真の ID が重なっています' });
      expect(
        await fieldsOf({ siteSurveyId: mainSurveyId, imageIds: [mainPhotoIds[0]], cursor: 'abc' })
      ).toEqual({ cursor: '続きの手掛かりは imageIds を省いたときだけ渡せます' });
      expect(await fieldsOf({ siteSurveyId: mainSurveyId, expiresIn: 3600 })).toEqual({
        input: '知らない欄があります（expiresIn）。この操作が受ける欄だけを渡してください',
      });

      // 50 個ちょうどは受ける
      const fifty = await run(
        { siteSurveyId: bigSurveyId, imageIds: bigIds.slice(0, 50) },
        ctx,
        runDeps()
      );
      expect(fifty.isError).toBeUndefined();
    });
  });
});
