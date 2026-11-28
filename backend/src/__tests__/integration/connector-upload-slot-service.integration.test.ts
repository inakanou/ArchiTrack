/**
 * @fileoverview 1 回限りのアップロード先の発行・使用・戻し・使用済みのサービスの統合検証（claude-connector タスク 5.1）
 *
 * テスト用の実データベースとローカルのストレージで、UploadSlotService を直に呼んで確かめる。
 * 受け取り（beginReceive・completeReceive）は受け口の統合の試験（タスク 5.3）が確かめるので、ここでは上げ済みの状態を Prisma とストレージで直に作る。
 * - 受け付ける種類だけに、5 分の期限・10MB の上限のアップロード先を発行する。トークンは表に残さず SHA-256 だけを残し、
 *   URL は公開の origin から作る（9.2, 9.3, 9.6）
 * - 発行を監査に残す。監査にトークンと URL は無い（3.3）
 * - 使用は持ち主・案件・用途・上げ済みの条件で 1 回に限る。別の利用者の識別子は存在しないものと同じエラーになる（9.10, 10.3）
 * - 同時の 2 つの使用は 1 つだけが勝つ
 * - 失敗で上げ済みに戻り、成功で使用済みになって仮置きが消える。行が先に消されていても正常として扱う（10.3）
 *
 * Requirements (claude-connector): 3.3, 9.2, 9.3, 9.6, 9.10, 10.3
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { createHash, randomUUID } from 'crypto';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { validateEnv } from '../../config/env.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

// 環境変数を初期化（サービスのインポート前に実行）
validateEnv();

import getPrismaClient from '../../db.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { LocalStorageProvider } from '../../storage/local-storage.provider.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import type { ConnectorCallContext, ConnectorError } from '../../connector/connector.types.js';
import type { Result } from '../../types/result.js';
import {
  UPLOAD_SLOT_MAX_BYTES,
  UPLOAD_SLOT_TTL_MS,
  UploadSlotService,
  stagingKeyOf,
  type IssuedUploadSlot,
} from '../../connector/upload/upload-slot.service.js';

const MARK = 'test-cc51-upload-slot';
const CLIENT_ID = `${MARK}-client`;
const OWNER_ID = `${MARK}-owner`;
const OTHER_USER_ID = `${MARK}-other`;
const PROJECT_ID = `${MARK}-project`;
const OTHER_PROJECT_ID = `${MARK}-project-2`;
const PUBLIC_ORIGIN = 'https://architrack.example.test';
const PURPOSE = 'received_quotation_original';
const NOW = new Date('2026-11-28T03:00:00.000Z');
const PDF = 'application/pdf';
const MISSING_ID = '00000000-0000-4000-8000-000000000000';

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
      ipAddress: '203.0.113.51',
      userAgent: 'Claude-User/1.0',
    },
    now: NOW,
  };
}

function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function expectOk<T>(result: Result<T, ConnectorError>): T {
  if (!result.ok) {
    throw new Error(`失敗した: ${result.error.code}`);
  }
  return result.value;
}

function expectErr<T>(result: Result<T, ConnectorError>): ConnectorError {
  if (result.ok) {
    throw new Error('成功してしまった');
  }
  return result.error;
}

describe('UploadSlotService（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let storageRoot: string;
  let storage: LocalStorageProvider;
  let service: UploadSlotService;

  async function issueSlot(
    overrides: { userId?: string; projectId?: string; contentType?: string } = {}
  ): Promise<IssuedUploadSlot> {
    return expectOk(
      await service.issue(contextOf(overrides.userId ?? OWNER_ID), {
        projectId: overrides.projectId ?? PROJECT_ID,
        purpose: PURPOSE,
        fileName: '見積書.pdf',
        contentType: overrides.contentType ?? PDF,
      })
    );
  }

  /** 受け取り（タスク 5.3）の代わりに、仮置きのファイルと上げ済みの状態を直に作る */
  async function markUploaded(slotId: string, body: Buffer): Promise<void> {
    const key = stagingKeyOf(slotId);
    await storage.upload(key, body, { contentType: PDF });
    await prisma.connectorUploadSlot.update({
      where: { id: slotId },
      data: {
        status: 'UPLOADED',
        storageKey: key,
        sizeBytes: body.length,
        sha256: sha256Hex(body),
        uploadedAt: NOW,
      },
    });
  }

  async function uploadedSlot(body = Buffer.from(`%PDF-1.4 ${randomUUID()}`)) {
    const issued = await issueSlot();
    await markUploaded(issued.slotId, body);
    return { issued, body };
  }

  function claimAs(userId: string, slotId: string, projectId = PROJECT_ID) {
    return service.claim(contextOf(userId), { slotId, projectId, purpose: PURPOSE });
  }

  async function statusOf(slotId: string) {
    return prisma.connectorUploadSlot.findUnique({ where: { id: slotId } });
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    storageRoot = await mkdtemp(join(tmpdir(), 'cc51-upload-slot-'));
    storage = new LocalStorageProvider({ basePath: storageRoot });
    await storage.initialize();
    service = new UploadSlotService({
      prisma,
      storage,
      auditLogService: new AuditLogService({ prisma }),
      publicOrigin: PUBLIC_ORIGIN,
    });
  });

  afterEach(async () => {
    await prisma.connectorUploadSlot.deleteMany({ where: { clientId: CLIENT_ID } });
    await deleteAuditLogsWithArchivePermission(prisma, {
      actorId: { in: [OWNER_ID, OTHER_USER_ID] },
    });
  });

  afterAll(async () => {
    await rm(storageRoot, { recursive: true, force: true });
  });

  describe('発行（9.2, 9.3, 9.6）', () => {
    /**
     * @requirement claude-connector/REQ-9.2
     * @requirement claude-connector/REQ-9.3
     */
    it('5 分の期限・10MB の上限で、公開の origin の URL とトークンを返し、表には SHA-256 だけを残す', async () => {
      const issued = await issueSlot();

      expect(issued.slotId).toMatch(/^[0-9a-f-]{36}$/);
      expect(issued.uploadUrl).toBe(`${PUBLIC_ORIGIN}/connector-uploads/${issued.slotId}`);
      expect(issued.uploadUrl.startsWith('https://')).toBe(true);
      expect(issued.uploadUrl).not.toContain(issued.token);
      expect(issued.expiresAt.toISOString()).toBe(
        new Date(NOW.getTime() + 5 * 60 * 1000).toISOString()
      );
      expect(UPLOAD_SLOT_TTL_MS).toBe(5 * 60 * 1000);
      expect(issued.maxBytes).toBe(10 * 1024 * 1024);
      expect(UPLOAD_SLOT_MAX_BYTES).toBe(10 * 1024 * 1024);
      // 32 バイトの乱数の base64url
      expect(issued.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

      const row = await statusOf(issued.slotId);
      expect(row).toMatchObject({
        tokenHash: sha256Hex(issued.token),
        userId: OWNER_ID,
        clientId: CLIENT_ID,
        projectId: PROJECT_ID,
        purpose: PURPOSE,
        fileName: '見積書.pdf',
        contentType: PDF,
        status: 'ISSUED',
        sizeBytes: null,
        sha256: null,
        storageKey: null,
      });
      expect(row?.issuedAt.toISOString()).toBe(NOW.toISOString());
      expect(row?.expiresAt.toISOString()).toBe(issued.expiresAt.toISOString());
      expect(JSON.stringify(row)).not.toContain(issued.token);
    });

    it('発行のたびに別のトークンを作る', async () => {
      const first = await issueSlot();
      const second = await issueSlot();
      expect(first.token).not.toBe(second.token);
      expect(first.slotId).not.toBe(second.slotId);
    });

    /**
     * @requirement claude-connector/REQ-9.6
     */
    it.each(['text/plain', 'application/zip', 'image/gif', ''])(
      '受け付けない種類（%s）では発行せず VALIDATION_FAILED を返し、行も監査も残さない',
      async (contentType) => {
        const error = expectErr(
          await service.issue(contextOf(OWNER_ID), {
            projectId: PROJECT_ID,
            purpose: PURPOSE,
            fileName: 'quote.bin',
            contentType,
          })
        );
        expect(error.code).toBe('VALIDATION_FAILED');
        expect(error.fields?.map((field) => field.path)).toEqual(['contentType']);
        expect(await prisma.connectorUploadSlot.count({ where: { clientId: CLIENT_ID } })).toBe(0);
        expect(
          await prisma.auditLog.count({
            where: { action: 'CONNECTOR_UPLOAD_ISSUED', actorId: OWNER_ID },
          })
        ).toBe(0);
      }
    );

    it.each([
      'application/pdf',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'image/jpeg',
      'image/png',
      'image/jpg',
    ])('受領見積書の画面で添付できる種類（%s）は発行する', async (contentType) => {
      const issued = await issueSlot({ contentType });
      expect((await statusOf(issued.slotId))?.contentType).toBe(contentType);
    });

    it.each(['', 'a'.repeat(256)])(
      'ファイル名が空か 255 字を超えれば発行しない',
      async (fileName) => {
        const error = expectErr(
          await service.issue(contextOf(OWNER_ID), {
            projectId: PROJECT_ID,
            purpose: PURPOSE,
            fileName,
            contentType: PDF,
          })
        );
        expect(error.code).toBe('VALIDATION_FAILED');
        expect(error.fields?.map((field) => field.path)).toEqual(['fileName']);
        expect(await prisma.connectorUploadSlot.count({ where: { clientId: CLIENT_ID } })).toBe(0);
      }
    );
  });

  describe('発行の監査（3.3）', () => {
    /**
     * @requirement claude-connector/REQ-3.3
     */
    it('利用者・外部アプリ・案件・用途・期限・識別子を残し、トークンと URL を残さない', async () => {
      const issued = await issueSlot();

      const logs = await prisma.auditLog.findMany({
        where: { action: 'CONNECTOR_UPLOAD_ISSUED', actorId: OWNER_ID },
      });
      expect(logs).toHaveLength(1);
      const [log] = logs;
      expect(log).toMatchObject({
        actorId: OWNER_ID,
        targetType: 'Project',
        targetId: PROJECT_ID,
      });
      expect(log?.metadata).toMatchObject({
        externalClientId: CLIENT_ID,
        projectId: PROJECT_ID,
        purpose: PURPOSE,
        expiresAt: issued.expiresAt.toISOString(),
        slotId: issued.slotId,
      });

      const serialized = JSON.stringify(log);
      expect(serialized).not.toContain(issued.token);
      expect(serialized).not.toContain(sha256Hex(issued.token));
      expect(serialized).not.toContain(issued.uploadUrl);
      expect(serialized).not.toContain('/connector-uploads/');
    });
  });

  describe('使用（9.10, 10.3）', () => {
    /**
     * @requirement claude-connector/REQ-10.3
     */
    it('持ち主・案件・用途が合う上げ済みのものは、ファイルを返して使用中にする', async () => {
      const { issued, body } = await uploadedSlot();

      const file = expectOk(await claimAs(OWNER_ID, issued.slotId));
      expect(file.buffer.equals(body)).toBe(true);
      expect(file).toMatchObject({
        originalName: '見積書.pdf',
        mimeType: PDF,
        size: body.length,
      });

      const row = await statusOf(issued.slotId);
      expect(row?.status).toBe('CLAIMED');
      expect(row?.claimedAt?.toISOString()).toBe(NOW.toISOString());
    });

    /**
     * @requirement claude-connector/REQ-9.10
     */
    it('別の利用者の識別子は、存在しないアップロード先と同じエラーで拒む', async () => {
      const { issued } = await uploadedSlot();

      const otherUser = expectErr(await claimAs(OTHER_USER_ID, issued.slotId));
      const missing = expectErr(await claimAs(OTHER_USER_ID, MISSING_ID));

      expect(otherUser.code).toBe('UPLOAD_SLOT_UNAVAILABLE');
      expect(otherUser).toEqual(missing);
      expect((await statusOf(issued.slotId))?.status).toBe('UPLOADED');
    });

    /**
     * @requirement claude-connector/REQ-10.3
     */
    it('別の案件の指定では拒む', async () => {
      const { issued } = await uploadedSlot();

      const error = expectErr(await claimAs(OWNER_ID, issued.slotId, OTHER_PROJECT_ID));

      expect(error.code).toBe('UPLOAD_SLOT_UNAVAILABLE');
      expect((await statusOf(issued.slotId))?.status).toBe('UPLOADED');
    });

    /**
     * @requirement claude-connector/REQ-10.3
     */
    it('別の用途で発行されたものは拒む', async () => {
      const { issued } = await uploadedSlot();
      await prisma.connectorUploadSlot.update({
        where: { id: issued.slotId },
        data: { purpose: 'construction_photo_original' },
      });

      const error = expectErr(await claimAs(OWNER_ID, issued.slotId));

      expect(error.code).toBe('UPLOAD_SLOT_UNAVAILABLE');
      expect((await statusOf(issued.slotId))?.status).toBe('UPLOADED');
    });

    /**
     * @requirement claude-connector/REQ-10.3
     */
    it.each(['ISSUED', 'RECEIVING', 'FAILED'] as const)(
      'まだ上げていないもの（%s）は拒む',
      async (status) => {
        const issued = await issueSlot();
        await prisma.connectorUploadSlot.update({
          where: { id: issued.slotId },
          data: { status },
        });

        const error = expectErr(await claimAs(OWNER_ID, issued.slotId));

        expect(error.code).toBe('UPLOAD_SLOT_UNAVAILABLE');
        expect((await statusOf(issued.slotId))?.status).toBe(status);
      }
    );

    /**
     * @requirement claude-connector/REQ-10.3
     */
    it('使用済みのものは拒む', async () => {
      const { issued } = await uploadedSlot();
      expectOk(await claimAs(OWNER_ID, issued.slotId));
      await service.consume(issued.slotId);

      const error = expectErr(await claimAs(OWNER_ID, issued.slotId));

      expect(error.code).toBe('UPLOAD_SLOT_UNAVAILABLE');
      expect((await statusOf(issued.slotId))?.status).toBe('CONSUMED');
    });

    it('使用中のもの（別の登録の途中）は拒む', async () => {
      const { issued } = await uploadedSlot();
      expectOk(await claimAs(OWNER_ID, issued.slotId));

      const error = expectErr(await claimAs(OWNER_ID, issued.slotId));

      expect(error.code).toBe('UPLOAD_SLOT_UNAVAILABLE');
    });

    /**
     * @requirement claude-connector/REQ-10.3
     */
    it('同時に 2 つの使用が来たら、1 つだけが勝つ', async () => {
      const { issued } = await uploadedSlot();

      const results = await Promise.all([
        claimAs(OWNER_ID, issued.slotId),
        claimAs(OWNER_ID, issued.slotId),
      ]);

      expect(results.filter((result) => result.ok)).toHaveLength(1);
      const losers = results.filter((result) => !result.ok);
      expect(losers).toHaveLength(1);
      expect(losers[0]?.ok === false ? losers[0].error.code : null).toBe('UPLOAD_SLOT_UNAVAILABLE');
      expect((await statusOf(issued.slotId))?.status).toBe('CLAIMED');
    });

    it('仮置きのファイルが無ければ、使えないものとして拒む', async () => {
      const { issued } = await uploadedSlot();
      await storage.delete(stagingKeyOf(issued.slotId));

      const error = expectErr(await claimAs(OWNER_ID, issued.slotId));

      expect(error.code).toBe('UPLOAD_SLOT_UNAVAILABLE');
    });

    it('エラーの文にトークンも URL も含めない', async () => {
      const { issued } = await uploadedSlot();
      const error = expectErr(await claimAs(OTHER_USER_ID, issued.slotId));
      const serialized = JSON.stringify(error);
      expect(serialized).not.toContain(issued.token);
      expect(serialized).not.toContain(issued.uploadUrl);
    });
  });

  describe('戻しと使用済み（10.3）', () => {
    /**
     * @requirement claude-connector/REQ-10.3
     */
    it('登録が失敗したら上げ済みに戻し、同じ識別子でやり直せる', async () => {
      const { issued, body } = await uploadedSlot();
      expectOk(await claimAs(OWNER_ID, issued.slotId));

      await service.release(issued.slotId);

      const row = await statusOf(issued.slotId);
      expect(row?.status).toBe('UPLOADED');
      expect(row?.claimedAt).toBeNull();
      expect(await storage.exists(stagingKeyOf(issued.slotId))).toBe(true);

      const retried = expectOk(await claimAs(OWNER_ID, issued.slotId));
      expect(retried.buffer.equals(body)).toBe(true);
    });

    it('使用中でないものを戻しても、状態を変えない', async () => {
      const { issued } = await uploadedSlot();
      await service.release(issued.slotId);
      expect((await statusOf(issued.slotId))?.status).toBe('UPLOADED');

      await service.release(MISSING_ID);
    });

    /**
     * @requirement claude-connector/REQ-10.3
     */
    it('登録が成功したら使用済みにし、仮置きのファイルを消す', async () => {
      const { issued } = await uploadedSlot();
      expectOk(await claimAs(OWNER_ID, issued.slotId));

      await service.consume(issued.slotId);

      const row = await statusOf(issued.slotId);
      expect(row?.status).toBe('CONSUMED');
      expect(row?.consumedAt).not.toBeNull();
      expect(await storage.exists(stagingKeyOf(issued.slotId))).toBe(false);
    });

    /**
     * @requirement claude-connector/REQ-10.3
     */
    it('行が先に消されていても正常として扱い、仮置きのファイルを消す', async () => {
      const { issued } = await uploadedSlot();
      expectOk(await claimAs(OWNER_ID, issued.slotId));
      await prisma.connectorUploadSlot.delete({ where: { id: issued.slotId } });

      await expect(service.consume(issued.slotId)).resolves.toBeUndefined();

      expect(await statusOf(issued.slotId)).toBeNull();
      expect(await storage.exists(stagingKeyOf(issued.slotId))).toBe(false);
    });

    it('仮置きのファイルを消すのに失敗しても、使用済みにして続ける', async () => {
      const { issued } = await uploadedSlot();
      const failingDelete = new UploadSlotService({
        prisma,
        storage: {
          upload: (key, data, options) => storage.upload(key, data, options),
          get: (key) => storage.get(key),
          delete: () => Promise.reject(new Error('storage unavailable')),
        },
        auditLogService: new AuditLogService({ prisma }),
        publicOrigin: PUBLIC_ORIGIN,
      });
      expectOk(
        await failingDelete.claim(contextOf(OWNER_ID), {
          slotId: issued.slotId,
          projectId: PROJECT_ID,
          purpose: PURPOSE,
        })
      );

      await expect(failingDelete.consume(issued.slotId)).resolves.toBeUndefined();

      expect((await statusOf(issued.slotId))?.status).toBe('CONSUMED');
    });
  });
});
