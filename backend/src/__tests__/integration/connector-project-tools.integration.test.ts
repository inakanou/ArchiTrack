/**
 * @fileoverview 案件の一覧と詳細の操作の統合検証（claude-connector タスク 4.1）
 *
 * テスト用の実データベースで、操作の実行（`execute`）を呼び出しの文脈で直に呼んで確かめる。
 * /mcp の操作の表への登録と /mcp を通した確かめは結合のタスク（7）が持つ。
 * - 一覧は閲覧範囲の中だけを、画面の一覧と同じ検索と状態で絞り込み、概要を入れずに 1 回 50 件で返し、
 *   続きの手掛かりで重なりも抜けもなく次の 50 件を取れる（5.1）
 * - 詳細は詳細画面の基本の情報と、現場調査と受領見積書の件数（論理削除を除く）を返す（5.2）
 * - 受領見積書の件数は、画面の案件の詳細と同じく見積依頼の閲覧の権限があるときだけ返し、
 *   無ければ欄を省く。拒否ではないため権限の拒否を記録しない（2.7。2026-11-28 の利用者の判断）
 * - 論理削除された案件は一覧にも詳細にも出ず、範囲外の案件の詳細は不在と同じ NOT_FOUND になる（5.3）
 * - 出力の記録の内容（種別・案件・返した件数と ID）が返り、共通の手順で外部アプリつきの記録になる（3.1）
 *
 * Requirements (claude-connector): 2.7, 5.1, 5.2, 5.3
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { PrismaClient, ProjectStatus } from '../../generated/prisma/client.js';
import getPrismaClient from '../../db.js';
import { initRedis } from '../../redis.js';
import { getSharedRBACService } from '../../services/rbac.service.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { ProjectService } from '../../services/project.service.js';
import { ExportAuditService } from '../../services/export-audit.service.js';
import { getSharedProjectScopeService } from '../../services/project-scope.service.js';
import { getSharedConnectorGuard } from '../../connector/connector-guard.js';
import { createResultBudget } from '../../connector/result-budget.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  RunToolDeps,
  ToolOutcome,
} from '../../connector/connector.types.js';
import {
  createProjectToolDefinitions,
  createProjectTools,
  type GetProjectResult,
  type ListProjectsResult,
} from '../../connector/tools/project-tools.js';
import { seedPermissions, seedRolePermissions, seedRoles } from '../../utils/seed-helpers.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import { createTestUser } from './test-user-factory.js';

const MARK = 'test-cc41-project-tools';
const MEMBER_ROLE = `${MARK}-member`;
const NO_PERMISSION_ROLE = `${MARK}-none`;
/** project:read と estimate_request:read を持つロール（画面で受領見積書の件数が見える利用者） */
const ESTIMATE_READER_ROLE = `${MARK}-estimate-reader`;
const TEST_ROLES = [MEMBER_ROLE, NO_PERMISSION_ROLE, ESTIMATE_READER_ROLE];
const CLIENT_ID = `${MARK}-client`;
const PAGED_PROJECT_COUNT = 55;
/** 更新日時がすべて同じ案件の数（1 ページの 50 件を超える） */
const TIED_PROJECT_COUNT = 60;
const MISSING_PROJECT_ID = '00000000-0000-4000-8000-000000000000';

