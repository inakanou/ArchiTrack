/**
 * @fileoverview 受領見積書のサービスに足した claude-connector の入口と読み取りの統合検証（実 DB。
 * claude-connector タスク1.5）
 *
 * - 作成の監査ログ: 画面の入口は metadata を持たず、ArchiBench の入口は出所（claude_connector）と外部アプリを残す（3.2）
 * - 同じ原本の指紋の件数: 同じ案件の論理削除されていない（論理削除された見積依頼の配下も除く）自分以外を数える（11.2, 11.4）
 * - 受領見積書から案件を引く: 受領見積書か見積依頼が論理削除されていれば null（11.3）
 *
 * 件数と案件の解決の行は、論理削除の状態を直に作るため Prisma で作る。
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type { PrismaClient } from '../../generated/prisma/client.js';
import getPrismaClient from '../../db.js';
import { createTestUser } from './test-user-factory.js';
import { ReceivedQuotationService } from '../../services/received-quotation.service.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { LocalStorageProvider } from '../../storage/local-storage.provider.js';
import { findProjectIdOfReceivedQuotation } from '../../middleware/estimate-request-project-scope.middleware.js';

const MARK = 'test-cc15-rq';
const CLIENT_ID = `${MARK}-client`;
const SHA = 'c'.repeat(63) + '5';

describe('受領見積書の claude-connector の入口と読み取り（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let service: ReceivedQuotationService;
  let storageRoot: string;
  let userId: string;
  let tradingPartnerId: string;
  let projectId: string;
  let otherProjectId: string;
  let liveRequestId: string;
  let deletedRequestId: string;

  async function cleanup(): Promise<void> {
    const projects = await prisma.project.findMany({
      where: { name: { contains: MARK } },
      select: { id: true },
    });
    const projectIds = projects.map((p) => p.id);
    const quotations = await prisma.receivedQuotation.findMany({
      where: { projectId: { in: projectIds } },
      select: { id: true },
    });
    // 監査ログは消せない（DB のトリガーが拒む）ため残す。対象の ID は毎回新しい
    await prisma.receivedQuotation.deleteMany({
      where: { id: { in: quotations.map((q) => q.id) } },
    });
    await prisma.estimateRequest.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.projectStatusHistory.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.tradingPartner.deleteMany({ where: { name: { contains: MARK } } });
    await prisma.user.deleteMany({ where: { email: { contains: MARK } } });
  }

  /** Prisma で受領見積書の行を作る（論理削除の状態を直に作る） */
  async function insertQuotation(params: {
    label: string;
    projectId: string;
    estimateRequestId?: string | null;
    fileSha256?: string | null;
    deletedAt?: Date | null;
  }): Promise<string> {
    const row = await prisma.receivedQuotation.create({
      data: {
        projectId: params.projectId,
        estimateRequestId: params.estimateRequestId ?? null,
        vendorName: `${MARK}-業者`,
        name: `${MARK}-${params.label}`,
        submittedAt: new Date('2026-11-20T00:00:00.000Z'),
        fileSha256: params.fileSha256 ?? null,
        deletedAt: params.deletedAt ?? null,
      },
      select: { id: true },
    });
    return row.id;
  }

  const createdLogOf = (targetId: string) =>
    prisma.auditLog.findFirstOrThrow({
      where: { targetType: 'ReceivedQuotation', targetId, action: 'RECEIVED_QUOTATION_CREATED' },
    });

  const createInProject = (
    label: string,
    origin: Parameters<ReceivedQuotationService['create']>[1]['origin'],
    extra: Partial<Parameters<ReceivedQuotationService['create']>[1]> = {}
  ) =>
    service.create(
      { kind: 'project', projectId },
      {
        vendorName: `${MARK}-業者`,
        name: `${MARK}-${label}`,
        submittedAt: new Date('2026-11-20T00:00:00.000Z'),
        lineItems: [{ name: `${MARK}-明細`, sortOrder: 0, quantity: 2, unitPrice: 1500 }],
        origin,
        ...extra,
      },
      userId
    );

  beforeAll(async () => {
    prisma = getPrismaClient();
    await cleanup();

    storageRoot = await mkdtemp(join(tmpdir(), 'rq-connector-'));
    const storageProvider = new LocalStorageProvider({ basePath: storageRoot });
    await storageProvider.initialize();
    service = new ReceivedQuotationService({
      prisma,
      storageProvider,
      auditLogService: new AuditLogService({ prisma }),
    });

    const user = await createTestUser(prisma, {
      email: `${MARK}-user@example.com`,
      displayName: `${MARK}-user`,
      passwordHash: 'not-used',
    });
    userId = user.id;
    tradingPartnerId = (
      await prisma.tradingPartner.create({
        data: {
          name: `${MARK}-partner`,
          nameKana: 'テストキョウリョクギョウシャ',
          address: `${MARK}-東京都千代田区1-1-1`,
          email: 'cc15-partner@example.com',
          types: { create: [{ type: 'SUBCONTRACTOR' }] },
        },
        select: { id: true },
      })
    ).id;
    projectId = (
      await prisma.project.create({
        data: { name: `${MARK}-p1`, salesPersonId: userId, createdById: userId },
        select: { id: true },
      })
    ).id;
    otherProjectId = (
      await prisma.project.create({
        data: { name: `${MARK}-p2`, salesPersonId: userId, createdById: userId },
        select: { id: true },
      })
    ).id;
    liveRequestId = (
      await prisma.estimateRequest.create({
        data: { projectId, tradingPartnerId, name: `${MARK}-live-request` },
        select: { id: true },
      })
    ).id;
    deletedRequestId = (
      await prisma.estimateRequest.create({
        data: {
          projectId,
          tradingPartnerId,
          name: `${MARK}-deleted-request`,
          deletedAt: new Date('2026-11-21T00:00:00.000Z'),
        },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanup();
    await rm(storageRoot, { recursive: true, force: true });
  });

  describe('作成の監査ログの出所と外部アプリ（3.2）', () => {
    it('画面の入口の登録は、作成の監査ログの metadata を持たず、after と応答の形を変えない', async () => {
      const result = await createInProject(
        '画面',
        { kind: 'screen' },
        { readingStatus: 'CONFIRMED' }
      );

      const log = await createdLogOf(result.quotation.id);
      expect(log.metadata).toBeNull();
      expect(log.actorId).toBe(userId);
      expect(log.after).toMatchObject({
        estimateRequestId: null,
        name: `${MARK}-画面`,
        submittedAt: '2026-11-20T00:00:00.000Z',
        fileName: null,
        lineItemCount: 1,
        readingStatus: 'CONFIRMED',
        readingConfirmationRoute: 'SCREEN',
      });
      expect(log.after).not.toHaveProperty('externalClientId');
      expect(log.after).not.toHaveProperty('source');
      expect(Object.keys(result).sort()).toEqual(['quotation', 'sharedOriginalCount']);
      expect(result.quotation).not.toHaveProperty('externalClientId');
      expect(result.quotation.readingConfirmationRoute).toBe('SCREEN');
    });

    /**
     * @requirement claude-connector/REQ-3.2
     */
    it('ArchiBench の入口の登録は、確認済みでも未確認でも、作成の監査ログの metadata に出所と外部アプリを残す', async () => {
      const confirmed = await createInProject(
        'コネクタ_確認済み',
        {
          kind: 'archibench',
          readingConfirmedAt: new Date(Date.now() - 60_000),
          externalClientId: CLIENT_ID,
        },
        { readingStatus: 'CONFIRMED' }
      );
      const unconfirmed = await createInProject('コネクタ_未確認', {
        kind: 'archibench',
        readingConfirmedAt: null,
        externalClientId: CLIENT_ID,
      });

      expect(confirmed.quotation.readingConfirmationRoute).toBe('ARCHIBENCH');
      expect(unconfirmed.quotation.readingConfirmationRoute).toBeNull();
      for (const { quotation } of [confirmed, unconfirmed]) {
        const log = await createdLogOf(quotation.id);
        expect(log.metadata).toEqual({ source: 'claude_connector', externalClientId: CLIENT_ID });
        expect(log.actorId).toBe(userId);
      }
    });
  });

  describe('同じ原本の指紋の件数（11.2, 11.4）', () => {
    /**
     * @requirement claude-connector/REQ-11.2
     * @requirement claude-connector/REQ-11.4
     */
    it('同じ案件の論理削除されていない自分以外の同じ指紋だけを数え、論理削除・論理削除された見積依頼の配下・他の案件・別の指紋を除く', async () => {
      const selfId = await insertQuotation({ label: '自分', projectId, fileSha256: SHA });
      // 数える 2 件
      await insertQuotation({ label: '案件の配下', projectId, fileSha256: SHA });
      await insertQuotation({
        label: '見積依頼の配下',
        projectId,
        estimateRequestId: liveRequestId,
        fileSha256: SHA,
      });
      // 数えない
      await insertQuotation({
        label: '論理削除',
        projectId,
        fileSha256: SHA,
        deletedAt: new Date('2026-11-22T00:00:00.000Z'),
      });
      await insertQuotation({
        label: '論理削除された見積依頼の配下',
        projectId,
        estimateRequestId: deletedRequestId,
        fileSha256: SHA,
      });
      await insertQuotation({ label: '他の案件', projectId: otherProjectId, fileSha256: SHA });
      await insertQuotation({ label: '別の指紋', projectId, fileSha256: 'd'.repeat(64) });
      await insertQuotation({ label: '指紋なし', projectId, fileSha256: null });

      await expect(
        service.countSharedOriginals({ id: selfId, projectId, fileSha256: SHA })
      ).resolves.toBe(2);
      await expect(
        service.countSharedOriginals({ id: selfId, projectId, fileSha256: null })
      ).resolves.toBe(0);
    });
  });

  describe('受領見積書から案件を引く（11.3）', () => {
    /**
     * @requirement claude-connector/REQ-11.3
     */
    it('受領見積書の案件を返し、受領見積書か見積依頼が論理削除されているか、受領見積書が無ければ null を返す', async () => {
      const inProject = await insertQuotation({ label: '解決_案件の配下', projectId });
      const inLiveRequest = await insertQuotation({
        label: '解決_見積依頼の配下',
        projectId,
        estimateRequestId: liveRequestId,
      });
      const deleted = await insertQuotation({
        label: '解決_論理削除',
        projectId,
        deletedAt: new Date('2026-11-22T00:00:00.000Z'),
      });
      const inDeletedRequest = await insertQuotation({
        label: '解決_論理削除された見積依頼の配下',
        projectId,
        estimateRequestId: deletedRequestId,
      });

      await expect(findProjectIdOfReceivedQuotation(prisma, inProject)).resolves.toBe(projectId);
      await expect(findProjectIdOfReceivedQuotation(prisma, inLiveRequest)).resolves.toBe(
        projectId
      );
      await expect(findProjectIdOfReceivedQuotation(prisma, deleted)).resolves.toBeNull();
      await expect(findProjectIdOfReceivedQuotation(prisma, inDeletedRequest)).resolves.toBeNull();
      await expect(
        findProjectIdOfReceivedQuotation(prisma, '00000000-0000-4000-8000-000000000000')
      ).resolves.toBeNull();
    });
  });
});
