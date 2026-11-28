/**
 * @fileoverview 写真をまとめて返す操作（get_survey_photos）の統合検証（claude-connector タスク 4.3）
 *
 * テスト用の実データベースと、一時のディレクトリに置いたローカルの保存先で、
 * 操作の実行（`execute`）を呼び出しの文脈で直に呼んで確かめる。画像は実物の sharp で作って縮める。
 * /mcp の操作の表への登録と /mcp を通した確かめは結合のタスク（7）が持つ。
 * - 注釈付きの縮小画像があればそれを、無ければ原画像を縮めて返し、どちらかを示す（6.3, 6.5）
 * - 写真ごとに注釈の要約（種類・文字・寸法の値）とコメントを文字で返す（6.4）
 * - 保存先から取り出せない写真は、画像を外して理由を示し、コメントと注釈は返す（6.6）
 * - 予算を超える枚数は、入る所まで詰めて残りの ID を返し、残りの ID で続きを取れる（4.1）
 * - 指定の現場調査に属さない ID が混ざると、全体を NOT_FOUND にする（2.5）
 * - 出力の記録は、現場調査の ID と返した写真の ID・枚数で、画像を外した写真も数える（3.1）
 *
 * Requirements (claude-connector): 6.3, 6.4, 6.5, 6.6, 6.7
 *
 * @requirement claude-connector/REQ-6.6
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { PrismaClient } from '../../generated/prisma/client.js';
import getPrismaClient from '../../db.js';
import { initRedis } from '../../redis.js';
import { getSharedRBACService } from '../../services/rbac.service.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { SiteSurveyService } from '../../services/site-survey.service.js';
import { AnnotationService } from '../../services/annotation.service.js';
import { ExportAuditService } from '../../services/export-audit.service.js';
import { getSharedProjectScopeService } from '../../services/project-scope.service.js';
import { LocalStorageProvider } from '../../storage/local-storage.provider.js';
import { getSharedConnectorGuard } from '../../connector/connector-guard.js';
import { createPhotoRenderer, PHOTO_IMAGE_MAX_CHARS } from '../../connector/photo-renderer.js';
import {
  createResultBudget,
  measureResult,
  RESULT_TARGET_CHARS,
} from '../../connector/result-budget.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  RunToolDeps,
  ToolOutcome,
} from '../../connector/connector.types.js';
import {
  createSiteSurveyToolDefinitions,
  createSiteSurveyTools,
  type GetSurveyPhotosResult,
  type SiteSurveyToolDeps,
} from '../../connector/tools/site-survey-tools.js';
import { seedPermissions, seedRolePermissions, seedRoles } from '../../utils/seed-helpers.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import { createTestUser } from './test-user-factory.js';

const MARK = 'test-cc43-survey-photos';
const MEMBER_ROLE = `${MARK}-member`;
const NO_PERMISSION_ROLE = `${MARK}-none`;
const CLIENT_ID = `${MARK}-client`;
/** 1 回に受ける写真の上限で、雑音の画像だけを並べる枚数（予算を超える） */
const BIG_PHOTO_COUNT = 10;
const MISSING_ID = '00000000-0000-4000-8000-000000000000';

function contextOf(userId: string): ConnectorCallContext {
  return {
    principal: { userId, clientId: CLIENT_ID, connectionId: `${MARK}-conn`, scopes: ['read'] },
    request: {
      requestId: `${MARK}-req`,
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.43',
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

/** 決まった種から作る雑音の画像（JPEG で縮みにくい） */
async function noisePng(width: number, height: number, seed: number): Promise<Buffer> {
  let state = seed;
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i += 1) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = (state >> 16) & 255;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

/** 一色の画像（透過つきは注釈付きの縮小画像の PNG に見立てる） */
async function flatPng(width: number, height: number, alpha = false): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: alpha ? 4 : 3,
      background: alpha ? { r: 200, g: 50, b: 50, alpha: 0.5 } : { r: 120, g: 160, b: 200 },
    },
  })
    .png()
    .toBuffer();
}

async function decodeSize(base64: string): Promise<{ width: number; height: number }> {
  const meta = await sharp(Buffer.from(base64, 'base64')).metadata();
  return { width: meta.width ?? 0, height: meta.height ?? 0 };
}