function contextOf(userId: string): ConnectorCallContext {
  return {
    principal: { userId, clientId: CLIENT_ID, connectionId: `${MARK}-conn`, scopes: ['read'] },
    request: {
      requestId: `${MARK}-req`,
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.41',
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

describe('案件の一覧と詳細の操作（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let tools: ReturnType<typeof createProjectToolDefinitions>;
  let salesId: string;
  let pagerId: string;
  let tiedId: string;
  /** 更新日時がすべて同じ案件の ID */
  const tiedProjectIds: string[] = [];
  let adminId: string;
  let noPermissionId: string;
  /** 案件 alpha の工事担当で、見積依頼の閲覧の権限を持つ */
  let estimateReaderId: string;
  /** 名前 → 案件 ID */
  const projects = new Map<string, string>();

  function projectId(name: string): string {
    const id = projects.get(name);
    if (id === undefined) {
      throw new Error(`前提の欠落: 案件 ${name} が無い`);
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
    await prisma.receivedQuotation.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.siteSurvey.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.projectStatusHistory.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.tradingPartner.deleteMany({ where: { name: { contains: MARK } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.rolePermission.deleteMany({
      where: { role: { name: { in: TEST_ROLES } } },
    });
    await prisma.role.deleteMany({ where: { name: { in: TEST_ROLES } } });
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

  async function createProject(
    suffix: string,
    data: {
      salesPersonId: string;
      createdById: string;
      constructionPersonId?: string;
      tradingPartnerId?: string;
      status?: ProjectStatus;
      siteAddress?: string;
      description?: string;
      deletedAt?: Date | null;
      updatedAt?: Date;
    }
  ): Promise<string> {
    const project = await prisma.project.create({
      data: { name: `${MARK}-${suffix}`, ...data },
      select: { id: true },
    });
    projects.set(suffix, project.id);
    return project.id;
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    await initRedis();
    await cleanup();
    await seedRoles(prisma);
    await seedPermissions(prisma);
    await seedRolePermissions(prisma);

    // project:read を持ち、project:read_all を持たないロール
    const member = await prisma.role.create({
      data: { name: MEMBER_ROLE, description: 'claude-connector タスク 4.1 の検証用' },
    });
    const permission = await prisma.permission.findFirstOrThrow({
      where: { resource: 'project', action: 'read' },
    });
    await prisma.rolePermission.create({
      data: { roleId: member.id, permissionId: permission.id },
    });
    await prisma.role.create({
      data: { name: NO_PERMISSION_ROLE, description: 'claude-connector タスク 4.1 の検証用' },
    });
    const estimateReader = await prisma.role.create({
      data: { name: ESTIMATE_READER_ROLE, description: 'claude-connector タスク 4.1 の検証用' },
    });
    const estimateRequestRead = await prisma.permission.findFirstOrThrow({
      where: { resource: 'estimate_request', action: 'read' },
    });
    await prisma.rolePermission.createMany({
      data: [
        { roleId: estimateReader.id, permissionId: permission.id },
        { roleId: estimateReader.id, permissionId: estimateRequestRead.id },
      ],
    });

    salesId = await createUser('sales', MEMBER_ROLE);
    const constructionId = await createUser('construction', ESTIMATE_READER_ROLE);
    estimateReaderId = constructionId;
    pagerId = await createUser('pager', MEMBER_ROLE);
    tiedId = await createUser('tied', MEMBER_ROLE);
    noPermissionId = await createUser('none', NO_PERMISSION_ROLE);
    adminId = await createUser('admin', 'admin');

    const partner = await prisma.tradingPartner.create({
      data: { name: `${MARK}-取引先`, nameKana: 'テストトリヒキサキ', address: '東京都' },
      select: { id: true },
    });

    const alphaId = await createProject('alpha', {
      salesPersonId: salesId,
      constructionPersonId: constructionId,
      createdById: adminId,
      tradingPartnerId: partner.id,
      status: 'SURVEYING',
      siteAddress: '東京都千代田区1-1',
      description: '案件の概要（一覧には入れない）',
    });
    await createProject('beta', {
      salesPersonId: salesId,
      createdById: adminId,
      status: 'ESTIMATING',
    });
    await createProject('deleted', {
      salesPersonId: salesId,
      createdById: adminId,
      status: 'SURVEYING',
      deletedAt: new Date(),
    });
    await createProject('outside', { salesPersonId: adminId, createdById: adminId });

    // 件数：現場調査 2 件（論理削除の 1 件を除く）、受領見積書 1 件（論理削除の 1 件を除く）
    await prisma.siteSurvey.createMany({
      data: [
        { projectId: alphaId, name: `${MARK}-survey-1`, surveyDate: new Date('2026-11-01') },
        { projectId: alphaId, name: `${MARK}-survey-2`, surveyDate: new Date('2026-11-02') },
        {
          projectId: alphaId,
          name: `${MARK}-survey-deleted`,
          surveyDate: new Date('2026-11-03'),
          deletedAt: new Date(),
        },
      ],
    });
    await prisma.receivedQuotation.createMany({
      data: [
        {
          projectId: alphaId,
          vendorName: `${MARK}-業者`,
          name: `${MARK}-rq-1`,
          submittedAt: new Date('2026-11-05'),
        },
        {
          projectId: alphaId,
          vendorName: `${MARK}-業者`,
          name: `${MARK}-rq-deleted`,
          submittedAt: new Date('2026-11-06'),
          deletedAt: new Date(),
        },
      ],
    });

    // ページ送りの検証用：更新日時の新しい順が名前の番号の順になる 55 件
    const base = Date.parse('2026-10-01T00:00:00.000Z');
    for (let i = 0; i < PAGED_PROJECT_COUNT; i += 1) {
      await createProject(`page-${String(i).padStart(2, '0')}`, {
        salesPersonId: pagerId,
        createdById: pagerId,
        updatedAt: new Date(base - i * 60_000),
      });
    }

    // 同点の検証用：更新日時がすべて同じ 60 件（並びは ID の昇順で決まる）
    const tiedAt = new Date('2026-09-01T00:00:00.000Z');
    for (let i = 0; i < TIED_PROJECT_COUNT; i += 1) {
      tiedProjectIds.push(
        await createProject(`tied-${String(i).padStart(2, '0')}`, {
          salesPersonId: tiedId,
          createdById: tiedId,
          updatedAt: tiedAt,
        })
      );
    }

    tools = createProjectToolDefinitions({
      guard: getSharedConnectorGuard(),
      projectService: new ProjectService({
        prisma,
        auditLogService: new AuditLogService({ prisma }),
      }),
    });
  });

  afterAll(async () => {
    await cleanup();
  });

  describe('list_projects（5.1, 5.3）', () => {
    it('閲覧範囲の中だけを返し、論理削除と範囲外を出さず、概要を入れない', async () => {
      const outcome = expectOk(
        await tools.listProjects.execute({ search: MARK }, contextOf(salesId))
      );
      const ids = outcome.data.projects.map((p) => p.id).sort();
      expect(ids).toEqual([projectId('alpha'), projectId('beta')].sort());
      expect(outcome.data.nextCursor).toBeUndefined();
      expect(outcome.data.total).toBe(2);
      expect(outcome.data.asOf).toBe('2026-11-28T00:00:00.000Z');

      const alpha = outcome.data.projects.find((p) => p.id === projectId('alpha'));
      expect(alpha).toMatchObject({
        name: `${MARK}-alpha`,
        customer: { name: `${MARK}-取引先` },
        status: 'SURVEYING',
        statusLabel: '調査中',
        siteAddress: '東京都千代田区1-1',
        salesPerson: { id: salesId, displayName: `${MARK}-sales` },
        constructionPerson: { displayName: `${MARK}-construction` },
      });
      expect(alpha).not.toHaveProperty('description');
      expect(JSON.stringify(outcome.data)).not.toContain('案件の概要');

      // 出力の記録の内容：案件なしの種別と、実際に返した件数と ID
      expect(outcome.export).toEqual({
        kind: 'connector_project_list',
        projectId: null,
        targetIds: outcome.data.projects.map((p) => p.id),
        itemCount: 2,
      });
    });

    it('画面の一覧と同じ検索（名称・取引先・担当者）と状態で絞り込む', async () => {
      const ctx = contextOf(salesId);
      const byName = expectOk(await tools.listProjects.execute({ search: `${MARK}-alpha` }, ctx));
      expect(byName.data.projects.map((p) => p.id)).toEqual([projectId('alpha')]);

      const byPartner = expectOk(
        await tools.listProjects.execute({ search: `${MARK}-取引先` }, ctx)
      );
      expect(byPartner.data.projects.map((p) => p.id)).toEqual([projectId('alpha')]);

      const byConstruction = expectOk(
        await tools.listProjects.execute({ search: `${MARK}-construction` }, ctx)
      );
      expect(byConstruction.data.projects.map((p) => p.id)).toEqual([projectId('alpha')]);

      const byStatus = expectOk(
        await tools.listProjects.execute({ search: MARK, status: ['ESTIMATING'] }, ctx)
      );
      expect(byStatus.data.projects.map((p) => p.id)).toEqual([projectId('beta')]);
      expect(byStatus.export).toMatchObject({ targetIds: [projectId('beta')], itemCount: 1 });

      // 論理削除された案件は状態で絞っても出ない
      const deletedStatus = expectOk(
        await tools.listProjects.execute({ search: `${MARK}-deleted`, status: ['SURVEYING'] }, ctx)
      );
      expect(deletedStatus.data.projects).toEqual([]);
      expect(deletedStatus.export).toEqual({
        kind: 'connector_project_list',
        projectId: null,
        targetIds: [],
        itemCount: 0,
      });
    });

    it('1 回 50 件を更新日時の新しい順に返し、続きの手掛かりで重なりも抜けもなく残りを取る', async () => {
      const ctx = contextOf(pagerId);
      const expected = Array.from({ length: PAGED_PROJECT_COUNT }, (_, i) =>
        projectId(`page-${String(i).padStart(2, '0')}`)
      );

      const first = expectOk(await tools.listProjects.execute({ search: MARK }, ctx));
      expect(first.data.projects.map((p) => p.id)).toEqual(expected.slice(0, 50));
      expect(first.data.total).toBe(PAGED_PROJECT_COUNT);
      expect(first.export).toMatchObject({ itemCount: 50, targetIds: expected.slice(0, 50) });
      const cursor = first.data.nextCursor;
      expect(typeof cursor).toBe('string');

      const second = expectOk(await tools.listProjects.execute({ search: MARK, cursor }, ctx));
      expect(second.data.projects.map((p) => p.id)).toEqual(expected.slice(50));
      expect(second.data.nextCursor).toBeUndefined();
      expect(second.export).toMatchObject({ itemCount: 5, targetIds: expected.slice(50) });
    });

    it('更新日時が同じ案件は ID の昇順に並び、1 ページ目と続きを合わせて重なりも抜けもない', async () => {
      const ctx = contextOf(tiedId);
      const expected = [...tiedProjectIds].sort();

      const first = expectOk(await tools.listProjects.execute({ search: MARK }, ctx));
      expect(first.data.total).toBe(TIED_PROJECT_COUNT);
      expect(first.data.projects).toHaveLength(50);
      const second = expectOk(
        await tools.listProjects.execute({ search: MARK, cursor: first.data.nextCursor }, ctx)
      );
      expect(second.data.nextCursor).toBeUndefined();

      const all = [...first.data.projects, ...second.data.projects].map((p) => p.id);
      expect(new Set(all).size).toBe(TIED_PROJECT_COUNT);
      expect(all).toEqual(expected);
    });

    it('別の絞り込みの条件の手掛かりは VALIDATION_FAILED にする', async () => {
      const ctx = contextOf(pagerId);
      const first = expectOk(await tools.listProjects.execute({ search: MARK }, ctx));
      const mismatched = await tools.listProjects.execute(
        { search: `${MARK}-page`, cursor: first.data.nextCursor },
        ctx
      );
      expect(errorCodeOf(mismatched)).toBe('VALIDATION_FAILED');
    });

    it('状態の並びが違っても同じ条件の手掛かりとして通す', async () => {
      const ctx = contextOf(pagerId);
      const first = expectOk(
        await tools.listProjects.execute({ search: MARK, status: ['PREPARING', 'SURVEYING'] }, ctx)
      );
      expect(first.data.projects).toHaveLength(50);
      const second = await tools.listProjects.execute(
        { search: MARK, status: ['SURVEYING', 'PREPARING'], cursor: first.data.nextCursor },
        ctx
      );
      expect(expectOk(second).data.projects).toHaveLength(5);
    });

    it('案件の閲覧の権限が無ければ FORBIDDEN にする', async () => {
      const outcome = await tools.listProjects.execute({}, contextOf(noPermissionId));
      expect(errorCodeOf(outcome)).toBe('FORBIDDEN');
    });
  });

  describe('get_project（5.2, 5.3）', () => {
    it('詳細画面の基本の情報と、論理削除を除く現場調査と受領見積書の件数を返す（見積依頼の閲覧の権限あり）', async () => {
      const id = projectId('alpha');
      const outcome = expectOk(
        await tools.getProject.execute({ projectId: id }, contextOf(estimateReaderId))
      );
      expect(outcome.data.project).toMatchObject({
        id,
        name: `${MARK}-alpha`,
        customer: { name: `${MARK}-取引先`, nameKana: 'テストトリヒキサキ' },
        salesPerson: { id: salesId, displayName: `${MARK}-sales` },
        constructionPerson: { displayName: `${MARK}-construction` },
        siteAddress: '東京都千代田区1-1',
        status: 'SURVEYING',
        statusLabel: '調査中',
        description: '案件の概要（一覧には入れない）',
      });
      expect(outcome.data.counts).toEqual({ siteSurveys: 2, receivedQuotations: 1 });
      expect(outcome.export).toEqual({
        kind: 'connector_project_detail',
        projectId: id,
        targetIds: [id],
        itemCount: 1,
      });
    });

    it('見積依頼の閲覧の権限が無ければ、受領見積書の件数の欄を省き、権限の拒否を記録しない（2.7）', async () => {
      const id = projectId('alpha');
      const deniedLogs = () =>
        prisma.auditLog.count({ where: { action: 'PERMISSION_CHECK_FAILED', actorId: salesId } });
      const before = await deniedLogs();

      const outcome = expectOk(
        await tools.getProject.execute({ projectId: id }, contextOf(salesId))
      );
      expect(outcome.data.project).toMatchObject({ id, name: `${MARK}-alpha` });
      expect(outcome.data.counts).toEqual({ siteSurveys: 2 });
      expect(outcome.data.counts).not.toHaveProperty('receivedQuotations');
      expect(outcome.export).toEqual({
        kind: 'connector_project_detail',
        projectId: id,
        targetIds: [id],
        itemCount: 1,
      });
      expect(await deniedLogs()).toBe(before);
    });

    it('論理削除された案件と範囲外の案件は、不在と同じ NOT_FOUND にする', async () => {
      const ctx = contextOf(salesId);
      const deleted = await tools.getProject.execute({ projectId: projectId('deleted') }, ctx);
      const outside = await tools.getProject.execute({ projectId: projectId('outside') }, ctx);
      const missing = await tools.getProject.execute({ projectId: MISSING_PROJECT_ID }, ctx);
      expect(errorCodeOf(deleted)).toBe('NOT_FOUND');
      expect(outside).toEqual(missing);
      expect(deleted).toEqual(missing);

      // 範囲外だけを外部アプリつきで記録する
      const logs = await prisma.auditLog.findMany({
        where: { action: 'PROJECT_SCOPE_DENIED', actorId: salesId },
      });
      expect(logs.map((l) => l.targetId)).toEqual([projectId('outside')]);
      expect(logs[0]!.metadata).toMatchObject({ externalClientId: CLIENT_ID });
    });

    it('案件の閲覧の権限が無ければ FORBIDDEN にする', async () => {
      const outcome = await tools.getProject.execute(
        { projectId: projectId('alpha') },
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

    it('一覧と詳細の結果が返した件数と ID で外部アプリつきに記録される', async () => {
      const registered = createProjectTools({
        guard: getSharedConnectorGuard(),
        projectService: new ProjectService({
          prisma,
          auditLogService: new AuditLogService({ prisma }),
        }),
      });
      expect(registered.map((t) => t.name)).toEqual(['list_projects', 'get_project']);
      expect(registered.every((t) => t.scope === 'read')).toBe(true);
      const [list, detail] = registered;
      const ctx = contextOf(salesId);

      const listResult = await list!.run({ search: `${MARK}-alpha` }, ctx, runDeps());
      expect(listResult.isError).toBeUndefined();
      const listText = listResult.content[0];
      expect(listText?.type).toBe('text');
      const listData = JSON.parse(
        listText?.type === 'text' ? listText.text : ''
      ) as ListProjectsResult;
      expect(listData.projects.map((p) => p.id)).toEqual([projectId('alpha')]);

      const detailResult = await detail!.run({ projectId: projectId('alpha') }, ctx, runDeps());
      expect(detailResult.isError).toBeUndefined();
      const detailText = detailResult.content[0];
      const detailData = JSON.parse(
        detailText?.type === 'text' ? detailText.text : ''
      ) as GetProjectResult;
      // salesId は見積依頼の閲覧の権限を持たないため、受領見積書の件数の欄は無い
      expect(detailData.counts).toEqual({ siteSurveys: 2 });

      const logs = await prisma.auditLog.findMany({
        where: { action: 'DATA_EXPORTED', actorId: salesId },
        orderBy: { createdAt: 'asc' },
      });
      expect(logs.map((l) => l.metadata)).toEqual([
        expect.objectContaining({
          kind: 'connector_project_list',
          projectId: null,
          targetIds: [projectId('alpha')],
          itemCount: 1,
          externalClientId: CLIENT_ID,
        }),
        expect.objectContaining({
          kind: 'connector_project_detail',
          projectId: projectId('alpha'),
          targetIds: [projectId('alpha')],
          itemCount: 1,
          externalClientId: CLIENT_ID,
        }),
      ]);
    });

    it('入力の検査に通らない値は VALIDATION_FAILED と、欄と日本語の理由を返す', async () => {
      const [list, detail] = createProjectTools({
        guard: getSharedConnectorGuard(),
        projectService: new ProjectService({
          prisma,
          auditLogService: new AuditLogService({ prisma }),
        }),
      });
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

      expect(await fieldsOf(list!.run, { search: 'a' })).toEqual({
        search: '2文字以上で入力してください',
      });
      expect(await fieldsOf(list!.run, { status: ['UNKNOWN'] })).toEqual({
        'status.0': '無効なステータスです',
      });
      // 型の誤り（数の検索・文字の状態・数の手掛かり）
      expect(await fieldsOf(list!.run, { search: 1, status: 'A', cursor: 2 })).toEqual({
        search: '検索は文字で指定してください',
        status: '状態は配列（例：["SURVEYING"]）で指定してください',
        cursor: '続きの手掛かりは文字で指定してください',
      });
      // 知らない欄は欄の名前を示す
      expect(await fieldsOf(list!.run, { keyword: '案件' })).toEqual({
        input: '知らない欄があります（keyword）。この操作が受ける欄だけを渡してください',
      });
      expect(await fieldsOf(detail!.run, { projectId: 'not-a-uuid' })).toEqual({
        projectId: '案件の ID の形が正しくありません',
      });
      expect(await fieldsOf(detail!.run, { projectId: projectId('alpha'), extra: 1 })).toEqual({
        input: '知らない欄があります（extra）。この操作が受ける欄だけを渡してください',
      });
      expect(await fieldsOf(detail!.run, null)).toEqual({
        input: '入力はオブジェクトで渡してください',
      });
    });
  });
});
