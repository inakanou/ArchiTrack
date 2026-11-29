/**
 * @fileoverview 受領見積書の登録の途中の失敗で何も残らないことの統合検証（claude-connector タスク 6.4）
 *
 * テスト用の実データベースと一時ディレクトリのローカルのストレージで、操作の実行（`execute`）を呼び出しの文脈で
 * 直に呼ぶ。原本は発行（issue）→ 受け取り（beginReceive・completeReceive）の本当の経路で上げる。
 *
 * 登録の途中で検査または保存に失敗したとき、受領見積書の行も、受領見積書の格納先の原本のファイルも残らず、
 * アップロード先が上げ済み（UPLOADED、claimedAt は null）に戻り、仮置きのファイルが残ることを確かめる（10.12）。
 * あわせて、戻したアップロード先で入力を直した登録が、発行から 1 時間の中（受け取りの期限の 5 分は過ぎた後）なら
 * 成功することを確かめる。
 *
 * 網羅の表（行・原本・アップロード先の 3 つを確かめる所）
 *
 * | 失敗の起き方                                   | 段階                               | 確かめる所                         |
 * | ---------------------------------------------- | ---------------------------------- | ---------------------------------- |
 * | 入力のスキーマ・画面の規則で拒まれる           | claim の前（取り出さない）         | 単体（register-received-quotation）と本書の 1 件 |
 * | 検査の失敗：確認の日時が受け付けた時刻より後   | claim の後・トランザクションの前   | 本書                               |
 * | 検査の失敗：見積依頼なしで業者名が無い         | claim の後・トランザクションの中   | 本書                               |
 * | 二重登録（本当の経路）：行の件数と上げ済みへの戻し | トランザクションの中・送信の前 | 6.3（connector-register-received-quotation） |
 * | 二重登録（本当の経路）：原本のファイルとやり直し | 同上                             | 本書                               |
 * | 保存の失敗の注入：監査ログの書き込み（DB）     | トランザクションの中・送信の前     | 本書（vi.spyOn）                   |
 * | 保存の失敗の注入：格納先への書き込み           | トランザクションの中・送信         | 本書（vi.spyOn）                   |
 * | 保存の失敗の注入：確定（DB）                   | 送信の後・確定                     | 本書（estimate-request 127.1 と同じ $transaction の包み） |
 *
 * 仮置きの取り出しの失敗（claim の中で戻す）と、release・consume の失敗の扱いは、5.1 と 6.3 の試験が持つ。
 *
 * Requirements (claude-connector): 10.12
 *
 * @requirement claude-connector/REQ-10.12
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { statSync } from 'fs';
import { mkdtemp, readdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import getPrismaClient from '../../db.js';
import { initRedis } from '../../redis.js';
import { getSharedRBACService } from '../../services/rbac.service.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { ReceivedQuotationService } from '../../services/received-quotation.service.js';
import { LocalStorageProvider } from '../../storage/local-storage.provider.js';
import { getSharedConnectorGuard } from '../../connector/connector-guard.js';
import {
  UploadSlotService,
  stagingKeyOf,
  type UploadPurpose,
} from '../../connector/upload/upload-slot.service.js';
import type { ConnectorCallContext, ToolOutcome } from '../../connector/connector.types.js';
import { createReceivedQuotationToolDefinitions } from '../../connector/tools/received-quotation-tools.js';
import {
  registerReceivedQuotationInputSchema,
  type RegisterReceivedQuotationInput,
} from '../../connector/tools/received-quotation-tools.schemas.js';
import { seedPermissions, seedRolePermissions, seedRoles } from '../../utils/seed-helpers.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import { createTestUser } from './test-user-factory.js';

const MARK = 'test-cc64-rq-failure';
const MEMBER_ROLE = `${MARK}-member`;
const CLIENT_ID = `${MARK}-client`;
const PURPOSE: UploadPurpose = 'received_quotation_original';
const PDF = 'application/pdf';
const PUBLIC_ORIGIN = 'https://architrack.example.test';
const COMMIT_FAILURE = '確定の失敗（登録の途中の失敗の検証）';
const AUDIT_FAILURE = '監査ログの書き込みの失敗（登録の途中の失敗の検証）';
const STORAGE_FAILURE = '格納先の書き込みの失敗（登録の途中の失敗の検証）';
const MINUTE = 60 * 1000;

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
      ipAddress: '203.0.113.64',
      userAgent: 'Claude-User/1.0',
    },
    now: new Date(),
  };
}

function expectOk<T>(outcome: ToolOutcome<T>): Extract<ToolOutcome<T>, { ok: true }> {
  if (!outcome.ok) {
    throw new Error(`操作が失敗した: ${outcome.error.code} ${JSON.stringify(outcome.error)}`);
  }
  return outcome;
}

function expectError<T>(outcome: ToolOutcome<T>): Extract<ToolOutcome<T>, { ok: false }> {
  if (outcome.ok) {
    throw new Error('操作が成功した（失敗を期待した）');
  }
  return outcome;
}

/** 受け取りの応答（受け口が返す {slotId, sha256, size} と同じ値）と上げた中身 */
interface Uploaded {
  readonly slotId: string;
  readonly sha256: string;
  readonly body: Buffer;
}