const ANNOTATION_DATA = {
  version: '6.0.0',
  objects: [
    { type: 'textAnnotation', text: '外壁のひび割れ' },
    { type: 'dimensionLine', customData: { dimensionValue: '1820', dimensionUnit: 'mm' } },
    { type: 'arrow' },
  ],
};

const ANNOTATION_SUMMARY = {
  items: [
    { kind: 'text', text: '外壁のひび割れ' },
    { kind: 'dimension', value: '1820', unit: 'mm' },
    { kind: 'shape', shape: 'arrow' },
  ],
  truncated: false,
  originalCount: 3,
};

const EMPTY_SUMMARY = { items: [], truncated: false, originalCount: 0 };

describe('写真をまとめて返す操作（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let storageDir: string;
  let storageGet: ReturnType<typeof vi.fn<(key: string) => Promise<Buffer | null>>>;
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
  let annotatedPhotoId: string;
  let plainPhotoId: string;
  let missingPhotoId: string;
  let otherSurveyPhotoId: string;
  let deletedSurveyPhotoId: string;
  let outsidePhotoId: string;
  const bigPhotoIds: string[] = [];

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
    // 写真と注釈は現場調査の削除に連なって消える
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

  async function createPhoto(
    surveyIdValue: string,
    displayOrder: number,
    options: {
      comment?: string | null;
      annotatedThumbnailPath?: string | null;
      original?: Buffer | null;
      annotated?: Buffer;
    } = {}
  ): Promise<string> {
    const originalPath = `${MARK}/${surveyIdValue}/original-${displayOrder}.png`;
    const image = await prisma.surveyImage.create({
      data: {
        surveyId: surveyIdValue,
        originalPath,
        thumbnailPath: `${MARK}/${surveyIdValue}/thumb-${displayOrder}.jpg`,
        annotatedThumbnailPath: options.annotatedThumbnailPath ?? null,
        fileName: `photo-${displayOrder}.png`,
        fileSize: 1024,
        width: 2000,
        height: 1000,
        displayOrder,
        comment: options.comment ?? null,
      },
      select: { id: true },
    });
    const storage = new LocalStorageProvider({ basePath: storageDir });
    if (options.original !== null) {
      await storage.upload(originalPath, options.original ?? (await flatPng(2000, 1000)));
    }
    if (options.annotatedThumbnailPath && options.annotated) {
      await storage.upload(options.annotatedThumbnailPath, options.annotated);
    }
    return image.id;
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    await initRedis();
    await cleanup();
    await seedRoles(prisma);
    await seedPermissions(prisma);
    await seedRolePermissions(prisma);
    storageDir = await mkdtemp(path.join(tmpdir(), `${MARK}-`));

    // site_survey:read を持ち、project:read_all を持たないロール
    const member = await prisma.role.create({
      data: { name: MEMBER_ROLE, description: 'claude-connector タスク 4.3 の検証用' },
    });
    const permission = await prisma.permission.findFirstOrThrow({
      where: { resource: 'site_survey', action: 'read' },
    });
    await prisma.rolePermission.create({
      data: { roleId: member.id, permissionId: permission.id },
    });
    await prisma.role.create({
      data: { name: NO_PERMISSION_ROLE, description: 'claude-connector タスク 4.3 の検証用' },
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

    // 注釈あり：注釈付きの縮小画像（透過つきの PNG）と原画像の両方を置く
    const annotatedPath = `${MARK}/${mainSurveyId}/annotated-0.png`;
    annotatedPhotoId = await createPhoto(mainSurveyId, 0, {
      comment: '北側の外壁',
      annotatedThumbnailPath: annotatedPath,
      annotated: await flatPng(400, 300, true),
    });
    await prisma.imageAnnotation.create({
      data: { imageId: annotatedPhotoId, data: ANNOTATION_DATA, hasDrawnAnnotations: true },
    });
    // 注釈なし：原画像（2000×1000）だけ
    plainPhotoId = await createPhoto(mainSurveyId, 1, { comment: null });
    // 取り出せない：保存先に原画像が無い。コメントと注釈は持つ
    missingPhotoId = await createPhoto(mainSurveyId, 2, {
      comment: '原画像の無い写真',
      original: null,
    });
    await prisma.imageAnnotation.create({
      data: { imageId: missingPhotoId, data: ANNOTATION_DATA, hasDrawnAnnotations: true },
    });
    // 予算を超える枚数：縮みにくい雑音の画像（1 枚 約 47,000 字）を 10 枚
    for (let i = 0; i < BIG_PHOTO_COUNT; i += 1) {
      bigPhotoIds.push(
        await createPhoto(mainSurveyId, 10 + i, {
          comment: `雑音の写真${i}`,
          original: await noisePng(280, 210, i + 1),
        })
      );
    }

    otherSurveyPhotoId = await createPhoto(otherSurveyId, 0);
    deletedSurveyPhotoId = await createPhoto(deletedSurveyId, 0);
    outsidePhotoId = await createPhoto(outsideSurveyId, 0);

    const local = new LocalStorageProvider({ basePath: storageDir });
    storageGet = vi.fn((key: string) => local.get(key));
    const auditLogService = new AuditLogService({ prisma });
    deps = {
      guard: getSharedConnectorGuard(),
      siteSurveyService: new SiteSurveyService({ prisma, auditLogService }),
      annotationService: new AnnotationService({ prisma }),
      photoRenderer: createPhotoRenderer({ storage: { get: storageGet } }),
      // 原寸の URL は connector-survey-photo-original-urls-tool の試験で確かめる
      signedUrlService: { getSignedUrlWithValidation: vi.fn() },
    };
    tools = createSiteSurveyToolDefinitions(deps);
  }, 120_000);

  afterAll(async () => {
    await cleanup();
    await rm(storageDir, { recursive: true, force: true });
  });

  describe('get_survey_photos（6.3〜6.7）', () => {
    it('注釈ありは注釈付きの縮小画像、注釈なしは原画像を縮めて返し、取り出せない写真は画像を外して内容を返す', async () => {
      const ids = [annotatedPhotoId, plainPhotoId, missingPhotoId];
      const outcome = expectOk(
        await tools.getSurveyPhotos.execute(
          { siteSurveyId: mainSurveyId, imageIds: ids },
          contextOf(salesId)
        )
      );

      expect(outcome.data.siteSurveyId).toBe(mainSurveyId);
      expect(outcome.data.remainingImageIds).toEqual([]);
      expect(outcome.data.asOf).toBe('2026-11-28T00:00:00.000Z');
      // 指定の順に、注釈付きかどうか・コメント・注釈の要約を返す
      expect(outcome.data.photos).toEqual([
        {
          imageId: annotatedPhotoId,
          annotated: true,
          comment: '北側の外壁',
          annotations: ANNOTATION_SUMMARY,
          width: 400,
          height: 300,
        },
        {
          imageId: plainPhotoId,
          annotated: false,
          comment: null,
          annotations: EMPTY_SUMMARY,
          width: 768,
          height: 384,
        },
        {
          imageId: missingPhotoId,
          annotated: false,
          comment: '原画像の無い写真',
          annotations: ANNOTATION_SUMMARY,
          imageOmitted: 'unavailable',
        },
      ]);

      // 画像の塊は、画像を外さなかった写真の順に並ぶ
      const images = outcome.images ?? [];
      expect(images).toHaveLength(2);
      for (const image of images) {
        expect(image.mimeType).toBe('image/jpeg');
        expect(image.base64.length).toBeLessThanOrEqual(PHOTO_IMAGE_MAX_CHARS);
      }
      expect(await decodeSize(images[0]!.base64)).toEqual({ width: 400, height: 300 });
      expect(await decodeSize(images[1]!.base64)).toEqual({ width: 768, height: 384 });

      // 注釈ありは注釈付きの縮小画像だけを読み、原画像は読まない
      const annotatedPhoto = await prisma.surveyImage.findUniqueOrThrow({
        where: { id: annotatedPhotoId },
      });
      const readKeys = storageGet.mock.calls.map(([key]) => key);
      expect(readKeys).toContain(annotatedPhoto.annotatedThumbnailPath);
      expect(readKeys).not.toContain(annotatedPhoto.originalPath);

      // 画像を外した写真も返した件数と出力の記録に数える
      expect(outcome.export).toEqual({
        kind: 'connector_survey_images',
        projectId: alphaId,
        targetIds: [mainSurveyId, ...ids],
        itemCount: 3,
      });
    });

    it('予算を超える枚数は入る所まで詰めて残りの ID を返し、残りの ID で続きを全件取る', async () => {
      const ctx = contextOf(salesId);
      const collected: string[] = [];
      let requested: readonly string[] = bigPhotoIds;
      let calls = 0;
      while (requested.length > 0 && calls < BIG_PHOTO_COUNT) {
        const outcome = expectOk(
          await tools.getSurveyPhotos.execute(
            { siteSurveyId: mainSurveyId, imageIds: [...requested] },
            ctx
          )
        );
        calls += 1;
        const returned = outcome.data.photos.map((p) => p.imageId);
        // 返した写真と残りの ID を合わせると、指定の順のまま重なりも抜けもない
        expect([...returned, ...outcome.data.remainingImageIds]).toEqual(requested);
        expect(returned.length).toBeGreaterThan(0);
        // 文字と画像の base64 を合わせて、詰める目安（145,000 字）に収まる
        expect(
          measureResult(JSON.stringify(outcome.data), outcome.images ?? [])
        ).toBeLessThanOrEqual(RESULT_TARGET_CHARS);
        expect(outcome.images ?? []).toHaveLength(returned.length);
        for (const photo of outcome.data.photos) {
          expect(photo).not.toHaveProperty('imageOmitted');
        }
        // 出力の記録は、その回に返した写真だけ（残りは数えない）
        expect(outcome.export).toEqual({
          kind: 'connector_survey_images',
          projectId: alphaId,
          targetIds: [mainSurveyId, ...returned],
          itemCount: returned.length,
        });
        collected.push(...returned);
        requested = outcome.data.remainingImageIds;
      }

      // 1 回には入らず、続きに分かれる。10 枚は 5 回以内で取り終える（design 要求の数の試験）
      expect(calls).toBeGreaterThan(1);
      expect(calls).toBeLessThanOrEqual(5);
      expect(collected).toEqual(bigPhotoIds);
    });

    it('指定の現場調査に属さない ID が 1 つでも混ざれば、全体を NOT_FOUND にして画像を読まない', async () => {
      const ctx = contextOf(salesId);
      storageGet.mockClear();
      const otherSurvey = await tools.getSurveyPhotos.execute(
        { siteSurveyId: mainSurveyId, imageIds: [annotatedPhotoId, otherSurveyPhotoId] },
        ctx
      );
      const missing = await tools.getSurveyPhotos.execute(
        { siteSurveyId: mainSurveyId, imageIds: [plainPhotoId, MISSING_ID] },
        ctx
      );
      const deleted = await tools.getSurveyPhotos.execute(
        { siteSurveyId: deletedSurveyId, imageIds: [deletedSurveyPhotoId] },
        ctx
      );
      const outside = await tools.getSurveyPhotos.execute(
        { siteSurveyId: outsideSurveyId, imageIds: [outsidePhotoId] },
        ctx
      );
      const mixedOutside = await tools.getSurveyPhotos.execute(
        { siteSurveyId: mainSurveyId, imageIds: [annotatedPhotoId, outsidePhotoId] },
        ctx
      );

      expect(errorCodeOf(missing)).toBe('NOT_FOUND');
      expect(otherSurvey).toEqual(missing);
      expect(deleted).toEqual(missing);
      expect(outside).toEqual(missing);
      expect(mixedOutside).toEqual(missing);
      // 一部の写真だけを返すことはしない
      expect(storageGet).not.toHaveBeenCalled();

      // 範囲内の食い違い・論理削除・不在は記録せず、範囲外の案件だけを外部アプリつきで記録する
      const logs = await prisma.auditLog.findMany({
        where: { action: 'PROJECT_SCOPE_DENIED', actorId: salesId },
      });
      expect(logs.length).toBeGreaterThan(0);
      expect(new Set(logs.map((l) => l.targetId))).toEqual(new Set([outsideId]));
      for (const log of logs) {
        expect(log.metadata).toMatchObject({ externalClientId: CLIENT_ID });
      }
    });

    it('現場調査の閲覧の権限が無ければ FORBIDDEN にする', async () => {
      const outcome = await tools.getSurveyPhotos.execute(
        { siteSurveyId: mainSurveyId, imageIds: [annotatedPhotoId] },
        contextOf(noPermissionId)
      );
      expect(errorCodeOf(outcome)).toBe('FORBIDDEN');
    });
  });

  describe('共通の手順を通した出力の記録（3.1）', () => {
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

    function photosTool(): RegisteredTool {
      const registered = createSiteSurveyTools(deps);
      const tool = registered.find((t) => t.name === 'get_survey_photos');
      if (tool === undefined) {
        throw new Error('get_survey_photos が登録されていない');
      }
      return tool;
    }

    it('文字の塊の後に画像の塊を並べ、返した写真の件数と ID で外部アプリつきに記録する', async () => {
      const registered = createSiteSurveyTools(deps);
      expect(registered.map((t) => t.name)).toEqual([
        'list_site_surveys',
        'get_site_survey',
        'get_survey_photos',
        'get_survey_photo_original_urls',
      ]);
      expect(registered.every((t) => t.scope === 'read')).toBe(true);

      const ctx = contextOf(salesId);
      const before = new Date();
      const ids = [annotatedPhotoId, plainPhotoId, missingPhotoId];
      const result = await photosTool().run(
        { siteSurveyId: mainSurveyId, imageIds: ids },
        ctx,
        runDeps()
      );
      expect(result.isError).toBeUndefined();
      expect(result.content.map((block) => block.type)).toEqual(['text', 'image', 'image']);
      const block = result.content[0];
      const data = JSON.parse(block?.type === 'text' ? block.text : '') as GetSurveyPhotosResult;
      expect(data.photos.map((p) => p.imageId)).toEqual(ids);

      const logs = await prisma.auditLog.findMany({
        where: { action: 'DATA_EXPORTED', actorId: salesId, createdAt: { gte: before } },
        orderBy: { createdAt: 'asc' },
      });
      expect(logs.map((l) => l.metadata)).toEqual([
        expect.objectContaining({
          kind: 'connector_survey_images',
          projectId: alphaId,
          targetIds: [mainSurveyId, ...ids],
          itemCount: 3,
          externalClientId: CLIENT_ID,
        }),
      ]);
    });

    it('入力の検査に通らない値は VALIDATION_FAILED と、欄と日本語の理由を返す', async () => {
      const ctx = contextOf(salesId);
      const run = photosTool().run;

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

      expect(await fieldsOf({ imageIds: [plainPhotoId] })).toEqual({
        siteSurveyId: '現場調査の ID の形が正しくありません',
      });
      expect(await fieldsOf({ siteSurveyId: mainSurveyId })).toEqual({
        imageIds: '写真の ID は配列で指定してください',
      });
      expect(await fieldsOf({ siteSurveyId: mainSurveyId, imageIds: [] })).toEqual({
        imageIds: '写真の ID を 1 つ以上指定してください',
      });
      expect(
        await fieldsOf({ siteSurveyId: mainSurveyId, imageIds: [...bigPhotoIds, plainPhotoId] })
      ).toEqual({
        imageIds: '写真の ID は 1 回に 10 個までです。残りは次の呼び出しで指定してください',
      });
      expect(await fieldsOf({ siteSurveyId: mainSurveyId, imageIds: ['x'] })).toEqual({
        'imageIds.0': '写真の ID の形が正しくありません',
      });
      expect(
        await fieldsOf({ siteSurveyId: mainSurveyId, imageIds: [plainPhotoId, plainPhotoId] })
      ).toEqual({
        imageIds: '同じ写真の ID が重なっています',
      });
      expect(
        await fieldsOf({ siteSurveyId: mainSurveyId, imageIds: [plainPhotoId], original: true })
      ).toEqual({
        input: '知らない欄があります（original）。この操作が受ける欄だけを渡してください',
      });
    });
  });
});
