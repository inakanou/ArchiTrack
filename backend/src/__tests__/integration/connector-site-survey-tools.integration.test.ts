/**
 * @fileoverview 現場調査の一覧と詳細の操作の統合検証（claude-connector タスク 4.2）
 *
 * テスト用の実データベースで、操作の実行（`execute`）を呼び出しの文脈で直に呼んで確かめる。
 * /mcp の操作の表への登録と /mcp を通した確かめは結合のタスク（7）が持つ。
 * - 一覧は現場調査ごとの名称・調査日・写真の枚数を、調査日の新しい順に 1 回 50 件で返し、
 *   続きの手掛かりで重なりも抜けもなく残りを取れる。論理削除された調査は出さない（6.1）
 * - 詳細は調査の情報と、写真ごとの識別子・並び順・コメント・注釈の要約を、画像なしで返す（6.2, 6.4）
 * - コメントと注釈を上限まで埋めた写真 50 枚の調査で、詳細は予算まで詰めて続きの手掛かりを返し、
 *   続きで全件を重なりなく取れる。1 回は 50 枚まで（4.1, 4.2）
 * - 範囲外・論理削除・親の食い違いは不在と同じ NOT_FOUND になる（2.4, 2.5）
 * - 出力の記録の内容（種別・案件・返した件数と ID）が返り、共通の手順で外部アプリつきの記録になる（3.1）
 *
 * Requirements (claude-connector): 6.1, 6.2, 6.4
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import getPrismaClient from '../../db.js';
import { initRedis } from '../../redis.js';
import { getSharedRBACService } from '../../services/rbac.service.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { SiteSurveyService } from '../../services/site-survey.service.js';
import { AnnotationService } from '../../services/annotation.service.js';
import { ExportAuditService } from '../../services/export-audit.service.js';
import { getSharedProjectScopeService } from '../../services/project-scope.service.js';
import { getSharedConnectorGuard } from '../../connector/connector-guard.js';
import { createPhotoRenderer } from '../../connector/photo-renderer.js';
import { createResultBudget, RESULT_TARGET_CHARS } from '../../connector/result-budget.js';
import {
  ANNOTATION_FIELD_MAX_CHARS,
  ANNOTATION_TOTAL_MAX_CHARS,
} from '../../connector/annotation-summary.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  RunToolDeps,
  ToolOutcome,
} from '../../connector/connector.types.js';
import {
  createSiteSurveyToolDefinitions,
  createSiteSurveyTools,
  type GetSiteSurveyResult,
  type ListSiteSurveysResult,
  type SiteSurveyToolDeps,
} from '../../connector/tools/site-survey-tools.js';
import { seedPermissions, seedRolePermissions, seedRoles } from '../../utils/seed-helpers.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import { createTestUser } from './test-user-factory.js';

const MARK = 'test-cc42-site-survey-tools';
const MEMBER_ROLE = `${MARK}-member`;
const NO_PERMISSION_ROLE = `${MARK}-none`;
const CLIENT_ID = `${MARK}-client`;
const PAGED_SURVEY_COUNT = 55;
/** 調査日がすべて同じ調査の数（1 ページの 50 件を超える） */
const TIED_SURVEY_COUNT = 60;
/** コメントと注釈を上限まで埋めた写真の数 */
const FULL_PHOTO_COUNT = 50;
/** 小さい写真の数（1 回の 50 枚を超える） */
const MANY_PHOTO_COUNT = 60;
const COMMENT_MAX_CHARS = 2_000;
const MISSING_ID = '00000000-0000-4000-8000-000000000000';