describe('受領見積書の登録の途中の失敗（統合・実 DB、10.12）', () => {
  let prisma: PrismaClient;
  let storageRoot: string;
  let storageProvider: LocalStorageProvider;
  let auditLogService: AuditLogService;
  let uploadSlotService: UploadSlotService;
  let tools: ReturnType<typeof createReceivedQuotationToolDefinitions>;
  /** 確定の直前で失敗させる（本物のトランザクションでコールバックを流し終えてから巻き戻す）登録 */
  let uncommittedTools: ReturnType<typeof createReceivedQuotationToolDefinitions>;
  let memberId: string;
  let alphaId: string;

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
    const projectIds = (
      await prisma.project.findMany({
        where: { name: { contains: MARK } },
        select: { id: true },
      })
    ).map((p) => p.id);
    const quotationIds = (
      await prisma.receivedQuotation.findMany({
        where: { projectId: { in: projectIds } },
        select: { id: true },
      })
    ).map((q) => q.id);
    await deleteAuditLogsWithArchivePermission(prisma, {
      OR: [
        { actorId: { in: userIds } },
        { targetId: { in: userIds } },
        { targetId: { in: projectIds } },
        { targetId: { in: quotationIds } },
      ],
    });
    await prisma.connectorUploadSlot.deleteMany({ where: { clientId: CLIENT_ID } });
    // 明細行は受領見積書の削除に連なって消える
    await prisma.receivedQuotation.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.projectStatusHistory.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.rolePermission.deleteMany({ where: { role: { name: MEMBER_ROLE } } });
    await prisma.role.deleteMany({ where: { name: MEMBER_ROLE } });
  }

  function baseInput(
    overrides: Partial<RegisterReceivedQuotationInput> = {}
  ): RegisterReceivedQuotationInput {
    return registerReceivedQuotationInputSchema.parse({
      projectId: alphaId,
      name: `${MARK}-見積`,
      submittedAt: '2026-11-20T00:00:00.000Z',
      vendorName: `${MARK}-業者`,
      lineItems: [{ name: `${MARK}-明細`, sortOrder: 0, quantity: 1, unitPrice: 1000 }],
      ...overrides,
    });
  }

  /** 発行 → 受け取り（受け口が呼ぶ beginReceive と completeReceive）の本当の経路で原本を上げる */
  async function uploadOriginal(
    label: string,
    body: Buffer = Buffer.from(`%PDF-1.4 ${MARK} ${label} ${randomUUID()}`)
  ): Promise<Uploaded> {
    const issued = await uploadSlotService.issue(contextOf(memberId), {
      projectId: alphaId,
      purpose: PURPOSE,
      fileName: '見積書.pdf',
      contentType: PDF,
    });
    if (!issued.ok) {
      throw new Error(`発行が失敗した: ${issued.error.code}`);
    }
    const { slotId, token } = issued.value;
    const begun = await uploadSlotService.beginReceive({
      slotId,
      token,
      contentType: PDF,
      contentLength: body.length,
    });
    if (!begun.ok) {
      throw new Error(`受け取りの開始が失敗した: ${begun.status}`);
    }
    const received = await uploadSlotService.completeReceive(slotId, body, body.length);
    if (!received.ok) {
      throw new Error(`受け取りが失敗した: ${received.status}`);
    }
    return { slotId: received.slotId, sha256: received.sha256, body };
  }

  async function countQuotations(): Promise<number> {
    return prisma.receivedQuotation.count({ where: { projectId: alphaId } });
  }

  /** 受領見積書の格納先（quotations/ の下）に置かれているファイル。仮置き（connector-uploads/）は含めない */
  async function quotationFiles(): Promise<string[]> {
    const entries = await readdir(storageRoot, { recursive: true });
    return entries
      .map((entry) => entry.toString())
      .filter((entry) => entry.startsWith('quotations'))
      .filter((entry) => statSync(join(storageRoot, entry)).isFile())
      .sort();
  }

  interface Snapshot {
    readonly quotationCount: number;
    readonly files: readonly string[];
  }

  async function snapshot(): Promise<Snapshot> {
    return { quotationCount: await countQuotations(), files: await quotationFiles() };
  }

  /**
   * 失敗の後に、受領見積書の行も受領見積書の格納先のファイルも増えず、アップロード先が上げ済みに戻って
   * 仮置きのファイルが上げた中身のまま残ることを確かめる（10.12）
   */
  async function expectNothingLeft(before: Snapshot, uploaded: Uploaded): Promise<void> {
    expect(await countQuotations()).toBe(before.quotationCount);
    expect(await quotationFiles()).toEqual(before.files);
    const slot = await prisma.connectorUploadSlot.findUniqueOrThrow({
      where: { id: uploaded.slotId },
    });
    expect(slot.status).toBe('UPLOADED');
    expect(slot.claimedAt).toBeNull();
    expect(slot.consumedAt).toBeNull();
    const staged = await storageProvider.get(stagingKeyOf(uploaded.slotId));
    expect(staged?.equals(uploaded.body)).toBe(true);
  }

  /**
   * 戻したアップロード先を、発行から 59 分（受け取りの期限の 5 分は過ぎ、後始末の 1 時間の前）にして、
   * 直した入力で登録し直すと成功し、原本が添えられて使用済みになることを確かめる
   */
  async function expectRetrySucceeds(
    uploaded: Uploaded,
    input: RegisterReceivedQuotationInput
  ): Promise<void> {
    const now = Date.now();
    await prisma.connectorUploadSlot.update({
      where: { id: uploaded.slotId },
      data: { issuedAt: new Date(now - 59 * MINUTE), expiresAt: new Date(now - 54 * MINUTE) },
    });

    const outcome = expectOk(
      await tools.registerReceivedQuotation.execute(input, contextOf(memberId))
    );
    expect(outcome.data.fileSha256).toBe(uploaded.sha256);

    const row = await prisma.receivedQuotation.findUniqueOrThrow({
      where: { id: outcome.data.receivedQuotationId },
    });
    expect(row).toMatchObject({ projectId: alphaId, fileSha256: uploaded.sha256 });
    expect(row.filePath).not.toBeNull();
    const stored = await storageProvider.get(row.filePath!);
    expect(stored?.equals(uploaded.body)).toBe(true);

    const slot = await prisma.connectorUploadSlot.findUniqueOrThrow({
      where: { id: uploaded.slotId },
    });
    expect(slot.status).toBe('CONSUMED');
    expect(await storageProvider.get(stagingKeyOf(uploaded.slotId))).toBeNull();
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    await initRedis();
    await cleanup();
    await seedRoles(prisma);
    await seedPermissions(prisma);
    await seedRolePermissions(prisma);

    // estimate_request:update を持ち、project:read_all を持たないロール
    const member = await prisma.role.create({
      data: { name: MEMBER_ROLE, description: 'claude-connector タスク 6.4 の検証用' },
    });
    const permission = await prisma.permission.findFirstOrThrow({
      where: { resource: 'estimate_request', action: 'update' },
    });
    await prisma.rolePermission.create({
      data: { roleId: member.id, permissionId: permission.id },
    });
    const user = await createTestUser(prisma, {
      email: `${MARK}-member@example.com`,
      displayName: `${MARK}-member`,
      passwordHash: 'not-used',
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: member.id } });
    memberId = user.id;
    alphaId = (
      await prisma.project.create({
        data: { name: `${MARK}-alpha`, salesPersonId: memberId, createdById: memberId },
        select: { id: true },
      })
    ).id;

    storageRoot = await mkdtemp(join(tmpdir(), 'cc64-rq-failure-'));
    storageProvider = new LocalStorageProvider({ basePath: storageRoot });
    await storageProvider.initialize();
    auditLogService = new AuditLogService({ prisma });
    uploadSlotService = new UploadSlotService({
      prisma,
      storage: storageProvider,
      auditLogService: new AuditLogService({ prisma }),
      publicOrigin: PUBLIC_ORIGIN,
    });
    tools = createReceivedQuotationToolDefinitions({
      guard: getSharedConnectorGuard(),
      receivedQuotationService: new ReceivedQuotationService({
        prisma,
        storageProvider,
        auditLogService,
      }),
      uploadSlotService,
    });

    // estimate-request タスク127.1 の試験と同じ包み：本物のトランザクションでコールバックを流し終えてから失敗させる
    const uncommittedPrisma = new Proxy(prisma, {
      get(target, property) {
        if (property === '$transaction') {
          return (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
            target.$transaction(async (tx) => {
              await fn(tx);
              throw new Error(COMMIT_FAILURE);
            });
        }
        const value: unknown = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    uncommittedTools = createReceivedQuotationToolDefinitions({
      guard: getSharedConnectorGuard(),
      receivedQuotationService: new ReceivedQuotationService({
        prisma: uncommittedPrisma,
        storageProvider,
        auditLogService,
      }),
      uploadSlotService,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await cleanup();
    await rm(storageRoot, { recursive: true, force: true });
  });

  describe('入力の検査で拒まれるもの（claim の前）', () => {
    it('明細行が画面の規則で拒まれる入力は、アップロード先を使用中にせずに VALIDATION_FAILED にする', async () => {
      const uploaded = await uploadOriginal('画面の規則');
      const before = await snapshot();

      // 入力のスキーマを通らない値が実行に届いた場合（値引きの行の正の金額）
      const outcome = expectError(
        await tools.registerReceivedQuotation.execute(
          {
            ...baseInput({ name: `${MARK}-画面の規則`, uploadSlotId: uploaded.slotId }),
            lineItems: [
              {
                name: `${MARK}-値引き`,
                sortOrder: 0,
                category: 'DISCOUNT',
                amount: 100,
                isReference: false,
              },
            ],
          },
          contextOf(memberId)
        )
      );
      expect(outcome.error.code).toBe('VALIDATION_FAILED');
      await expectNothingLeft(before, uploaded);
    });
  });

  describe('サービスの検査の失敗（claim の後）', () => {
    it('受け付けた時刻より後の確認の日時で拒まれたら何も残さず上げ済みに戻し、日時を直した登録は成功する', async () => {
      const uploaded = await uploadOriginal('未来の日時');
      const before = await snapshot();
      const future = new Date(Date.now() + 60 * MINUTE).toISOString();

      const outcome = expectError(
        await tools.registerReceivedQuotation.execute(
          baseInput({
            name: `${MARK}-未来の日時`,
            uploadSlotId: uploaded.slotId,
            readingConfirmation: { confirmedAt: future },
          }),
          contextOf(memberId)
        )
      );
      expect(outcome.error).toMatchObject({
        code: 'VALIDATION_FAILED',
        fields: [{ path: 'readingConfirmation.confirmedAt' }],
      });
      await expectNothingLeft(before, uploaded);

      await expectRetrySucceeds(
        uploaded,
        baseInput({
          name: `${MARK}-未来の日時-直した`,
          uploadSlotId: uploaded.slotId,
          readingConfirmation: { confirmedAt: new Date(Date.now() - MINUTE).toISOString() },
        })
      );
    });

    it('見積依頼なしで業者名が無い登録はトランザクションの中で拒まれ、何も残さず上げ済みに戻し、業者名を足した登録は成功する', async () => {
      const uploaded = await uploadOriginal('業者名なし');
      const before = await snapshot();
      const { vendorName: _omitted, ...withoutVendor } = baseInput({
        name: `${MARK}-業者名なし`,
        uploadSlotId: uploaded.slotId,
      });

      const outcome = expectError(
        await tools.registerReceivedQuotation.execute(withoutVendor, contextOf(memberId))
      );
      expect(outcome.error.code).toBe('VALIDATION_FAILED');
      await expectNothingLeft(before, uploaded);

      await expectRetrySucceeds(
        uploaded,
        baseInput({ name: `${MARK}-業者名なし-直した`, uploadSlotId: uploaded.slotId })
      );
    });
  });

  describe('二重登録（本当の経路）', () => {
    it('二重登録で拒まれたら受領見積書の格納先に原本を残さず、見積の区別を直した登録は同じアップロード先で成功する', async () => {
      const first = await uploadOriginal('二重');
      // 同じ中身を別のアップロード先に上げる（同じ指紋）
      const duplicate = await uploadOriginal('二重-2', Buffer.from(first.body));
      expect(duplicate.sha256).toBe(first.sha256);

      const registered = expectOk(
        await tools.registerReceivedQuotation.execute(
          baseInput({
            name: `${MARK}-二重-1`,
            quoteDiscriminator: '二重',
            uploadSlotId: first.slotId,
          }),
          contextOf(memberId)
        )
      );
      const before = await snapshot();

      const outcome = expectError(
        await tools.registerReceivedQuotation.execute(
          baseInput({
            name: `${MARK}-二重-2`,
            quoteDiscriminator: '二重',
            uploadSlotId: duplicate.slotId,
          }),
          contextOf(memberId)
        )
      );
      expect(outcome.error).toMatchObject({
        code: 'DUPLICATE_ORIGINAL',
        existingId: registered.data.receivedQuotationId,
      });
      await expectNothingLeft(before, duplicate);

      await expectRetrySucceeds(
        duplicate,
        baseInput({
          name: `${MARK}-二重-2-直した`,
          quoteDiscriminator: '二重-別紙',
          uploadSlotId: duplicate.slotId,
        })
      );
    });
  });

  describe('保存の失敗の注入', () => {
    it('作成の監査ログの書き込み（DB）が失敗したら何も残さず上げ済みに戻し、同じ入力の登録し直しは成功する', async () => {
      const uploaded = await uploadOriginal('監査ログの失敗');
      const before = await snapshot();
      const upload = vi.spyOn(storageProvider, 'upload');
      vi.spyOn(auditLogService, 'createLog').mockRejectedValueOnce(new Error(AUDIT_FAILURE));
      const input = baseInput({ name: `${MARK}-監査ログの失敗`, uploadSlotId: uploaded.slotId });

      await expect(
        tools.registerReceivedQuotation.execute(input, contextOf(memberId))
      ).rejects.toThrow(AUDIT_FAILURE);
      // 監査ログは格納先への送信の前に書くので、原本は送られていない
      expect(upload).not.toHaveBeenCalled();
      await expectNothingLeft(before, uploaded);

      await expectRetrySucceeds(uploaded, input);
    });

    it('受領見積書の格納先への書き込みが失敗したら何も残さず上げ済みに戻し、同じ入力の登録し直しは成功する', async () => {
      const uploaded = await uploadOriginal('格納先の失敗');
      const before = await snapshot();
      const upload = vi
        .spyOn(storageProvider, 'upload')
        .mockRejectedValueOnce(new Error(STORAGE_FAILURE));
      const input = baseInput({ name: `${MARK}-格納先の失敗`, uploadSlotId: uploaded.slotId });

      await expect(
        tools.registerReceivedQuotation.execute(input, contextOf(memberId))
      ).rejects.toThrow(STORAGE_FAILURE);
      expect(upload).toHaveBeenCalledTimes(1);
      expect(upload.mock.calls[0]?.[0]).toMatch(/^quotations\//);
      await expectNothingLeft(before, uploaded);

      await expectRetrySucceeds(uploaded, input);
    });

    it('原本を格納先へ送った後に確定（DB）が失敗したら、送った原本を消して何も残さず上げ済みに戻し、登録し直しは成功する', async () => {
      const uploaded = await uploadOriginal('確定の失敗');
      const before = await snapshot();
      const upload = vi.spyOn(storageProvider, 'upload');
      const input = baseInput({ name: `${MARK}-確定の失敗`, uploadSlotId: uploaded.slotId });

      await expect(
        uncommittedTools.registerReceivedQuotation.execute(input, contextOf(memberId))
      ).rejects.toThrow(COMMIT_FAILURE);
      // 送信は実際に起きていた。その格納先にファイルは残らない
      expect(upload).toHaveBeenCalledTimes(1);
      const sentKey = upload.mock.calls[0]?.[0];
      expect(sentKey).toMatch(/^quotations\//);
      expect(await storageProvider.get(sentKey!)).toBeNull();
      await expectNothingLeft(before, uploaded);

      upload.mockRestore();
      await expectRetrySucceeds(uploaded, input);
    });
  });
});
