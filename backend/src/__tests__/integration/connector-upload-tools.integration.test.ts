/**
 * @fileoverview アップロード先の発行の操作の統合検証（claude-connector タスク 5.2）
 *
 * テスト用の実データベースで、操作の実行（`execute`）と共通の手順（`run`）を呼び出しの文脈で直に呼んで確かめる。
 * /mcp の操作の表への登録と /mcp を通した確かめは結合のタスク（7）が持つ。
 * - 案件の閲覧範囲の中で、見積依頼の編集の権限を持つ利用者に、1 回だけ使えるアップロード先の URL と識別子を発行する（9.1）
 * - 発行の結果に、期限・大きさの上限・送り方（PUT・Bearer のトークン・種類）を示す。トークンは応答で 1 回だけ返す
 * - 範囲外の案件・不在の案件・見積依頼の編集の権限が無い利用者には発行しない（9.8）
 * - トークンと URL は、出力の記録・ログ・誤りの文に残さない（3.6）
 *
 * Requirements (claude-connector): 9.1, 9.8
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createHash } from 'crypto';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { validateEnv } from '../../config/env.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

// 環境変数を初期化（サービスのインポート前に実行）
validateEnv();

import getPrismaClient from '../../db.js';
import { initRedis } from '../../redis.js';
import { getSharedRBACService } from '../../services/rbac.service.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { ExportAuditService } from '../../services/export-audit.service.js';
import { getSharedProjectScopeService } from '../../services/project-scope.service.js';
import { LocalStorageProvider } from '../../storage/local-storage.provider.js';
import { getSharedConnectorGuard } from '../../connector/connector-guard.js';
import { createResultBudget } from '../../connector/result-budget.js';
import type {
  ConnectorCallContext,
  RegisteredTool,
  RunToolDeps,
  ToolOutcome,
} from '../../connector/connector.types.js';
import { UploadSlotService } from '../../connector/upload/upload-slot.service.js';
import {
  createUploadToolDefinitions,
  createUploadTools,
  type CreateUploadSlotResult,
} from '../../connector/tools/upload-tools.js';
import { seedPermissions, seedRolePermissions, seedRoles } from '../../utils/seed-helpers.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import { createTestUser } from './test-user-factory.js';

const MARK = 'test-cc52-upload-tools';
const WRITER_ROLE = `${MARK}-writer`;
const READER_ROLE = `${MARK}-reader`;
const CLIENT_ID = `${MARK}-client`;
const PUBLIC_ORIGIN = 'https://architrack.example.test';
const PURPOSE = 'received_quotation_original';
const PDF = 'application/pdf';
const NOW = new Date('2026-11-28T03:00:00.000Z');
const MISSING_ID = '00000000-0000-4000-8000-000000000000';
const TEN_MB = 10 * 1024 * 1024;

function contextOf(userId: string): ConnectorCallContext {
  return {
    principal: {
      userId,
      clientId: CLIENT_ID,
      connectionId: `${MARK}-conn`,
      scopes: ['read', 'write'],
    },
    request: {
      requestId: `${MARK}-req`,
      method: 'POST',
      path: '/mcp',
      ipAddress: '203.0.113.52',
      userAgent: 'Claude-User/1.0',
    },
    now: NOW,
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

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe('アップロード先の発行の操作（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let storageRoot: string;
  let slotService: UploadSlotService;
  let tools: ReturnType<typeof createUploadToolDefinitions>;
  let writerId: string;
  let readerId: string;
  let adminId: string;
  let ownProjectId: string;
  let outsideProjectId: string;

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
    await prisma.connectorUploadSlot.deleteMany({ where: { clientId: CLIENT_ID } });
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
    await prisma.rolePermission.deleteMany({
      where: { role: { name: { in: [WRITER_ROLE, READER_ROLE] } } },
    });
    await prisma.role.deleteMany({ where: { name: { in: [WRITER_ROLE, READER_ROLE] } } });
  }

  async function createRole(name: string, actions: readonly string[]): Promise<void> {
    const role = await prisma.role.create({
      data: { name, description: 'claude-connector タスク 5.2 の検証用' },
    });
    for (const action of actions) {
      const permission = await prisma.permission.findFirstOrThrow({
        where: { resource: 'estimate_request', action },
      });
      await prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: permission.id },
      });
    }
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

  function validInput(projectId: string) {
    return { projectId, purpose: PURPOSE, fileName: '見積書.pdf', contentType: PDF } as const;
  }

  async function slotCount(): Promise<number> {
    return prisma.connectorUploadSlot.count({ where: { clientId: CLIENT_ID } });
  }

  async function issuedAuditCount(): Promise<number> {
    return prisma.auditLog.count({
      where: {
        action: 'CONNECTOR_UPLOAD_ISSUED',
        metadata: { path: ['externalClientId'], equals: CLIENT_ID },
      },
    });
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    await initRedis();
    await cleanup();
    await seedRoles(prisma);
    await seedPermissions(prisma);
    await seedRolePermissions(prisma);

    // 見積依頼の編集の権限を持ち、全案件の閲覧を持たないロールと、閲覧だけのロール
    await createRole(WRITER_ROLE, ['read', 'update']);
    await createRole(READER_ROLE, ['read']);

    writerId = await createUser('writer', WRITER_ROLE);
    readerId = await createUser('reader', READER_ROLE);
    adminId = await createUser('admin', 'admin');

    ownProjectId = await createProject('own', writerId);
    outsideProjectId = await createProject('outside', adminId);
    // 閲覧だけの利用者も、自分の案件は閲覧範囲の中にある
    await prisma.project.update({
      where: { id: ownProjectId },
      data: { constructionPersonId: readerId },
    });

    storageRoot = await mkdtemp(join(tmpdir(), 'cc52-upload-tools-'));
    const storage = new LocalStorageProvider({ basePath: storageRoot });
    await storage.initialize();
    slotService = new UploadSlotService({
      prisma,
      storage,
      auditLogService: new AuditLogService({ prisma }),
      publicOrigin: PUBLIC_ORIGIN,
    });
    tools = createUploadToolDefinitions({
      guard: getSharedConnectorGuard(),
      uploadSlotService: slotService,
    });
  });

  afterEach(async () => {
    await prisma.connectorUploadSlot.deleteMany({ where: { clientId: CLIENT_ID } });
  });

  afterAll(async () => {
    await cleanup();
    await rm(storageRoot, { recursive: true, force: true });
  });

  describe('発行（9.1）', () => {
    /**
     * @requirement claude-connector/REQ-9.1
     */
    it('閲覧範囲の中の案件で、URL・識別子・トークンと、期限・上限・送り方を返す', async () => {
      const outcome = expectOk(
        await tools.createUploadSlot.execute(validInput(ownProjectId), contextOf(writerId))
      );
      const data = outcome.data;

      expect(data.slotId).toMatch(/^[0-9a-f-]{36}$/);
      expect(data.uploadUrl).toBe(`${PUBLIC_ORIGIN}/connector-uploads/${data.slotId}`);
      expect(data.uploadToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(data.uploadUrl).not.toContain(data.uploadToken);
      // 期限（発行から 5 分）
      expect(data.expiresAt).toBe('2026-11-28T03:05:00.000Z');
      expect(data.expiresInSeconds).toBe(300);
      // 上限（10MB）
      expect(data.maxBytes).toBe(TEN_MB);
      // 送り方
      expect(data.method).toBe('PUT');
      expect(data.headers).toEqual({
        Authorization: 'Bearer <uploadToken>',
        'Content-Type': PDF,
        'Content-Length': '<ファイルのバイト数>',
      });
      expect(data.howToUpload).toContain('PUT');
      expect(data.howToUpload).toContain('1 回だけ');
      expect(data.howToUpload).not.toContain(data.uploadToken);

      // 書き込みの操作は出力の記録を持たない（発行の監査はサービスが残す）
      expect(outcome.export).toBeNull();

      const row = await prisma.connectorUploadSlot.findUnique({ where: { id: data.slotId } });
      expect(row).toMatchObject({
        tokenHash: sha256Hex(data.uploadToken),
        userId: writerId,
        clientId: CLIENT_ID,
        projectId: ownProjectId,
        purpose: PURPOSE,
        fileName: '見積書.pdf',
        contentType: PDF,
        status: 'ISSUED',
      });
    });

    it('発行の監査が残り、そこにトークンと URL が無い', async () => {
      const outcome = expectOk(
        await tools.createUploadSlot.execute(validInput(ownProjectId), contextOf(writerId))
      );
      const logs = await prisma.auditLog.findMany({
        where: { action: 'CONNECTOR_UPLOAD_ISSUED', actorId: writerId, targetId: ownProjectId },
      });
      const log = logs.find(
        (l) => (l.metadata as Record<string, unknown> | null)?.slotId === outcome.data.slotId
      );
      expect(log).toBeDefined();
      const serialized = JSON.stringify(log);
      expect(serialized).not.toContain(outcome.data.uploadToken);
      expect(serialized).not.toContain(outcome.data.uploadUrl);
    });
  });

  describe('発行しない場合（9.8）', () => {
    /**
     * @requirement claude-connector/REQ-9.8
     */
    it('閲覧範囲の外の案件には発行せず、不在の案件と同じ NOT_FOUND にし、範囲外を記録する', async () => {
      const ctx = contextOf(writerId);
      const before = new Date();
      const slotsBefore = await slotCount();
      const issuedBefore = await issuedAuditCount();

      const outside = await tools.createUploadSlot.execute(validInput(outsideProjectId), ctx);
      const missing = await tools.createUploadSlot.execute(validInput(MISSING_ID), ctx);

      expect(errorCodeOf(missing)).toBe('NOT_FOUND');
      expect(outside).toEqual(missing);
      expect(await slotCount()).toBe(slotsBefore);
      expect(await issuedAuditCount()).toBe(issuedBefore);

      const denied = await prisma.auditLog.findMany({
        where: { action: 'PROJECT_SCOPE_DENIED', actorId: writerId, createdAt: { gte: before } },
      });
      expect(denied).toHaveLength(1);
      expect(denied[0]?.targetId).toBe(outsideProjectId);
      expect(denied[0]?.metadata).toMatchObject({ externalClientId: CLIENT_ID });
    });

    /**
     * @requirement claude-connector/REQ-9.8
     */
    it('見積依頼の編集の権限が無い利用者には、閲覧範囲の中の案件でも発行せず FORBIDDEN にする', async () => {
      const slotsBefore = await slotCount();
      const issuedBefore = await issuedAuditCount();

      const outcome = await tools.createUploadSlot.execute(
        validInput(ownProjectId),
        contextOf(readerId)
      );

      expect(errorCodeOf(outcome)).toBe('FORBIDDEN');
      expect(await slotCount()).toBe(slotsBefore);
      expect(await issuedAuditCount()).toBe(issuedBefore);
    });
  });

  describe('共通の手順を通した結果（3.6）', () => {
    function runDeps(logger = { error: vi.fn() }): RunToolDeps {
      return {
        exportAudit: new ExportAuditService({
          auditLogService: new AuditLogService({ prisma }),
          scopeService: getSharedProjectScopeService(),
        }),
        budget: createResultBudget({ tool: 'run', target: {}, paging: 'list' }),
        logger,
      };
    }

    function textOf(result: Awaited<ReturnType<RegisteredTool['run']>>): string {
      const block = result.content[0];
      return block?.type === 'text' ? block.text : '';
    }

    function uploadTool(): RegisteredTool {
      const registered = createUploadTools({
        guard: getSharedConnectorGuard(),
        uploadSlotService: slotService,
      });
      expect(registered.map((t) => t.name)).toEqual(['create_upload_slot']);
      const tool = registered[0];
      if (tool === undefined) {
        throw new Error('操作が無い');
      }
      return tool;
    }

    it('書き込みの操作として定義され、説明の末尾に範囲を示す', () => {
      const tool = uploadTool();
      expect(tool.scope).toBe('write');
      expect(tool.meta.annotations).toEqual({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      });
      expect(tool.meta.description.endsWith('（範囲：書き込み）')).toBe(true);
    });

    /**
     * @requirement claude-connector/REQ-9.1
     */
    it('トークンを応答で 1 回だけ返し、出力の記録とログに残さない', async () => {
      const logger = { error: vi.fn() };
      const before = new Date();
      const result = await uploadTool().run(
        validInput(ownProjectId),
        contextOf(writerId),
        runDeps(logger)
      );
      expect(result.isError).toBeUndefined();
      expect(result.content).toHaveLength(1);
      const text = textOf(result);
      const data = JSON.parse(text) as CreateUploadSlotResult;

      expect(countOccurrences(text, data.uploadToken)).toBe(1);
      expect(logger.error).not.toHaveBeenCalled();
      const exported = await prisma.auditLog.count({
        where: { action: 'DATA_EXPORTED', actorId: writerId, createdAt: { gte: before } },
      });
      expect(exported).toBe(0);
    });

    it('知らない欄は欄の名前を示す日本語の誤りにし、発行しない', async () => {
      const result = await uploadTool().run(
        { ...validInput(ownProjectId), token: 'x' },
        contextOf(writerId),
        runDeps()
      );
      expect(result.isError).toBe(true);
      const text = textOf(result);
      expect(text).toContain('VALIDATION_FAILED');
      expect(text).toContain('知らない欄があります（token）');
      expect(await slotCount()).toBe(0);
    });

    it.each([
      ['ファイル名が空', { fileName: '' }, 'fileName'],
      ['ファイル名が 256 字', { fileName: 'あ'.repeat(256) }, 'fileName'],
      ['受け付けない種類（image/gif）', { contentType: 'image/gif' }, 'contentType'],
      ['受け付けない種類（text/plain）', { contentType: 'text/plain' }, 'contentType'],
      ['用途の誤り', { purpose: 'other' }, 'purpose'],
      ['案件の ID の形の誤り', { projectId: 'not-a-uuid' }, 'projectId'],
    ])('%s は入力の検査で拒み、発行しない', async (_label, override, path) => {
      const result = await uploadTool().run(
        { ...validInput(ownProjectId), ...override },
        contextOf(writerId),
        runDeps()
      );
      expect(result.isError).toBe(true);
      const text = textOf(result);
      expect(text).toContain('VALIDATION_FAILED');
      expect(text).toContain(`"path":"${path}"`);
      // zod の英語の既定の文を出さない
      expect(text).not.toMatch(/Invalid|Too (big|small)|Expected/);
      expect(await slotCount()).toBe(0);
    });

    it('ファイル名が 255 字ちょうどなら発行する（上限は発行のサービスと同じ）', async () => {
      const result = await uploadTool().run(
        { ...validInput(ownProjectId), fileName: 'あ'.repeat(251) + '.pdf' },
        contextOf(writerId),
        runDeps()
      );
      expect(result.isError).toBeUndefined();
      expect(await slotCount()).toBe(1);
    });

    it('範囲外の誤りの文に、URL もトークンも無い', async () => {
      const result = await uploadTool().run(
        validInput(outsideProjectId),
        contextOf(writerId),
        runDeps()
      );
      expect(result.isError).toBe(true);
      const text = textOf(result);
      expect(text).toContain('NOT_FOUND');
      expect(text).not.toContain('/connector-uploads/');
    });
  });
});