function contextOf(userId: string): ConnectorCallContext {
  return {
    principal: { userId, clientId: CLIENT_ID, connectionId: `${MARK}-conn`, scopes: ['read'] },
    request: {
      requestId: `${MARK}-req`,
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.42',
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

/** 符号位置で n 字の文字（サロゲートペアを含む） */
function longText(prefix: string, n: number): string {
  const unit = '寸法🏠';
  const body = Array.from(unit.repeat(Math.ceil(n / Array.from(unit).length)));
  return Array.from(`${prefix}${body.join('')}`)
    .slice(0, n)
    .join('');
}

/** 1 欄 500 字の文字の注釈を、合計の上限（5,000 字）を超えるまで並べた注釈の JSON */
function fullAnnotationData(seed: number): Prisma.InputJsonObject {
  const objects: Prisma.InputJsonObject[] = [];
  for (let i = 0; i < 12; i += 1) {
    objects.push({ type: 'textAnnotation', text: longText(`${seed}-${i}-`, 600) });
  }
  objects.push({
    type: 'dimensionLine',
    customData: { dimensionValue: '1820', dimensionUnit: 'mm' },
  });
  for (let i = 0; i < 40; i += 1) {
    objects.push({ type: 'arrow' });
  }
  return { version: '6.0.0', objects };
}

describe('現場調査の一覧と詳細の操作（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let deps: SiteSurveyToolDeps;
  let tools: ReturnType<typeof createSiteSurveyToolDefinitions>;
  let salesId: string;
  let noPermissionId: string;
  let adminId: string;
  let alphaId: string;
  let pagedId: string;
  let tiedId: string;
  let outsideId: string;
  /** 名前 → 現場調査 ID */
  const surveys = new Map<string, string>();
  /** 一覧の検証用の調査（調査日の新しい順） */
  const pagedSurveyIds: string[] = [];
  /** 調査日がすべて同じ調査の ID */
  const tiedSurveyIds: string[] = [];
  /** 上限まで埋めた写真の ID（並び順） */
  const fullPhotoIds: string[] = [];
  /** 小さい写真の ID（並び順） */
  const manyPhotoIds: string[] = [];
  let longCommentPhotoId: string;

  function surveyId(name: string): string {
    const id = surveys.get(name);
    if (id === undefined) {
      throw new Error(`前提の欠落: 現場調査 ${name} が無い`);
    }
    return id;
  }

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
    surveyDate: string,
    extra: { memo?: string; deletedAt?: Date } = {}
  ): Promise<string> {
    const survey = await prisma.siteSurvey.create({
      data: { projectId, name: `${MARK}-${name}`, surveyDate: new Date(surveyDate), ...extra },
      select: { id: true },
    });
    surveys.set(name, survey.id);
    return survey.id;
  }

  async function createPhoto(
    surveyIdValue: string,
    displayOrder: number,
    comment: string | null
  ): Promise<string> {
    const image = await prisma.surveyImage.create({
      data: {
        surveyId: surveyIdValue,
        originalPath: `${MARK}/original-${displayOrder}.jpg`,
        thumbnailPath: `${MARK}/thumb-${displayOrder}.jpg`,
        fileName: `photo-${displayOrder}.jpg`,
        fileSize: 1024,
        width: 800,
        height: 600,
        displayOrder,
        comment,
      },
      select: { id: true },
    });
    return image.id;
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    await initRedis();
    await cleanup();
    await seedRoles(prisma);
    await seedPermissions(prisma);
    await seedRolePermissions(prisma);

    // site_survey:read を持ち、project:read_all を持たないロール
    const member = await prisma.role.create({
      data: { name: MEMBER_ROLE, description: 'claude-connector タスク 4.2 の検証用' },
    });
    const permission = await prisma.permission.findFirstOrThrow({
      where: { resource: 'site_survey', action: 'read' },
    });
    await prisma.rolePermission.create({
      data: { roleId: member.id, permissionId: permission.id },
    });
    await prisma.role.create({
      data: { name: NO_PERMISSION_ROLE, description: 'claude-connector タスク 4.2 の検証用' },
    });

    salesId = await createUser('sales', MEMBER_ROLE);
    noPermissionId = await createUser('none', NO_PERMISSION_ROLE);
    adminId = await createUser('admin', 'admin');

    alphaId = await createProject('alpha', salesId);
    pagedId = await createProject('paged', salesId);
    tiedId = await createProject('tied', salesId);
    outsideId = await createProject('outside', adminId);

    // alpha：上限まで埋めた写真 50 枚、小さい写真 60 枚、写真なし、論理削除
    const fullId = await createSurvey('full', alphaId, '2026-11-20', {
      memo: '調査のメモ',
    });
    const manyId = await createSurvey('many', alphaId, '2026-11-19');
    await createSurvey('empty', alphaId, '2026-11-18');
    await createSurvey('deleted', alphaId, '2026-11-21', { deletedAt: new Date() });
    await createSurvey('outside', outsideId, '2026-11-17');

    // 並び順は作った順の逆（並び順の昇順で返ることを確かめる）
    const fullCreated: Array<{ id: string; order: number }> = [];
    for (let i = 0; i < FULL_PHOTO_COUNT; i += 1) {
      const order = FULL_PHOTO_COUNT - 1 - i;
      // 1 枚だけ上限を超えるコメント（2,000 字で切られる）
      const comment = longText(`c${order}-`, i === 0 ? COMMENT_MAX_CHARS + 500 : COMMENT_MAX_CHARS);
      const id = await createPhoto(fullId, order, comment);
      if (i === 0) {
        longCommentPhotoId = id;
      }
      await prisma.imageAnnotation.create({
        data: { imageId: id, data: fullAnnotationData(order), hasDrawnAnnotations: true },
      });
      fullCreated.push({ id, order });
    }
    fullPhotoIds.push(...fullCreated.sort((a, b) => a.order - b.order).map((p) => p.id));

    for (let i = 0; i < MANY_PHOTO_COUNT; i += 1) {
      manyPhotoIds.push(await createPhoto(manyId, i, i % 2 === 0 ? null : `短いコメント${i}`));
    }

    // 一覧の検証用：調査日の新しい順が番号の順になる 55 件と、論理削除の 1 件
    const base = Date.parse('2026-10-01T00:00:00.000Z');
    for (let i = 0; i < PAGED_SURVEY_COUNT; i += 1) {
      const date = new Date(base - i * 86_400_000).toISOString().slice(0, 10);
      pagedSurveyIds.push(await createSurvey(`paged-${String(i).padStart(2, '0')}`, pagedId, date));
    }
    await createSurvey('paged-deleted', pagedId, '2026-10-02', { deletedAt: new Date() });

    // 同点の検証用：調査日がすべて同じ 60 件（並びは ID の昇順で決まる）
    for (let i = 0; i < TIED_SURVEY_COUNT; i += 1) {
      tiedSurveyIds.push(
        await createSurvey(`tied-${String(i).padStart(2, '0')}`, tiedId, '2026-09-01')
      );
    }

    const auditLogService = new AuditLogService({ prisma });
    deps = {
      guard: getSharedConnectorGuard(),
      siteSurveyService: new SiteSurveyService({ prisma, auditLogService }),
      annotationService: new AnnotationService({ prisma }),
      // 一覧と詳細は画像を返さない（写真の操作は connector-survey-photos-tool の試験で確かめる）
      photoRenderer: createPhotoRenderer({ storage: { get: async () => null } }),
      // 原寸の URL は connector-survey-photo-original-urls-tool の試験で確かめる
      signedUrlService: { getSignedUrlWithValidation: vi.fn() },
    };
    tools = createSiteSurveyToolDefinitions(deps);
  });

  afterAll(async () => {
    await cleanup();
  });

  describe('list_site_surveys（6.1）', () => {
    it('現場調査ごとの名称・調査日・写真の枚数を調査日の新しい順に返し、論理削除を出さない', async () => {
      const outcome = expectOk(
        await tools.listSiteSurveys.execute({ projectId: alphaId }, contextOf(salesId))
      );
      expect(outcome.data.siteSurveys).toEqual([
        {
          id: surveyId('full'),
          name: `${MARK}-full`,
          surveyDate: '2026-11-20',
          imageCount: FULL_PHOTO_COUNT,
        },
        {
          id: surveyId('many'),
          name: `${MARK}-many`,
          surveyDate: '2026-11-19',
          imageCount: MANY_PHOTO_COUNT,
        },
        { id: surveyId('empty'), name: `${MARK}-empty`, surveyDate: '2026-11-18', imageCount: 0 },
      ]);
      expect(outcome.data.total).toBe(3);
      expect(outcome.data.nextCursor).toBeUndefined();
      expect(outcome.data.asOf).toBe('2026-11-28T00:00:00.000Z');
      // 自由記述のメモは一覧に入れない
      expect(JSON.stringify(outcome.data)).not.toContain('調査のメモ');

      expect(outcome.export).toEqual({
        kind: 'connector_site_survey_list',
        projectId: alphaId,
        targetIds: [surveyId('full'), surveyId('many'), surveyId('empty')],
        itemCount: 3,
      });
    });

    it('1 回 50 件を返し、続きの手掛かりで重なりも抜けもなく残りを取る', async () => {
      const ctx = contextOf(salesId);
      const first = expectOk(await tools.listSiteSurveys.execute({ projectId: pagedId }, ctx));
      expect(first.data.siteSurveys.map((s) => s.id)).toEqual(pagedSurveyIds.slice(0, 50));
      expect(first.data.total).toBe(PAGED_SURVEY_COUNT);
      expect(first.export).toMatchObject({ itemCount: 50, targetIds: pagedSurveyIds.slice(0, 50) });
      expect(typeof first.data.nextCursor).toBe('string');

      const second = expectOk(
        await tools.listSiteSurveys.execute(
          { projectId: pagedId, cursor: first.data.nextCursor },
          ctx
        )
      );
      expect(second.data.siteSurveys.map((s) => s.id)).toEqual(pagedSurveyIds.slice(50));
      expect(second.data.nextCursor).toBeUndefined();
      expect(second.export).toMatchObject({ itemCount: 5, targetIds: pagedSurveyIds.slice(50) });
    });

    it('調査日が同じ調査は ID の昇順に並び、1 ページ目と続きを合わせて重なりも抜けもない', async () => {
      const ctx = contextOf(salesId);
      const expected = [...tiedSurveyIds].sort();

      const first = expectOk(await tools.listSiteSurveys.execute({ projectId: tiedId }, ctx));
      expect(first.data.total).toBe(TIED_SURVEY_COUNT);
      expect(first.data.siteSurveys).toHaveLength(50);
      const second = expectOk(
        await tools.listSiteSurveys.execute(
          { projectId: tiedId, cursor: first.data.nextCursor },
          ctx
        )
      );
      expect(second.data.nextCursor).toBeUndefined();

      const all = [...first.data.siteSurveys, ...second.data.siteSurveys].map((s) => s.id);
      expect(new Set(all).size).toBe(TIED_SURVEY_COUNT);
      expect(all).toEqual(expected);
    });

    it('別の案件の手掛かりは VALIDATION_FAILED にする', async () => {
      const ctx = contextOf(salesId);
      const first = expectOk(await tools.listSiteSurveys.execute({ projectId: pagedId }, ctx));
      const mismatched = await tools.listSiteSurveys.execute(
        { projectId: alphaId, cursor: first.data.nextCursor },
        ctx
      );
      expect(errorCodeOf(mismatched)).toBe('VALIDATION_FAILED');
    });

    it('範囲外と存在しない案件は同じ NOT_FOUND にし、権限が無ければ FORBIDDEN にする', async () => {
      const ctx = contextOf(salesId);
      const outside = await tools.listSiteSurveys.execute({ projectId: outsideId }, ctx);
      const missing = await tools.listSiteSurveys.execute({ projectId: MISSING_ID }, ctx);
      expect(errorCodeOf(outside)).toBe('NOT_FOUND');
      expect(outside).toEqual(missing);

      const forbidden = await tools.listSiteSurveys.execute(
        { projectId: alphaId },
        contextOf(noPermissionId)
      );
      expect(errorCodeOf(forbidden)).toBe('FORBIDDEN');
    });
  });

  describe('get_site_survey（6.2, 6.4）', () => {
    it('上限まで埋めた写真 50 枚を予算まで詰めて返し、続きの手掛かりで全件を重なりなく取る', async () => {
      const ctx = contextOf(salesId);
      const id = surveyId('full');
      const pages: Array<Extract<ToolOutcome<GetSiteSurveyResult>, { ok: true }>> = [];
      let cursor: string | undefined;
      do {
        const page = expectOk(
          await tools.getSiteSurvey.execute({ projectId: alphaId, siteSurveyId: id, cursor }, ctx)
        );
        pages.push(page);
        cursor = page.data.nextCursor;
      } while (cursor !== undefined && pages.length < 20);

      // 1 回に入らず、続きに分かれる
      expect(pages.length).toBeGreaterThan(1);
      expect(cursor).toBeUndefined();

      const all = pages.flatMap((p) => p.data.photos);
      expect(all.map((p) => p.imageId)).toEqual(fullPhotoIds);
      expect(all.map((p) => p.displayOrder)).toEqual(
        Array.from({ length: FULL_PHOTO_COUNT }, (_, i) => i)
      );

      for (const page of pages) {
        // 結果の文字は詰める目安（145,000 字）に収まり、画像は返さない
        expect(JSON.stringify(page.data).length).toBeLessThanOrEqual(RESULT_TARGET_CHARS);
        expect(page.images).toBeUndefined();
        expect(page.data.siteSurvey).toMatchObject({
          id,
          projectId: alphaId,
          name: `${MARK}-full`,
          surveyDate: '2026-11-20',
          memo: '調査のメモ',
          imageCount: FULL_PHOTO_COUNT,
        });
        // 出力の記録は、その回に返した写真の件数と ID
        const photoIds = page.data.photos.map((p) => p.imageId);
        expect(page.export).toEqual({
          kind: 'connector_site_survey_detail',
          projectId: alphaId,
          targetIds: [id, ...photoIds],
          itemCount: photoIds.length,
        });
      }

      for (const photo of all) {
        // コメントは 2,000 字（符号位置）まで、注釈は上限で切った要約
        expect(Array.from(photo.comment ?? '').length).toBe(COMMENT_MAX_CHARS);
        expect(photo.annotations.truncated).toBe(true);
        expect(photo.annotations.originalCount).toBe(53);
        const texts = photo.annotations.items.flatMap((item) =>
          item.kind === 'text' ? [item.text] : []
        );
        expect(texts.every((t) => Array.from(t).length <= ANNOTATION_FIELD_MAX_CHARS)).toBe(true);
        expect(texts.reduce((n, t) => n + Array.from(t).length, 0)).toBe(
          ANNOTATION_TOTAL_MAX_CHARS
        );
      }
      const longComment = all.find((p) => p.imageId === longCommentPhotoId);
      expect(longComment?.truncatedFields).toEqual(['comment']);
      expect(all.filter((p) => p.truncatedFields !== undefined)).toHaveLength(1);
    });

    it('1 回に返す写真は 50 枚までで、残りは続きの手掛かりで取る', async () => {
      const ctx = contextOf(salesId);
      const input = { projectId: alphaId, siteSurveyId: surveyId('many') };
      const first = expectOk(await tools.getSiteSurvey.execute(input, ctx));
      expect(first.data.photos.map((p) => p.imageId)).toEqual(manyPhotoIds.slice(0, 50));
      expect(first.data.photos[1]).toEqual({
        imageId: manyPhotoIds[1],
        displayOrder: 1,
        comment: '短いコメント1',
        annotations: { items: [], truncated: false, originalCount: 0 },
      });
      expect(first.data.photos[0]?.comment).toBeNull();

      const second = expectOk(
        await tools.getSiteSurvey.execute({ ...input, cursor: first.data.nextCursor }, ctx)
      );
      expect(second.data.photos.map((p) => p.imageId)).toEqual(manyPhotoIds.slice(50));
      expect(second.data.nextCursor).toBeUndefined();
      expect(second.export).toMatchObject({ itemCount: 10 });
    });

    it('写真の無い調査も情報と空の一覧を返し、出力を記録する', async () => {
      const id = surveyId('empty');
      const outcome = expectOk(
        await tools.getSiteSurvey.execute(
          { projectId: alphaId, siteSurveyId: id },
          contextOf(salesId)
        )
      );
      expect(outcome.data.photos).toEqual([]);
      expect(outcome.data.siteSurvey).toMatchObject({ id, imageCount: 0, memo: null });
      expect(outcome.data.nextCursor).toBeUndefined();
      expect(outcome.export).toEqual({
        kind: 'connector_site_survey_detail',
        projectId: alphaId,
        targetIds: [id],
        itemCount: 0,
      });
    });

    it('別の調査や別の操作の手掛かりは VALIDATION_FAILED にする', async () => {
      const ctx = contextOf(salesId);
      const detail = expectOk(
        await tools.getSiteSurvey.execute(
          { projectId: alphaId, siteSurveyId: surveyId('many') },
          ctx
        )
      );
      const otherSurvey = await tools.getSiteSurvey.execute(
        { projectId: alphaId, siteSurveyId: surveyId('full'), cursor: detail.data.nextCursor },
        ctx
      );
      expect(errorCodeOf(otherSurvey)).toBe('VALIDATION_FAILED');

      const list = expectOk(await tools.listSiteSurveys.execute({ projectId: pagedId }, ctx));
      const otherTool = await tools.getSiteSurvey.execute(
        { projectId: pagedId, siteSurveyId: pagedSurveyIds[0]!, cursor: list.data.nextCursor },
        ctx
      );
      expect(errorCodeOf(otherTool)).toBe('VALIDATION_FAILED');
    });

    it('論理削除・親の食い違い・範囲外・不在は同じ NOT_FOUND にし、範囲外だけを記録する', async () => {
      const ctx = contextOf(salesId);
      const deleted = await tools.getSiteSurvey.execute(
        { projectId: alphaId, siteSurveyId: surveyId('deleted') },
        ctx
      );
      const mismatched = await tools.getSiteSurvey.execute(
        { projectId: pagedId, siteSurveyId: surveyId('full') },
        ctx
      );
      const outside = await tools.getSiteSurvey.execute(
        { projectId: outsideId, siteSurveyId: surveyId('outside') },
        ctx
      );
      const missing = await tools.getSiteSurvey.execute(
        { projectId: alphaId, siteSurveyId: MISSING_ID },
        ctx
      );
      expect(errorCodeOf(missing)).toBe('NOT_FOUND');
      expect(deleted).toEqual(missing);
      expect(mismatched).toEqual(missing);
      expect(outside).toEqual(missing);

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
      const outcome = await tools.getSiteSurvey.execute(
        { projectId: alphaId, siteSurveyId: surveyId('full') },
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

    function textOf(result: Awaited<ReturnType<RegisteredTool['run']>>): string {
      expect(result.isError).toBeUndefined();
      expect(result.content).toHaveLength(1);
      const block = result.content[0];
      return block?.type === 'text' ? block.text : '';
    }

    it('一覧と詳細の結果が返した件数と ID で外部アプリつきに記録される', async () => {
      const registered = createSiteSurveyTools(deps);
      expect(registered.map((t) => t.name)).toEqual([
        'list_site_surveys',
        'get_site_survey',
        'get_survey_photos',
        'get_survey_photo_original_urls',
      ]);
      expect(registered.every((t) => t.scope === 'read')).toBe(true);
      const [list, detail] = registered;
      const ctx = contextOf(salesId);
      const before = new Date();

      const listData = JSON.parse(
        textOf(await list!.run({ projectId: alphaId }, ctx, runDeps()))
      ) as ListSiteSurveysResult;
      expect(listData.siteSurveys).toHaveLength(3);

      const detailText = textOf(
        await detail!.run({ projectId: alphaId, siteSurveyId: surveyId('full') }, ctx, runDeps())
      );
      expect(detailText.length).toBeLessThanOrEqual(RESULT_TARGET_CHARS);
      const detailData = JSON.parse(detailText) as GetSiteSurveyResult;
      const photoIds = detailData.photos.map((p) => p.imageId);
      expect(photoIds.length).toBeGreaterThan(0);

      const logs = await prisma.auditLog.findMany({
        where: { action: 'DATA_EXPORTED', actorId: salesId, createdAt: { gte: before } },
        orderBy: { createdAt: 'asc' },
      });
      expect(logs.map((l) => l.metadata)).toEqual([
        expect.objectContaining({
          kind: 'connector_site_survey_list',
          projectId: alphaId,
          targetIds: listData.siteSurveys.map((s) => s.id),
          itemCount: 3,
          externalClientId: CLIENT_ID,
        }),
        expect.objectContaining({
          kind: 'connector_site_survey_detail',
          projectId: alphaId,
          targetIds: [surveyId('full'), ...photoIds],
          itemCount: photoIds.length,
          externalClientId: CLIENT_ID,
        }),
      ]);
    });

    it('入力の検査に通らない値は VALIDATION_FAILED と、欄と日本語の理由を返す', async () => {
      const [list, detail] = createSiteSurveyTools(deps);
      const ctx = contextOf(salesId);

      /** 結果の誤りの欄（path → reason）。英語の既定の文が混ざらないことも確かめる */
      async function fieldsOf(
        tool: RegisteredTool['run'],
        input: unknown
      ): Promise<Record<string, string>> {
        const result = await tool(input, ctx, runDeps());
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

      expect(await fieldsOf(list!.run, {})).toEqual({
        projectId: '案件の ID の形が正しくありません',
      });
      expect(await fieldsOf(list!.run, { projectId: alphaId, cursor: 1 })).toEqual({
        cursor: '続きの手掛かりは文字で指定してください',
      });
      expect(await fieldsOf(list!.run, { projectId: alphaId, cursor: '' })).toEqual({
        cursor: '続きの手掛かりが空です',
      });
      expect(await fieldsOf(list!.run, { projectId: alphaId, search: '調査' })).toEqual({
        input: '知らない欄があります（search）。この操作が受ける欄だけを渡してください',
      });
      expect(await fieldsOf(detail!.run, { projectId: alphaId, siteSurveyId: 'x' })).toEqual({
        siteSurveyId: '現場調査の ID の形が正しくありません',
      });
      expect(
        await fieldsOf(detail!.run, {
          projectId: alphaId,
          siteSurveyId: surveyId('full'),
          withImages: true,
        })
      ).toEqual({
        input: '知らない欄があります（withImages）。この操作が受ける欄だけを渡してください',
      });
      expect(await fieldsOf(detail!.run, 'full')).toEqual({
        input: '入力はオブジェクトで渡してください',
      });
    });
  });
});
