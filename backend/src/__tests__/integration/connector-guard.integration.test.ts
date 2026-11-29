/**
 * @fileoverview connector の許可の判定の統合検証（claude-connector タスク 2.1）
 *
 * テスト用の実データベースと実 Redis（権限キャッシュ）で、共有の部品から組み立てた ConnectorGuard を確かめる。
 * - 一覧の閲覧範囲の絞り込みの条件（`projectScopeWhere`）を案件の一覧の取得に渡したとき、画面の案件の一覧
 *   （`GET /api/projects`）と同じ案件を選ぶ（2.1, 2.4）
 * - 権限を外し、画面の経路と同じ権限キャッシュの無効化を行った直後の次の判定で FORBIDDEN になり、
 *   外部アプリつきの権限の拒否が監査に残る（2.3, 2.6, 3.4）
 * - 範囲外の案件の判定で、外部アプリつきの範囲外の記録が監査に残る（2.4, 3.4）
 *
 * Requirements (claude-connector): 2.1, 2.3, 2.4, 2.6, 3.4
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { validateEnv } from '../../config/env.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

// 環境変数を初期化（トークン発行の鍵を読むため、アプリとサービスのインポート前に実行）
validateEnv();

import app from '../../app.js';
import getPrismaClient from '../../db.js';
import redis, { initRedis } from '../../redis.js';
import tokenService from '../../services/token.service.js';
import { getSharedRBACService } from '../../services/rbac.service.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { ProjectService } from '../../services/project.service.js';
import { getSharedConnectorGuard } from '../../connector/connector-guard.js';
import type { ConnectorCallContext } from '../../connector/connector.types.js';
import { seedPermissions, seedRolePermissions, seedRoles } from '../../utils/seed-helpers.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import { createTestUser } from './test-user-factory.js';

const MARK = 'test-cc21-connector-guard';
const MEMBER_ROLE = `${MARK}-member`;
const CLIENT_ID = `${MARK}-client`;

interface TestUser {
  id: string;
  token: string;
}

function contextOf(userId: string): ConnectorCallContext {
  return {
    principal: { userId, clientId: CLIENT_ID, connectionId: `${MARK}-conn`, scopes: ['read'] },
    request: {
      requestId: `${MARK}-req`,
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.21',
      userAgent: 'Claude-User/1.0',
    },
    now: new Date(),
  };
}

describe('ConnectorGuard（統合・実 DB・実 Redis）', () => {
  let prisma: PrismaClient;
  let projectService: ProjectService;
  let memberRoleId: string;
  let sales: TestUser;
  let construction: TestUser;
  let creator: TestUser;
  let outsider: TestUser;
  let admin: TestUser;
  let revoked: TestUser;
  /** 名前 → 案件 ID */
  const projects = new Map<string, string>();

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
    await prisma.projectStatusHistory.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.rolePermission.deleteMany({ where: { role: { name: MEMBER_ROLE } } });
    await prisma.role.deleteMany({ where: { name: MEMBER_ROLE } });
  }

  async function createUser(suffix: string, roleName: string): Promise<TestUser> {
    const role = await prisma.role.findUnique({ where: { name: roleName } });
    if (!role) {
      throw new Error(`前提の欠落: ロール ${roleName} が試験 DB に無い`);
    }
    const email = `${MARK}-${suffix}@example.com`;
    const user = await createTestUser(prisma, {
      email,
      displayName: `${MARK}-${suffix}`,
      passwordHash: 'not-used',
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    const token = await tokenService.generateAccessToken({
      accessTokenGeneration: 0,
      userId: user.id,
      email,
      roles: [roleName],
    });
    return { id: user.id, token };
  }

  async function createProject(
    suffix: string,
    people: { salesPersonId: string; constructionPersonId?: string; createdById: string },
    deletedAt: Date | null = null
  ): Promise<void> {
    const project = await prisma.project.create({
      data: { name: `${MARK}-${suffix}`, ...people, deletedAt },
      select: { id: true },
    });
    projects.set(suffix, project.id);
  }

  /** 画面の案件の一覧（GET /api/projects）が返す、本検証の案件の ID */
  async function screenProjectIds(user: TestUser): Promise<string[]> {
    const response = await request(app)
      .get('/api/projects')
      .query({ search: MARK, limit: 100 })
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);
    return (response.body.data as Array<{ id: string }>).map((p) => p.id).sort();
  }

  /** connector の絞り込みの条件を、画面の一覧と同じ取得（getProjects）に渡したときの案件の ID */
  async function connectorProjectIds(user: TestUser): Promise<string[]> {
    const scopeWhere = await getSharedConnectorGuard().projectScopeWhere(contextOf(user.id));
    const result = await projectService.getProjects(
      { search: MARK },
      { page: 1, limit: 100 },
      { sort: 'updatedAt', order: 'desc' },
      scopeWhere
    );
    return result.data.map((p) => p.id).sort();
  }

  function idsOf(...names: string[]): string[] {
    return names
      .map((name) => {
        const id = projects.get(name);
        if (id === undefined) {
          throw new Error(`前提の欠落: 案件 ${name} が無い`);
        }
        return id;
      })
      .sort();
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    await initRedis();
    // 権限キャッシュの無効化を確かめるため、Redis が無ければ失敗させる（skip しない）
    expect(redis.getClient()).not.toBeNull();
    projectService = new ProjectService({
      prisma,
      auditLogService: new AuditLogService({ prisma }),
    });

    await cleanup();
    await seedRoles(prisma);
    await seedPermissions(prisma);
    await seedRolePermissions(prisma);

    // project:read と site_survey:read を持ち、project:read_all を持たないロール
    const role = await prisma.role.create({
      data: { name: MEMBER_ROLE, description: 'claude-connector タスク 2.1 の検証用' },
    });
    memberRoleId = role.id;
    const permissions = await prisma.permission.findMany({
      where: {
        OR: [
          { resource: 'project', action: 'read' },
          { resource: 'site_survey', action: 'read' },
        ],
      },
    });
    expect(permissions).toHaveLength(2);
    await prisma.rolePermission.createMany({
      data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })),
    });

    sales = await createUser('sales', MEMBER_ROLE);
    construction = await createUser('construction', MEMBER_ROLE);
    creator = await createUser('creator', MEMBER_ROLE);
    outsider = await createUser('outsider', MEMBER_ROLE);
    revoked = await createUser('revoked', MEMBER_ROLE);
    admin = await createUser('admin', 'admin');

    await createProject('all-three', {
      salesPersonId: sales.id,
      constructionPersonId: construction.id,
      createdById: creator.id,
    });
    await createProject('sales-only', { salesPersonId: sales.id, createdById: admin.id });
    await createProject('construction-only', {
      salesPersonId: admin.id,
      constructionPersonId: construction.id,
      createdById: admin.id,
    });
    await createProject('creator-only', { salesPersonId: admin.id, createdById: creator.id });
    await createProject('admin-only', { salesPersonId: admin.id, createdById: admin.id });
    await createProject(
      'deleted',
      { salesPersonId: sales.id, constructionPersonId: construction.id, createdById: creator.id },
      new Date()
    );
  });

  afterAll(async () => {
    await cleanup();
  });

  describe('一覧の閲覧範囲の絞り込みの条件（2.1, 2.4）', () => {
    it('関係者・担当外・全案件の閲覧の利用者のそれぞれで、画面の一覧と同じ案件を選ぶ', async () => {
      const expected: Array<[TestUser, string[]]> = [
        [sales, idsOf('all-three', 'sales-only')],
        [construction, idsOf('all-three', 'construction-only')],
        [creator, idsOf('all-three', 'creator-only')],
        [outsider, []],
        [
          admin,
          idsOf('all-three', 'sales-only', 'construction-only', 'creator-only', 'admin-only'),
        ],
      ];
      for (const [user, ids] of expected) {
        const screen = await screenProjectIds(user);
        const connector = await connectorProjectIds(user);
        expect(connector).toEqual(screen);
        expect(connector).toEqual(ids);
      }
    });

    it('全案件の閲覧の利用者には絞り込みの条件を置かない', async () => {
      expect(await getSharedConnectorGuard().projectScopeWhere(contextOf(admin.id))).toBeNull();
      expect(
        await getSharedConnectorGuard().projectScopeWhere(contextOf(outsider.id))
      ).not.toBeNull();
    });
  });

  describe('権限の変更の後の判定（2.3, 2.6, 3.4）', () => {
    it('ロールから権限を外し、キャッシュを無効化した直後の次の判定で FORBIDDEN になり、外部アプリつきで記録する', async () => {
      const guard = getSharedConnectorGuard();
      const ctx = contextOf(revoked.id);
      expect(await guard.requirePermission(ctx, 'site_survey:read')).toEqual({
        allowed: true,
        projectId: null,
      });
      // 権限が Redis のキャッシュに載っている（古いキャッシュが残れば許してしまう状態）
      const client = redis.getClient();
      expect(client).not.toBeNull();
      expect(await client!.get(`rbac:permissions:${revoked.id}`)).not.toBeNull();

      // 画面の経路（RolePermissionService）と同じく、権限を外した後にロールの利用者のキャッシュを無効化する
      const permission = await prisma.permission.findFirstOrThrow({
        where: { resource: 'site_survey', action: 'read' },
      });
      await prisma.rolePermission.deleteMany({
        where: { roleId: memberRoleId, permissionId: permission.id },
      });
      await getSharedRBACService().invalidateUserPermissionsCacheForRole(memberRoleId);

      const after = await getSharedConnectorGuard().requirePermission(ctx, 'site_survey:read');
      expect(after.allowed).toBe(false);
      expect(after.allowed ? null : after.error.code).toBe('FORBIDDEN');

      const logs = await prisma.auditLog.findMany({
        where: { action: 'PERMISSION_CHECK_FAILED', actorId: revoked.id },
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]!.targetId).toBe('site_survey:read');
      expect(logs[0]!.metadata).toMatchObject({
        required: 'site_survey:read',
        ip: '203.0.113.21',
        userAgent: 'Claude-User/1.0',
        externalClientId: CLIENT_ID,
      });
    });
  });

  describe('範囲外の記録（2.4, 3.4）', () => {
    it('範囲外の案件は NOT_FOUND にし、外部アプリつきの範囲外の記録を残す。範囲内と不在は記録しない', async () => {
      const guard = getSharedConnectorGuard();
      const [outOfScope] = idsOf('admin-only');
      const [deleted] = idsOf('deleted');
      const outside = await guard.authorize(contextOf(outsider.id), 'project:read', {
        kind: 'project',
        projectId: outOfScope!,
      });
      const missing = await guard.authorize(contextOf(sales.id), 'project:read', {
        kind: 'project',
        projectId: deleted!,
      });
      expect(outside).toEqual(missing);
      expect(outside.allowed ? null : outside.error.code).toBe('NOT_FOUND');
      const [inScope] = idsOf('sales-only');
      expect(
        await guard.authorize(contextOf(sales.id), 'project:read', {
          kind: 'project',
          projectId: inScope!,
        })
      ).toEqual({ allowed: true, projectId: inScope });

      const logs = await prisma.auditLog.findMany({
        where: {
          action: 'PROJECT_SCOPE_DENIED',
          actorId: { in: [outsider.id, sales.id] },
        },
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]!.actorId).toBe(outsider.id);
      expect(logs[0]!.targetId).toBe(outOfScope);
      expect(logs[0]!.metadata).toMatchObject({
        requestId: `${MARK}-req`,
        method: 'POST',
        path: '/mcp',
        ipAddress: '203.0.113.21',
        userAgent: 'Claude-User/1.0',
        externalClientId: CLIENT_ID,
      });
    });
  });
});
