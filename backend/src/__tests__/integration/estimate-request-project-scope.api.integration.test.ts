/**
 * @fileoverview 見積依頼・受領見積書・ステータスの API への案件の閲覧範囲の適用の統合検証
 * （estimate-request タスク103.1）
 *
 * 本物のアプリ（app.ts のルート・authenticate・requirePermission・requireProjectScope・共有の
 * ProjectScopeService と RBACService）と、テスト用の実データベース・実ストレージ（STORAGE_TYPE=local）を通す。
 *
 * 被覆する受入基準（estimate-request の Requirement 42 と、改訂した Requirement 10）は各 it の
 * `@requirement` の印が名乗る。
 *
 * 利用者（いずれもテストで作るロール。ロール名は admin ではない）:
 * - MEMBER: 見積依頼の閲覧・作成・編集・削除の権限だけを持ち、全案件閲覧の権限を持たない
 * - READ_ALL: MEMBER の権限に全案件閲覧の権限（project:read_all）を加えたもの
 * - 案件 target の営業担当者・工事担当者・作成者（関係者）、担当外の利用者、全案件閲覧の利用者、権限なしの利用者
 * - 案件 other の営業担当者・作成者は担当外の利用者（範囲外の内訳書・見積依頼を用意するため）
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { validateEnv } from '../../config/env.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

// 環境変数を初期化（トークン発行の鍵を読むため、アプリとサービスのインポート前に実行）
validateEnv();

import app from '../../app.js';
import getPrismaClient from '../../db.js';
import tokenService from '../../services/token.service.js';
import { getSharedRBACService } from '../../services/rbac.service.js';
import { seedPermissions, seedRolePermissions, seedRoles } from '../../utils/seed-helpers.js';
import { deleteAuditLogsWithArchivePermission } from '../../utils/audit-log-archive-permission.js';
import { createTestUser } from './test-user-factory.js';
import { ReceivedQuotationService } from '../../services/received-quotation.service.js';
import { AuditLogService } from '../../services/audit-log.service.js';
import { getStorageProvider } from '../../storage/storage-factory.js';

const MARK = 'test-er103-scope';
const MEMBER_ROLE = `${MARK}-member`;
const READ_ALL_ROLE = `${MARK}-read-all`;
const NO_PERMISSION_ROLE = `${MARK}-no-permission`;
/** 版 4・変種 8 の整った UUID（ID の形式の検査を通り、どの行としても存在しない） */
const MISSING_ID = '00000000-0000-4000-8000-000000103100';

interface TestUser {
  id: string;
  token: string;
}

interface Fixture {
  projectId: string;
  itemizedStatementId: string;
  estimateRequestId: string;
  quotationId: string;
}

describe('見積依頼・受領見積書・ステータスの API の閲覧範囲（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let sales: TestUser;
  let construction: TestUser;
  let creator: TestUser;
  let outsider: TestUser;
  let readAll: TestUser;
  let noPermission: TestUser;
  let tradingPartnerId: string;
  let target: Fixture;
  let other: Fixture;
  /** 案件 target の見積依頼と同じ内訳書の項目を選んだ、同じ案件の別の見積依頼（範囲内） */
  let siblingRequestId: string;
  /** 案件 other に属しながら案件 target の内訳書を指し、同じ項目を選んだ見積依頼（target の関係者には範囲外） */
  let foreignRequestId: string;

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
    const projects = await prisma.project.findMany({
      where: { name: { contains: MARK } },
      select: { id: true },
    });
    const projectIds = projects.map((p) => p.id);
    const requests = await prisma.estimateRequest.findMany({
      where: { projectId: { in: projectIds } },
      select: { id: true },
    });
    const requestIds = requests.map((r) => r.id);
    await deleteAuditLogsWithArchivePermission(prisma, {
      OR: [
        { actorId: { in: userIds } },
        { targetId: { in: userIds } },
        { targetId: { in: projectIds } },
        { targetId: { in: requestIds } },
      ],
    });
    // 受領見積書は案件を onDelete: Restrict で指すため先に消す（estimate-request の design の D1）。
    // 見積依頼・項目・ステータス履歴・内訳書は案件の削除に連なって消える
    await prisma.receivedQuotation.deleteMany({ where: { projectId: { in: projectIds } } });
    // 案件の無い受領見積書（タスク113.1 の検証で作る）は名前で消す
    await prisma.receivedQuotation.deleteMany({ where: { name: { contains: MARK } } });
    // 案件の文脈で格納したファイル（design の D3 の格納先）を消す
    const storageRoot = process.env.LOCAL_STORAGE_PATH;
    if (storageRoot) {
      for (const projectId of projectIds) {
        fs.rmSync(path.join(storageRoot, 'quotations', 'projects', projectId), {
          recursive: true,
          force: true,
        });
      }
    }
    await prisma.projectStatusHistory.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.tradingPartner.deleteMany({ where: { name: { contains: MARK } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    const roleNames = [MEMBER_ROLE, READ_ALL_ROLE, NO_PERMISSION_ROLE];
    await prisma.rolePermission.deleteMany({ where: { role: { name: { in: roleNames } } } });
    await prisma.role.deleteMany({ where: { name: { in: roleNames } } });
  }

  async function createRole(name: string, permissions: Array<[string, string]>): Promise<void> {
    const role = await prisma.role.create({
      data: { name, description: 'estimate-request タスク103 の検証用' },
    });
    const records = await prisma.permission.findMany({
      where: { OR: permissions.map(([resource, action]) => ({ resource, action })) },
    });
    expect(records, `前提の欠落: ロール ${name} の権限が試験 DB に揃っていない`).toHaveLength(
      permissions.length
    );
    if (records.length > 0) {
      await prisma.rolePermission.createMany({
        data: records.map((p) => ({ roleId: role.id, permissionId: p.id })),
      });
    }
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

  function auth(user: TestUser): [string, string] {
    return ['Authorization', `Bearer ${user.token}`];
  }

  /** 利用者が残した範囲外のアクセスの記録の件数（対象を指定すればその案件だけ） */
  function deniedCount(user: TestUser, targetId?: string): Promise<number> {
    return prisma.auditLog.count({
      where: {
        action: 'PROJECT_SCOPE_DENIED',
        actorId: user.id,
        ...(targetId ? { targetId } : {}),
      },
    });
  }

  function withoutInstance(body: Record<string, unknown>): Record<string, unknown> {
    const { instance: _instance, ...rest } = body;
    return rest;
  }

  /** 内訳書（2 項目）を作る */
  async function createItemizedStatement(projectId: string, label: string): Promise<string> {
    const statement = await prisma.itemizedStatement.create({
      data: {
        projectId,
        name: `${MARK}-${label}-statement`,
        sourceQuantityTableId: `${MARK}-${label}-qt`,
        sourceQuantityTableName: `${label} の数量表`,
        items: {
          create: [
            { workType: '工種1', name: '名称1', unit: '式', quantity: 1, displayOrder: 1 },
            { workType: '工種2', name: '名称2', unit: 'm', quantity: 2, displayOrder: 2 },
          ],
        },
      },
      select: { id: true },
    });
    return statement.id;
  }

  /** 内訳書の全項目を選んだ見積依頼を作る */
  async function createEstimateRequest(
    projectId: string,
    itemizedStatementId: string,
    name: string
  ): Promise<string> {
    const items = await prisma.itemizedStatementItem.findMany({
      where: { itemizedStatementId },
      select: { id: true },
    });
    const created = await prisma.estimateRequest.create({
      data: {
        projectId,
        tradingPartnerId,
        itemizedStatementId,
        name,
        selectedItems: {
          create: items.map((item) => ({ itemizedStatementItemId: item.id, selected: true })),
        },
      },
      select: { id: true },
    });
    return created.id;
  }

  async function createFixture(
    label: string,
    people: { salesPersonId: string; constructionPersonId?: string; createdById: string }
  ): Promise<Fixture> {
    const project = await prisma.project.create({
      data: { name: `${MARK}-${label}`, ...people },
      select: { id: true },
    });
    const itemizedStatementId = await createItemizedStatement(project.id, label);
    const estimateRequestId = await createEstimateRequest(
      project.id,
      itemizedStatementId,
      `${MARK}-${label}-request`
    );
    const quotation = await prisma.receivedQuotation.create({
      data: {
        estimateRequestId,
        projectId: project.id,
        vendorName: `${MARK}-${label}-vendor`,
        name: `${MARK}-${label}-quotation`,
        submittedAt: new Date('2026-10-01'),
        filePath: `quotations/${estimateRequestId}/${label}.pdf`,
        fileName: `${label}.pdf`,
        fileMimeType: 'application/pdf',
        fileSize: 1024,
      },
      select: { id: true },
    });
    return {
      projectId: project.id,
      itemizedStatementId,
      estimateRequestId,
      quotationId: quotation.id,
    };
  }

  /** 対象の案件の見積依頼まわりのデータの状態（範囲外の要求の前後で変わらないことを比べる） */
  async function snapshot(fixture: Fixture): Promise<unknown> {
    return {
      requests: await prisma.estimateRequest.findMany({
        where: { projectId: fixture.projectId },
        select: {
          id: true,
          name: true,
          method: true,
          status: true,
          deletedAt: true,
          updatedAt: true,
        },
        orderBy: { id: 'asc' },
      }),
      items: await prisma.estimateRequestItem.findMany({
        where: { estimateRequest: { projectId: fixture.projectId } },
        select: { id: true, selected: true },
        orderBy: { id: 'asc' },
      }),
      quotations: await prisma.receivedQuotation.findMany({
        where: { estimateRequest: { projectId: fixture.projectId } },
        select: {
          id: true,
          name: true,
          filePath: true,
          fileName: true,
          deletedAt: true,
          updatedAt: true,
        },
        orderBy: { id: 'asc' },
      }),
      statusHistories: await prisma.estimateRequestStatusHistory.count({
        where: { estimateRequest: { projectId: fixture.projectId } },
      }),
    };
  }

  /** 見積依頼ごとの受領見積書のファイルの一覧（ローカルストレージ。要求の前後で変わらないことを比べる） */
  function storedQuotationFiles(estimateRequestIds: string[]): string[] {
    const root = process.env.LOCAL_STORAGE_PATH;
    expect(root, '前提: ローカルストレージのパス').toBeTruthy();
    const files: string[] = [];
    for (const estimateRequestId of estimateRequestIds) {
      const dir = path.join(root ?? '', 'quotations', estimateRequestId);
      if (fs.existsSync(dir)) {
        for (const entry of fs.readdirSync(dir, { recursive: true })) {
          files.push(path.join(estimateRequestId, String(entry)));
        }
      }
    }
    return files.sort();
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    await cleanup();
    await seedRoles(prisma);
    await seedPermissions(prisma);
    await seedRolePermissions(prisma);

    const memberPermissions: Array<[string, string]> = [
      ['estimate_request', 'create'],
      ['estimate_request', 'read'],
      ['estimate_request', 'update'],
      ['estimate_request', 'delete'],
    ];
    await createRole(MEMBER_ROLE, memberPermissions);
    await createRole(READ_ALL_ROLE, [...memberPermissions, ['project', 'read_all']]);
    await createRole(NO_PERMISSION_ROLE, []);

    sales = await createUser('sales', MEMBER_ROLE);
    construction = await createUser('construction', MEMBER_ROLE);
    creator = await createUser('creator', MEMBER_ROLE);
    outsider = await createUser('outsider', MEMBER_ROLE);
    readAll = await createUser('read-all', READ_ALL_ROLE);
    noPermission = await createUser('no-permission', NO_PERMISSION_ROLE);

    const partner = await prisma.tradingPartner.create({
      data: {
        name: `${MARK}-partner`,
        nameKana: 'テストキョウリョクギョウシャ',
        address: '東京都千代田区1-1-1',
        email: 'er103-partner@example.com',
        types: { create: [{ type: 'SUBCONTRACTOR' }] },
      },
      select: { id: true },
    });
    tradingPartnerId = partner.id;

    target = await createFixture('target', {
      salesPersonId: sales.id,
      constructionPersonId: construction.id,
      createdById: creator.id,
    });
    other = await createFixture('other', { salesPersonId: outsider.id, createdById: outsider.id });
    siblingRequestId = await createEstimateRequest(
      target.projectId,
      target.itemizedStatementId,
      `${MARK}-sibling-request`
    );
    // 別の案件の見積依頼が同じ内訳書を指せる（作成の要求の判定の前に作られたデータを想定し DB で作る）
    foreignRequestId = await createEstimateRequest(
      other.projectId,
      target.itemizedStatementId,
      `${MARK}-foreign-request`
    );
  });

  afterAll(async () => {
    await cleanup();
  });

  describe('範囲内の利用者（42.1・42.6・42.7）', () => {
    /**
     * @requirement estimate-request/REQ-42.1
     * @requirement estimate-request/REQ-42.6
     * @requirement estimate-request/REQ-42.7
     * @requirement estimate-request/REQ-10.1
     */
    it('営業担当者・工事担当者・作成者・全案件閲覧の権限の利用者は、一覧・直近・詳細・項目・見積依頼文・履歴・受領見積書を得られ、署名付きURLが発行される', async () => {
      for (const user of [sales, construction, creator, readAll]) {
        const list = await request(app)
          .get(`/api/projects/${target.projectId}/estimate-requests`)
          .set(...auth(user))
          .expect(200);
        const listedIds = list.body.data.map((r: { id: string }) => r.id);
        expect(listedIds).toContain(target.estimateRequestId);
        expect(listedIds).not.toContain(foreignRequestId);

        const latest = await request(app)
          .get(`/api/projects/${target.projectId}/estimate-requests/latest`)
          .set(...auth(user))
          .expect(200);
        expect(latest.body.totalCount).toBe(2);

        const detail = await request(app)
          .get(`/api/estimate-requests/${target.estimateRequestId}`)
          .set(...auth(user))
          .expect(200);
        expect(detail.body.id).toBe(target.estimateRequestId);

        // 二重マウントでも、経路の案件と見積依頼の案件が一致すれば従来どおり
        await request(app)
          .get(`/api/projects/${target.projectId}/estimate-requests/${target.estimateRequestId}`)
          .set(...auth(user))
          .expect(200);

        const items = await request(app)
          .get(`/api/estimate-requests/${target.estimateRequestId}/items-with-status`)
          .set(...auth(user))
          .expect(200);
        expect(items.body).toHaveLength(2);

        const text = await request(app)
          .get(`/api/estimate-requests/${target.estimateRequestId}/text`)
          .set(...auth(user))
          .expect(200);
        expect(text.body.recipient).toBe('er103-partner@example.com');

        await request(app)
          .get(`/api/estimate-requests/${target.estimateRequestId}/status-history`)
          .set(...auth(user))
          .expect(200);

        // Excel の経路は未実装（501）のまま。範囲内では従来どおりの応答が届く
        await request(app)
          .get(`/api/estimate-requests/${target.estimateRequestId}/excel`)
          .set(...auth(user))
          .expect(501);

        const quotations = await request(app)
          .get(`/api/estimate-requests/${target.estimateRequestId}/quotations`)
          .set(...auth(user))
          .expect(200);
        expect(quotations.body.map((q: { id: string }) => q.id)).toEqual([target.quotationId]);

        const quotation = await request(app)
          .get(`/api/quotations/${target.quotationId}`)
          .set(...auth(user))
          .expect(200);
        expect(quotation.body.id).toBe(target.quotationId);

        const preview = await request(app)
          .get(`/api/quotations/${target.quotationId}/preview`)
          .set(...auth(user))
          .expect(200);
        expect(preview.body.url, '受領見積書のファイルの署名付きURL').toBeTruthy();
      }
    });

    /**
     * @requirement estimate-request/REQ-42.1
     * @requirement estimate-request/REQ-10.2
     */
    it('関係者と全案件閲覧の権限の利用者は、見積依頼の作成・更新・項目の選択・ステータスの変更・削除と受領見積書の登録・更新・削除を行える', async () => {
      const created = await request(app)
        .post(`/api/projects/${target.projectId}/estimate-requests`)
        .set(...auth(construction))
        .send({
          name: `${MARK}-created`,
          tradingPartnerId,
          itemizedStatementId: target.itemizedStatementId,
        })
        .expect(201);
      const createdId = created.body.id as string;

      const updated = await request(app)
        .put(`/api/estimate-requests/${createdId}`)
        .set(...auth(creator))
        .send({ name: `${MARK}-renamed`, expectedUpdatedAt: created.body.updatedAt })
        .expect(200);
      expect(updated.body.name).toBe(`${MARK}-renamed`);

      const items = await request(app)
        .get(`/api/estimate-requests/${createdId}/items-with-status`)
        .set(...auth(sales))
        .expect(200);
      await request(app)
        .patch(`/api/estimate-requests/${createdId}/items`)
        .set(...auth(sales))
        .send({ items: [{ itemId: items.body[0].estimateRequestItemId, selected: true }] })
        .expect(204);

      await request(app)
        .patch(`/api/estimate-requests/${createdId}/status`)
        .set(...auth(readAll))
        .send({ status: 'REQUESTED' })
        .expect(200);

      const quotation = await request(app)
        .post(`/api/estimate-requests/${createdId}/quotations`)
        .set(...auth(construction))
        .field('name', `${MARK}-created-quotation`)
        .field('submittedAt', '2026-10-27T00:00:00.000Z')
        .field(
          'lineItems',
          JSON.stringify([{ name: '項目', sortOrder: 0, quantity: 1, unitPrice: 1000 }])
        )
        .expect(201);
      const quotationUpdated = await request(app)
        .put(`/api/quotations/${quotation.body.id}`)
        .set(...auth(creator))
        .field('name', `${MARK}-renamed-quotation`)
        .field('expectedUpdatedAt', quotation.body.updatedAt)
        .expect(200);
      await request(app)
        .delete(`/api/quotations/${quotation.body.id}`)
        .set(...auth(sales))
        .query({ updatedAt: quotationUpdated.body.updatedAt })
        .expect(204);

      const current = await prisma.estimateRequest.findUniqueOrThrow({ where: { id: createdId } });
      await request(app)
        .delete(`/api/estimate-requests/${createdId}`)
        .set(...auth(readAll))
        .query({ updatedAt: current.updatedAt.toISOString() })
        .expect(204);
    });

    /**
     * 解決関数は論理削除された見積依頼からも案件 ID を引く。範囲内の利用者には本体の 404
     * （見積依頼の不在の符号）がそのまま届き、範囲外の利用者には不在と同じ汎用の 404 が返る。
     *
     * @requirement estimate-request/REQ-42.1
     * @requirement estimate-request/REQ-42.2
     */
    it('論理削除された見積依頼は、範囲内の利用者には本体の 404、範囲外の利用者には汎用の 404 を返す', async () => {
      const deletedId = await createEstimateRequest(
        target.projectId,
        target.itemizedStatementId,
        `${MARK}-deleted`
      );
      await prisma.estimateRequest.update({
        where: { id: deletedId },
        data: { deletedAt: new Date() },
      });
      const inScope = await request(app)
        .get(`/api/estimate-requests/${deletedId}`)
        .set(...auth(sales))
        .expect(404);
      expect(inScope.body.code).toBe('ESTIMATE_REQUEST_NOT_FOUND');

      const outOfScope = await request(app)
        .get(`/api/estimate-requests/${deletedId}`)
        .set(...auth(outsider))
        .expect(404);
      expect(outOfScope.body.code).toBe('NOT_FOUND');
      expect(JSON.stringify(withoutInstance(outOfScope.body))).not.toContain(deletedId);
      await prisma.estimateRequest.delete({ where: { id: deletedId } });
    });

    /**
     * 論理削除された見積依頼の配下の受領見積書の詳細は、論理削除された受領見積書と同じ 404 を返す（14.9）。
     * 案件の受領見積書の一覧に出ないこととそろえる。見積依頼の削除の前は 200 で返ることも確かめる
     *
     * @requirement estimate-request/REQ-14.9
     */
    it('論理削除された見積依頼の配下の受領見積書の詳細は、論理削除された受領見積書と同じ 404 を返す', async () => {
      const parentId = await createEstimateRequest(
        target.projectId,
        target.itemizedStatementId,
        `${MARK}-deleted-parent`
      );
      const child = await prisma.receivedQuotation.create({
        data: {
          estimateRequestId: parentId,
          projectId: target.projectId,
          vendorName: `${MARK}-deleted-parent-vendor`,
          name: `${MARK}-deleted-parent-quotation`,
          submittedAt: new Date('2026-12-01'),
        },
        select: { id: true },
      });

      const before = await request(app)
        .get(`/api/quotations/${child.id}`)
        .set(...auth(sales))
        .expect(200);
      expect(before.body.id).toBe(child.id);

      await prisma.estimateRequest.update({
        where: { id: parentId },
        data: { deletedAt: new Date() },
      });

      const underDeleted = await request(app)
        .get(`/api/quotations/${child.id}`)
        .set(...auth(sales))
        .expect(404);
      // 比べる基: 同じ案件の論理削除された受領見積書（範囲内の不在の応答）
      const deletedSibling = await prisma.receivedQuotation.create({
        data: {
          estimateRequestId: target.estimateRequestId,
          projectId: target.projectId,
          vendorName: `${MARK}-deleted-sibling-vendor`,
          name: `${MARK}-deleted-sibling-quotation`,
          submittedAt: new Date('2026-12-01'),
          deletedAt: new Date(),
        },
        select: { id: true },
      });
      const deletedItself = await request(app)
        .get(`/api/quotations/${deletedSibling.id}`)
        .set(...auth(sales))
        .expect(404);
      expect(underDeleted.body.code).toBe('RECEIVED_QUOTATION_NOT_FOUND');
      expect(withoutInstance(underDeleted.body)).toEqual({
        ...withoutInstance(deletedItself.body),
        detail: `受領見積書が見つかりません: ${child.id}`,
        quotationId: child.id,
      });
      expect(underDeleted.body).not.toHaveProperty('lineItems');
    });

    /**
     * 論理削除された見積依頼の配下の受領見積書は、更新・論理削除・プレビューを論理削除された受領見積書と
     * 同じ 404 にし（14.10）、見積依頼ごとの一覧は存在しない見積依頼と同じ 404 にする（14.11）。
     * 削除の前は同じ要求が通ることも確かめる
     *
     * @requirement estimate-request/REQ-14.10
     * @requirement estimate-request/REQ-14.11
     */
    it('論理削除された見積依頼の配下は、更新・論理削除・プレビュー・一覧を 404 にし、データを変えない', async () => {
      const parentId = await createEstimateRequest(
        target.projectId,
        target.itemizedStatementId,
        `${MARK}-deleted-parent-write`
      );
      const child = await prisma.receivedQuotation.create({
        data: {
          estimateRequestId: parentId,
          projectId: target.projectId,
          vendorName: `${MARK}-deleted-parent-write-vendor`,
          name: `${MARK}-deleted-parent-write-quotation`,
          submittedAt: new Date('2026-12-01'),
          filePath: `quotations/${parentId}/child.pdf`,
          fileName: 'child.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 1024,
        },
        select: { id: true },
      });
      const list = `/api/estimate-requests/${parentId}/quotations`;

      const updated = await request(app)
        .put(`/api/quotations/${child.id}`)
        .set(...auth(sales))
        .field('expectedUpdatedAt', (await rowOf(child.id)).updatedAt.toISOString())
        .field('name', `${MARK}-renamed`)
        .expect(200);
      expect(updated.body.name).toBe(`${MARK}-renamed`);
      await request(app)
        .get(`/api/quotations/${child.id}/preview`)
        .set(...auth(sales))
        .expect(200);
      const listed = await request(app)
        .get(list)
        .set(...auth(sales))
        .expect(200);
      expect(listed.body).toHaveLength(1);

      await prisma.estimateRequest.update({
        where: { id: parentId },
        data: { deletedAt: new Date() },
      });
      const before = await rowOf(child.id);
      const auditBefore = await prisma.auditLog.count({ where: { targetId: child.id } });
      const stamp = before.updatedAt.toISOString();

      const responses = [
        await request(app)
          .put(`/api/quotations/${child.id}`)
          .set(...auth(sales))
          .field('expectedUpdatedAt', stamp)
          .field('name', `${MARK}-after-delete`),
        // 古い基準時刻でも競合（409）でなく不在とする
        await request(app)
          .put(`/api/quotations/${child.id}`)
          .set(...auth(sales))
          .field('expectedUpdatedAt', new Date(0).toISOString())
          .field('name', `${MARK}-after-delete`),
        await request(app)
          .delete(`/api/quotations/${child.id}`)
          .query({ updatedAt: stamp })
          .set(...auth(sales)),
        await request(app)
          .get(`/api/quotations/${child.id}/preview`)
          .set(...auth(sales)),
      ];
      for (const response of responses) {
        expect(response.status).toBe(404);
        expect(response.body.code).toBe('RECEIVED_QUOTATION_NOT_FOUND');
        expect(response.body).not.toHaveProperty('url');
      }
      expect(await rowOf(child.id)).toEqual(before);
      expect(await prisma.auditLog.count({ where: { targetId: child.id } })).toBe(auditBefore);

      const missingList = await request(app)
        .get(`/api/estimate-requests/${MISSING_ID}/quotations`)
        .set(...auth(sales))
        .expect(404);
      const deletedList = await request(app)
        .get(list)
        .set(...auth(sales))
        .expect(404);
      expect(withoutInstance(deletedList.body)).toEqual(withoutInstance(missingList.body));

      async function rowOf(id: string): Promise<{ updatedAt: Date; name: string }> {
        return prisma.receivedQuotation.findUniqueOrThrow({ where: { id } });
      }
    });
  });

  describe('他の見積依頼での選択状態（42.6）', () => {
    /**
     * @requirement estimate-request/REQ-42.6
     */
    it('他の見積依頼での選択状態には、閲覧範囲内の案件の見積依頼だけが載り、範囲外の見積依頼の名前・取引先は返らない', async () => {
      const forSales = await request(app)
        .get(`/api/estimate-requests/${target.estimateRequestId}/items-with-status`)
        .set(...auth(sales))
        .expect(200);
      for (const item of forSales.body as Array<{
        otherRequests: Array<{ estimateRequestId: string }>;
      }>) {
        expect(item.otherRequests.map((r) => r.estimateRequestId)).toEqual([siblingRequestId]);
      }
      expect(JSON.stringify(forSales.body)).not.toContain(`${MARK}-foreign-request`);
      expect(JSON.stringify(forSales.body)).not.toContain(foreignRequestId);

      // 全案件閲覧の権限の利用者には、別の案件の見積依頼も従来どおり載る
      const forReadAll = await request(app)
        .get(`/api/estimate-requests/${target.estimateRequestId}/items-with-status`)
        .set(...auth(readAll))
        .expect(200);
      for (const item of forReadAll.body as Array<{
        otherRequests: Array<{ estimateRequestId: string }>;
      }>) {
        expect(item.otherRequests.map((r) => r.estimateRequestId).sort()).toEqual(
          [siblingRequestId, foreignRequestId].sort()
        );
      }
    });
  });

  describe('範囲外の ID 指定（42.2・42.3・42.5・42.6・42.7）', () => {
    /**
     * @requirement estimate-request/REQ-42.2
     * @requirement estimate-request/REQ-42.3
     * @requirement estimate-request/REQ-42.6
     * @requirement estimate-request/REQ-42.7
     * @requirement estimate-request/REQ-10.3
     */
    it('担当外の利用者の読み取りは、存在しない ID と同じ 404 の本文になり、署名付きURLも案件 ID も返らない', async () => {
      const readPaths: Array<[string, string]> = [
        [
          `/api/projects/${target.projectId}/estimate-requests`,
          `/api/projects/${MISSING_ID}/estimate-requests`,
        ],
        [
          `/api/projects/${target.projectId}/estimate-requests/latest`,
          `/api/projects/${MISSING_ID}/estimate-requests/latest`,
        ],
        [
          `/api/estimate-requests/${target.estimateRequestId}`,
          `/api/estimate-requests/${MISSING_ID}`,
        ],
        [
          `/api/projects/${target.projectId}/estimate-requests/${target.estimateRequestId}`,
          `/api/projects/${target.projectId}/estimate-requests/${MISSING_ID}`,
        ],
        [
          `/api/estimate-requests/${target.estimateRequestId}/items-with-status`,
          `/api/estimate-requests/${MISSING_ID}/items-with-status`,
        ],
        [
          `/api/estimate-requests/${target.estimateRequestId}/text`,
          `/api/estimate-requests/${MISSING_ID}/text`,
        ],
        [
          `/api/estimate-requests/${target.estimateRequestId}/excel`,
          `/api/estimate-requests/${MISSING_ID}/excel`,
        ],
        [
          `/api/estimate-requests/${target.estimateRequestId}/status-history`,
          `/api/estimate-requests/${MISSING_ID}/status-history`,
        ],
        [
          `/api/estimate-requests/${target.estimateRequestId}/quotations`,
          `/api/estimate-requests/${MISSING_ID}/quotations`,
        ],
        [`/api/quotations/${target.quotationId}`, `/api/quotations/${MISSING_ID}`],
        [`/api/quotations/${target.quotationId}/preview`, `/api/quotations/${MISSING_ID}/preview`],
      ];

      for (const [outOfScopePath, missingPath] of readPaths) {
        const missing = await request(app)
          .get(missingPath)
          .set(...auth(outsider))
          .expect(404);
        const outOfScope = await request(app)
          .get(outOfScopePath)
          .set(...auth(outsider))
          .expect(404);

        expect(outOfScope.body.code, outOfScopePath).toBe('NOT_FOUND');
        expect(withoutInstance(outOfScope.body), outOfScopePath).toEqual(
          withoutInstance(missing.body)
        );
        const exposed = JSON.stringify(withoutInstance(outOfScope.body));
        expect(exposed, outOfScopePath).not.toContain(target.projectId);
        expect(exposed, outOfScopePath).not.toContain(target.estimateRequestId);
        expect(exposed, outOfScopePath).not.toContain(target.quotationId);
        expect(outOfScope.body.url, outOfScopePath).toBeUndefined();
      }
    });

    /**
     * @requirement estimate-request/REQ-42.2
     * @requirement estimate-request/REQ-42.3
     * @requirement estimate-request/REQ-42.5
     * @requirement estimate-request/REQ-10.4
     */
    it('担当外の利用者の作成・更新・項目の選択の保存・ステータスの変更・削除は、存在しない ID と同じ 404 の本文になり、データベースを変えない', async () => {
      const before = await snapshot(target);
      const estimateRequest = await prisma.estimateRequest.findUniqueOrThrow({
        where: { id: target.estimateRequestId },
      });
      const quotation = await prisma.receivedQuotation.findUniqueOrThrow({
        where: { id: target.quotationId },
      });
      const requestItem = await prisma.estimateRequestItem.findFirstOrThrow({
        where: { estimateRequestId: target.estimateRequestId },
      });

      type Ids = { project: string; request: string; quotation: string };
      type Call = (id: Ids) => request.Test;
      const writes: Array<[string, Call]> = [
        [
          'POST estimate-requests',
          (id) =>
            request(app)
              .post(`/api/projects/${id.project}/estimate-requests`)
              .send({ name: `${MARK}-intrusion`, tradingPartnerId }),
        ],
        [
          'PUT estimate-requests/:id',
          (id) =>
            request(app)
              .put(`/api/estimate-requests/${id.request}`)
              .send({
                name: `${MARK}-intrusion`,
                expectedUpdatedAt: estimateRequest.updatedAt.toISOString(),
              }),
        ],
        [
          'PATCH estimate-requests/:id/items',
          (id) =>
            request(app)
              .patch(`/api/estimate-requests/${id.request}/items`)
              .send({ items: [{ itemId: requestItem.id, selected: false }] }),
        ],
        [
          'PATCH estimate-requests/:id/status',
          (id) =>
            request(app)
              .patch(`/api/estimate-requests/${id.request}/status`)
              .send({ status: 'REQUESTED' }),
        ],
        [
          'POST estimate-requests/:id/quotations',
          (id) =>
            request(app)
              .post(`/api/estimate-requests/${id.request}/quotations`)
              .field('name', `${MARK}-intrusion`)
              .field('submittedAt', '2026-10-27T00:00:00.000Z')
              .field(
                'lineItems',
                JSON.stringify([{ name: '項目', sortOrder: 0, quantity: 1, unitPrice: 1 }])
              ),
        ],
        [
          'PUT quotations/:id',
          (id) =>
            request(app)
              .put(`/api/quotations/${id.quotation}`)
              .field('name', `${MARK}-intrusion`)
              .field('expectedUpdatedAt', quotation.updatedAt.toISOString())
              .attach('file', Buffer.from('%PDF-1.4 intrusion'), {
                filename: 'intrusion.pdf',
                contentType: 'application/pdf',
              }),
        ],
        [
          'DELETE quotations/:id',
          (id) =>
            request(app)
              .delete(`/api/quotations/${id.quotation}`)
              .query({ updatedAt: quotation.updatedAt.toISOString() }),
        ],
        // 受領見積書の削除も範囲の判定がクエリの検証より先（判定の順序: 権限 → ID → 案件の範囲 → クエリの
        // 検証）。基準時刻の無い削除も 400 でなく、存在しない ID と同じ 404（2026-10-31 の是正）
        [
          'DELETE quotations/:id（基準時刻なし）',
          (id) => request(app).delete(`/api/quotations/${id.quotation}`),
        ],
        [
          'DELETE estimate-requests/:id',
          (id) =>
            request(app)
              .delete(`/api/estimate-requests/${id.request}`)
              .query({ updatedAt: estimateRequest.updatedAt.toISOString() }),
        ],
        // 範囲の判定はクエリの検証より先（判定の順序: 権限 → ID → 案件の範囲 → クエリの検証）。
        // 基準時刻の無い削除も 400 でなく、存在しない ID と同じ 404（2026-10-31 の是正）
        [
          'DELETE estimate-requests/:id（基準時刻なし）',
          (id) => request(app).delete(`/api/estimate-requests/${id.request}`),
        ],
      ];

      for (const [label, call] of writes) {
        const missing = await call({
          project: MISSING_ID,
          request: MISSING_ID,
          quotation: MISSING_ID,
        })
          .set(...auth(outsider))
          .expect(404);
        const outOfScope = await call({
          project: target.projectId,
          request: target.estimateRequestId,
          quotation: target.quotationId,
        })
          .set(...auth(outsider))
          .expect(404);
        expect(outOfScope.body.code, label).toBe('NOT_FOUND');
        expect(withoutInstance(outOfScope.body), label).toEqual(withoutInstance(missing.body));
        expect(JSON.stringify(withoutInstance(outOfScope.body)), label).not.toContain(
          target.projectId
        );
      }

      expect(await snapshot(target)).toEqual(before);
    });

    /**
     * @requirement estimate-request/REQ-42.2
     */
    it('範囲外のアクセスは PROJECT_SCOPE_DENIED として記録される', async () => {
      await request(app)
        .get(`/api/quotations/${target.quotationId}`)
        .set(...auth(outsider))
        .expect(404);

      const denied = await prisma.auditLog.findMany({
        where: { action: 'PROJECT_SCOPE_DENIED', actorId: outsider.id },
      });
      expect(denied.length).toBeGreaterThan(0);
      expect(denied.every((log) => log.targetId === target.projectId)).toBe(true);
    });

    /**
     * @requirement estimate-request/REQ-10.3
     * @requirement estimate-request/REQ-10.4
     */
    it('閲覧範囲内でも権限を持たない利用者には、範囲の判定より先に権限なしの 403 を返す', async () => {
      const paths = [
        `/api/projects/${target.projectId}/estimate-requests`,
        `/api/estimate-requests/${target.estimateRequestId}`,
        `/api/estimate-requests/${MISSING_ID}`,
        `/api/quotations/${target.quotationId}/preview`,
        `/api/estimate-requests/${target.estimateRequestId}/status-history`,
      ];
      for (const path of paths) {
        const response = await request(app)
          .get(path)
          .set(...auth(noPermission))
          .expect(403);
        expect(response.body.code, path).not.toBe('NOT_FOUND');
      }
    });
  });

  describe('作成の要求が指す内訳書と二重マウントの経路（42.2・42.4）', () => {
    /**
     * @requirement estimate-request/REQ-42.4
     * @requirement estimate-request/REQ-42.3
     */
    it('作成の要求が範囲外の案件の内訳書を指すと、存在しない内訳書と同じ 404 になり、見積依頼を作成しない', async () => {
      const beforeTarget = await snapshot(target);
      const beforeOther = await snapshot(other);

      const missingBefore = await deniedCount(sales);
      const missing = await request(app)
        .post(`/api/projects/${target.projectId}/estimate-requests`)
        .set(...auth(sales))
        .send({ name: `${MARK}-cross`, tradingPartnerId, itemizedStatementId: MISSING_ID })
        .expect(404);
      expect((await deniedCount(sales)) - missingBefore, '内訳書の不在は記録しない').toBe(0);
      const foreignBefore = await deniedCount(sales);
      const foreignTargetBefore = await deniedCount(sales, other.projectId);
      const foreign = await request(app)
        .post(`/api/projects/${target.projectId}/estimate-requests`)
        .set(...auth(sales))
        .send({
          name: `${MARK}-cross`,
          tradingPartnerId,
          itemizedStatementId: other.itemizedStatementId,
        })
        .expect(404);
      expect(foreign.body.code).toBe('NOT_FOUND');
      expect(withoutInstance(foreign.body)).toEqual(withoutInstance(missing.body));
      const exposed = JSON.stringify(withoutInstance(foreign.body));
      expect(exposed).not.toContain(other.projectId);
      expect(exposed).not.toContain(other.itemizedStatementId);
      // 範囲外の内訳書は内訳書の案件を対象に 1 件だけ記録する（42.4・42.10）
      expect((await deniedCount(sales)) - foreignBefore, '記録は 1 件だけ増える').toBe(1);
      expect(
        (await deniedCount(sales, other.projectId)) - foreignTargetBefore,
        '記録の対象は内訳書の実際の案件'
      ).toBe(1);

      expect(await snapshot(target)).toEqual(beforeTarget);
      expect(await snapshot(other)).toEqual(beforeOther);
    });

    /**
     * 範囲内の他のプロジェクトの内訳書を指す作成は、存在しない内訳書と同じ 404 で拒否し、
     * 見積依頼を作成せず記録もしない（estimate-request タスク104.1）。全案件閲覧の権限の利用者には
     * target と other の両方が範囲内である。
     *
     * @requirement estimate-request/REQ-42.10
     * @requirement estimate-request/REQ-51.1
     * @requirement estimate-request/REQ-51.2
     */
    it('作成の要求が範囲内の他のプロジェクトの内訳書を指すと、存在しない内訳書と同じ 404 になり、見積依頼を作成せず記録もしない', async () => {
      const beforeTarget = await snapshot(target);
      const beforeOther = await snapshot(other);
      const path = `/api/projects/${target.projectId}/estimate-requests`;

      const missing = await request(app)
        .post(path)
        .set(...auth(readAll))
        .send({ name: `${MARK}-sibling-cross`, tradingPartnerId, itemizedStatementId: MISSING_ID })
        .expect(404);
      const deniedBefore = await deniedCount(readAll);
      const sibling = await request(app)
        .post(path)
        .set(...auth(readAll))
        .send({
          name: `${MARK}-sibling-cross`,
          tradingPartnerId,
          itemizedStatementId: other.itemizedStatementId,
        })
        .expect(404);
      expect(sibling.body.code).toBe('NOT_FOUND');
      expect(withoutInstance(sibling.body)).toEqual(withoutInstance(missing.body));
      expect(JSON.stringify(withoutInstance(sibling.body))).not.toContain(
        other.itemizedStatementId
      );
      expect((await deniedCount(readAll)) - deniedBefore, '範囲内の食い違いは記録しない').toBe(0);
      expect(
        await prisma.estimateRequest.count({ where: { name: `${MARK}-sibling-cross` } }),
        '見積依頼を作成しない'
      ).toBe(0);

      expect(await snapshot(target)).toEqual(beforeTarget);
      expect(await snapshot(other)).toEqual(beforeOther);

      // 同じプロジェクトの内訳書を指す作成は従来どおり通る
      const created = await request(app)
        .post(path)
        .set(...auth(readAll))
        .send({
          name: `${MARK}-same-project`,
          tradingPartnerId,
          itemizedStatementId: target.itemizedStatementId,
        })
        .expect(201);
      const stored = await prisma.estimateRequest.findUniqueOrThrow({
        where: { id: created.body.id as string },
        select: { projectId: true, itemizedStatementId: true },
      });
      expect(stored).toEqual({
        projectId: target.projectId,
        itemizedStatementId: target.itemizedStatementId,
      });
    });

    /**
     * 同じプロジェクトの論理削除された内訳書を指す作成は、存在しない内訳書と同じ応答（状態コードと
     * 本文）で拒み、見積依頼を作成せず記録もしない（design.md の D17）
     *
     * @requirement estimate-request/REQ-51.4
     */
    it('作成の要求が同じプロジェクトの論理削除された内訳書を指すと、存在しない内訳書と同じ本文の 404 になり、見積依頼を作成せず記録もしない', async () => {
      const deletedStatementId = await createItemizedStatement(target.projectId, 'deleted');
      await prisma.itemizedStatement.update({
        where: { id: deletedStatementId },
        data: { deletedAt: new Date() },
      });
      const beforeTarget = await snapshot(target);
      const path = `/api/projects/${target.projectId}/estimate-requests`;

      const missing = await request(app)
        .post(path)
        .set(...auth(sales))
        .send({
          name: `${MARK}-deleted-statement`,
          tradingPartnerId,
          itemizedStatementId: MISSING_ID,
        })
        .expect(404);
      const deniedBefore = await deniedCount(sales);
      const deleted = await request(app)
        .post(path)
        .set(...auth(sales))
        .send({
          name: `${MARK}-deleted-statement`,
          tradingPartnerId,
          itemizedStatementId: deletedStatementId,
        })
        .expect(404);

      expect(deleted.body.code).toBe('NOT_FOUND');
      expect(withoutInstance(deleted.body)).toEqual(withoutInstance(missing.body));
      expect(JSON.stringify(deleted.body)).not.toContain(deletedStatementId);
      expect((await deniedCount(sales)) - deniedBefore, '範囲内の論理削除は記録しない').toBe(0);
      expect(
        await prisma.estimateRequest.count({ where: { name: `${MARK}-deleted-statement` } }),
        '見積依頼を作成しない'
      ).toBe(0);
      expect(await snapshot(target)).toEqual(beforeTarget);
    });

    /**
     * 編集の要求に宛先と内訳書が含まれていても変えず、名前だけを変える（宛先と内訳書は作成の後に
     * 変えない）。全案件閲覧の権限の利用者には別の内訳書も範囲内である
     *
     * @requirement estimate-request/REQ-9.7
     */
    it('編集の要求に別の取引先と別の内訳書が含まれていても、名前だけが変わり宛先と内訳書は変わらない', async () => {
      const otherPartner = await prisma.tradingPartner.create({
        data: {
          name: `${MARK}-partner-2`,
          nameKana: 'テストキョウリョクギョウシャニ',
          address: '東京都千代田区1-1-2',
          email: 'er103-partner-2@example.com',
          types: { create: [{ type: 'SUBCONTRACTOR' }] },
        },
        select: { id: true },
      });
      const created = await request(app)
        .post(`/api/projects/${target.projectId}/estimate-requests`)
        .set(...auth(readAll))
        .send({
          name: `${MARK}-fixed-references`,
          tradingPartnerId,
          itemizedStatementId: target.itemizedStatementId,
        })
        .expect(201);
      const createdId = created.body.id as string;

      const updated = await request(app)
        .put(`/api/estimate-requests/${createdId}`)
        .set(...auth(readAll))
        .send({
          name: `${MARK}-fixed-references-renamed`,
          tradingPartnerId: otherPartner.id,
          itemizedStatementId: other.itemizedStatementId,
          expectedUpdatedAt: created.body.updatedAt,
        })
        .expect(200);

      expect(updated.body.name).toBe(`${MARK}-fixed-references-renamed`);
      const stored = await prisma.estimateRequest.findUniqueOrThrow({
        where: { id: createdId },
        select: { name: true, tradingPartnerId: true, itemizedStatementId: true },
      });
      expect(stored).toEqual({
        name: `${MARK}-fixed-references-renamed`,
        tradingPartnerId,
        itemizedStatementId: target.itemizedStatementId,
      });
    });

    /**
     * @requirement estimate-request/REQ-42.2
     */
    it('二重マウントの経路で、経路の案件と見積依頼の案件が食い違うと見積依頼の不在と同じ 404 にする', async () => {
      const missing = await request(app)
        .get(`/api/projects/${other.projectId}/estimate-requests/${MISSING_ID}`)
        .set(...auth(readAll))
        .expect(404);
      const mismatched = await request(app)
        .get(`/api/projects/${other.projectId}/estimate-requests/${target.estimateRequestId}`)
        .set(...auth(readAll))
        .expect(404);
      expect(mismatched.body.code).toBe('NOT_FOUND');
      expect(withoutInstance(mismatched.body)).toEqual(withoutInstance(missing.body));
    });

    /**
     * 応答は不在と同じ 404 のまま、見積依頼の実際の案件が範囲外なら範囲外の拒否として記録する
     * （estimate-request タスク104.2。user-authentication の要件39.8 の本機能への適用）。
     * 不在の見積依頼と、範囲内の他の案件の見積依頼（経路の誤り）は記録しない。
     *
     * @requirement estimate-request/REQ-42.11
     */
    it('二重マウントの経路で、範囲外の案件の見積依頼を範囲内の案件の経路で指すと、不在と同じ 404 になり、見積依頼の案件を対象に記録が 1 件増え、データを変えない', async () => {
      const beforeTarget = await snapshot(target);
      const beforeOther = await snapshot(other);
      const nested = `/api/projects/${target.projectId}/estimate-requests`;

      // 不在の見積依頼: 404 で記録しない
      const missingBefore = await deniedCount(sales);
      const missing = await request(app)
        .get(`${nested}/${MISSING_ID}`)
        .set(...auth(sales))
        .expect(404);
      expect((await deniedCount(sales)) - missingBefore, '不在の見積依頼は記録しない').toBe(0);

      // 範囲内の他の案件の見積依頼（経路の誤り。全案件閲覧の権限の利用者には other も範囲内）: 記録しない
      const misroutedBefore = await deniedCount(readAll);
      const misrouted = await request(app)
        .get(`${nested}/${other.estimateRequestId}`)
        .set(...auth(readAll))
        .expect(404);
      expect(withoutInstance(misrouted.body)).toEqual(withoutInstance(missing.body));
      expect((await deniedCount(readAll)) - misroutedBefore, '範囲内の食い違いは記録しない').toBe(
        0
      );

      // 範囲外の案件の見積依頼を、範囲内の案件の経路で読む・削除する: 要求ごとに 1 件、見積依頼の案件を対象に記録する
      const calls: Array<[string, () => request.Test]> = [
        ['GET', () => request(app).get(`${nested}/${other.estimateRequestId}`)],
        ['DELETE', () => request(app).delete(`${nested}/${other.estimateRequestId}`)],
      ];
      for (const [label, call] of calls) {
        const allBefore = await deniedCount(sales);
        const foreignBefore = await deniedCount(sales, other.projectId);
        const response = await call()
          .set(...auth(sales))
          .expect(404);
        expect(response.body.code, label).toBe('NOT_FOUND');
        expect(withoutInstance(response.body), `${label}: 見積依頼の不在と同じ本文`).toEqual(
          withoutInstance(missing.body)
        );
        expect(JSON.stringify(withoutInstance(response.body)), label).not.toContain(
          other.projectId
        );
        expect((await deniedCount(sales)) - allBefore, `${label}: 記録は 1 件だけ増える`).toBe(1);
        expect(
          (await deniedCount(sales, other.projectId)) - foreignBefore,
          `${label}: 記録の対象は見積依頼の実際の案件`
        ).toBe(1);
      }

      expect(await snapshot(target)).toEqual(beforeTarget);
      expect(await snapshot(other)).toEqual(beforeOther);
    });

    /**
     * 見積依頼の論理削除は区別しない（design.md の 42.11 の決定）。範囲外の案件の論理削除済みの
     * 見積依頼を範囲内の案件の経路で指しても、不在と同じ 404 で見積依頼の案件を対象に記録する。
     *
     * @requirement estimate-request/REQ-42.11
     */
    it('二重マウントの経路で、範囲外の案件の論理削除済みの見積依頼を範囲内の案件の経路で指しても、不在と同じ 404 になり、見積依頼の案件を対象に記録が 1 件増え、データを変えない', async () => {
      const deletedRequestId = await createEstimateRequest(
        other.projectId,
        other.itemizedStatementId,
        `${MARK}-deleted-foreign-request`
      );
      await prisma.estimateRequest.update({
        where: { id: deletedRequestId },
        data: { deletedAt: new Date() },
      });
      const beforeTarget = await snapshot(target);
      const beforeOther = await snapshot(other);
      const nested = `/api/projects/${target.projectId}/estimate-requests`;

      const missing = await request(app)
        .get(`${nested}/${MISSING_ID}`)
        .set(...auth(sales))
        .expect(404);

      const allBefore = await deniedCount(sales);
      const foreignBefore = await deniedCount(sales, other.projectId);
      const response = await request(app)
        .get(`${nested}/${deletedRequestId}`)
        .set(...auth(sales))
        .expect(404);
      expect(response.body.code).toBe('NOT_FOUND');
      expect(withoutInstance(response.body), '見積依頼の不在と同じ本文').toEqual(
        withoutInstance(missing.body)
      );
      expect((await deniedCount(sales)) - allBefore, '記録は 1 件だけ増える').toBe(1);
      expect(
        (await deniedCount(sales, other.projectId)) - foreignBefore,
        '記録の対象は見積依頼の実際の案件'
      ).toBe(1);

      expect(await snapshot(target)).toEqual(beforeTarget);
      expect(await snapshot(other)).toEqual(beforeOther);
    });
  });

  describe('見積依頼の配下の受領見積書の経路の食い違い（42.12）', () => {
    /** 受領見積書を DB で作る（ファイルの実体は置かない） */
    async function createQuotation(
      estimateRequestId: string,
      label: string,
      deletedAt: Date | null = null
    ): Promise<{ id: string; updatedAt: Date }> {
      const { projectId } = await prisma.estimateRequest.findUniqueOrThrow({
        where: { id: estimateRequestId },
        select: { projectId: true },
      });
      return prisma.receivedQuotation.create({
        data: {
          estimateRequestId,
          projectId,
          vendorName: `${MARK}-${label}-vendor`,
          name: `${MARK}-${label}-quotation`,
          submittedAt: new Date('2026-10-01'),
          filePath: `quotations/${estimateRequestId}/${label}.pdf`,
          fileName: `${label}.pdf`,
          fileMimeType: 'application/pdf',
          fileSize: 1024,
          deletedAt,
        },
        select: { id: true, updatedAt: true },
      });
    }

    type QuotationCall = (base: string, quotation: { id: string; updatedAt: Date }) => request.Test;
    /** 見積依頼の配下の /:quotationId の四つの経路（詳細の取得・更新・論理的な取り除き・プレビュー） */
    const nestedCalls: Array<[string, QuotationCall]> = [
      ['GET', (base, q) => request(app).get(`${base}/${q.id}`)],
      [
        'PUT',
        (base, q) =>
          request(app)
            .put(`${base}/${q.id}`)
            .field('name', `${MARK}-misrouted`)
            .field('expectedUpdatedAt', q.updatedAt.toISOString())
            .attach('file', Buffer.from('%PDF-1.4 misrouted'), {
              filename: 'misrouted.pdf',
              contentType: 'application/pdf',
            }),
      ],
      [
        'DELETE',
        (base, q) =>
          request(app).delete(`${base}/${q.id}`).query({ updatedAt: q.updatedAt.toISOString() }),
      ],
      ['GET preview', (base, q) => request(app).get(`${base}/${q.id}/preview`)],
    ];

    /**
     * 経路で指定した見積依頼に属さない受領見積書は、範囲内なら記録なしの、範囲外なら受領見積書の
     * 案件を対象に記録 1 件の、いずれも不在と同じ汎用の 404 になる（タスク106.1。user-authentication の
     * 要件39.8 とその 2026-10-30 の改訂〔論理削除済みの対象も実際の案件で記録する〕の本機能への適用）
     *
     * @requirement estimate-request/REQ-42.12
     * @requirement user-authentication/REQ-39.8
     */
    it('見積依頼の配下の経路で、同じ案件の別の見積依頼の受領見積書を指すと不在と同じ 404 になり、データとストレージを変えず記録もしない', async () => {
      const siblingQuotation = await createQuotation(siblingRequestId, 'sibling');
      const base = `/api/estimate-requests/${target.estimateRequestId}/quotations`;
      const beforeTarget = await snapshot(target);
      const beforeFiles = storedQuotationFiles([target.estimateRequestId, siblingRequestId]);

      for (const [label, call] of nestedCalls) {
        const missing = await call(base, { id: MISSING_ID, updatedAt: siblingQuotation.updatedAt })
          .set(...auth(sales))
          .expect(404);
        const recordsBefore = await deniedCount(sales);
        const misrouted = await call(base, siblingQuotation)
          .set(...auth(sales))
          .expect(404);
        expect(misrouted.body.code, label).toBe('NOT_FOUND');
        expect(withoutInstance(misrouted.body), `${label}: 受領見積書の不在と同じ本文`).toEqual(
          withoutInstance(missing.body)
        );
        const exposed = JSON.stringify(withoutInstance(misrouted.body));
        expect(exposed, label).not.toContain(siblingQuotation.id);
        expect(exposed, label).not.toContain(target.projectId);
        expect(misrouted.body.url, `${label}: 署名付きURLを返さない`).toBeUndefined();
        expect((await deniedCount(sales)) - recordsBefore, `${label}: 範囲内は記録しない`).toBe(0);
      }

      // 存在しない見積依頼の ID を経路に置いても、受領見積書はそれに属さないので同じ 404（記録しない）
      const recordsBefore = await deniedCount(sales);
      const missingRequest = await request(app)
        .get(`/api/estimate-requests/${MISSING_ID}/quotations/${target.quotationId}`)
        .set(...auth(sales))
        .expect(404);
      expect(missingRequest.body.code).toBe('NOT_FOUND');
      expect((await deniedCount(sales)) - recordsBefore).toBe(0);

      expect(await snapshot(target)).toEqual(beforeTarget);
      expect(storedQuotationFiles([target.estimateRequestId, siblingRequestId])).toEqual(
        beforeFiles
      );
    });

    /**
     * @requirement estimate-request/REQ-42.12
     * @requirement user-authentication/REQ-39.8
     */
    it('見積依頼の配下の経路で、範囲外の案件の受領見積書（論理削除済みを含む）を指すと不在と同じ 404 になり、受領見積書の案件を対象に記録が 1 件増え、データとストレージを変えない', async () => {
      const deletedForeign = await createQuotation(
        other.estimateRequestId,
        'deleted-foreign',
        new Date()
      );
      const otherQuotation = await prisma.receivedQuotation.findUniqueOrThrow({
        where: { id: other.quotationId },
        select: { id: true, updatedAt: true },
      });
      const base = `/api/estimate-requests/${target.estimateRequestId}/quotations`;
      const beforeTarget = await snapshot(target);
      const beforeOther = await snapshot(other);
      const beforeFiles = storedQuotationFiles([target.estimateRequestId, other.estimateRequestId]);

      for (const [label, call] of nestedCalls) {
        for (const [kind, quotation] of [
          ['範囲外', otherQuotation],
          ['範囲外の論理削除済み', deletedForeign],
        ] as const) {
          const missing = await call(base, { id: MISSING_ID, updatedAt: quotation.updatedAt })
            .set(...auth(sales))
            .expect(404);
          const allBefore = await deniedCount(sales);
          const foreignBefore = await deniedCount(sales, other.projectId);
          const response = await call(base, quotation)
            .set(...auth(sales))
            .expect(404);
          const name = `${label} ${kind}`;
          expect(response.body.code, name).toBe('NOT_FOUND');
          expect(withoutInstance(response.body), `${name}: 受領見積書の不在と同じ本文`).toEqual(
            withoutInstance(missing.body)
          );
          expect(JSON.stringify(withoutInstance(response.body)), name).not.toContain(
            other.projectId
          );
          expect(response.body.url, `${name}: 署名付きURLを返さない`).toBeUndefined();
          expect((await deniedCount(sales)) - allBefore, `${name}: 記録は 1 件だけ増える`).toBe(1);
          expect(
            (await deniedCount(sales, other.projectId)) - foreignBefore,
            `${name}: 記録の対象は受領見積書の実際の案件`
          ).toBe(1);
        }
      }

      expect(await snapshot(target)).toEqual(beforeTarget);
      expect(await snapshot(other)).toEqual(beforeOther);
      expect(storedQuotationFiles([target.estimateRequestId, other.estimateRequestId])).toEqual(
        beforeFiles
      );
    });

    /**
     * @requirement estimate-request/REQ-42.12
     */
    it('見積依頼の配下の経路で属する受領見積書と、/api/quotations の経路は従来どおり通る', async () => {
      const base = `/api/estimate-requests/${target.estimateRequestId}/quotations`;
      const detail = await request(app)
        .get(`${base}/${target.quotationId}`)
        .set(...auth(sales))
        .expect(200);
      expect(detail.body.id).toBe(target.quotationId);
      const preview = await request(app)
        .get(`${base}/${target.quotationId}/preview`)
        .set(...auth(sales))
        .expect(200);
      expect(preview.body.url, '受領見積書のファイルの署名付きURL').toBeTruthy();

      const own = await createQuotation(target.estimateRequestId, 'own');
      const updated = await request(app)
        .put(`${base}/${own.id}`)
        .set(...auth(sales))
        .field('name', `${MARK}-own-renamed`)
        .field('expectedUpdatedAt', own.updatedAt.toISOString())
        .expect(200);
      expect(updated.body.name).toBe(`${MARK}-own-renamed`);
      await request(app)
        .delete(`${base}/${own.id}`)
        .set(...auth(sales))
        .query({ updatedAt: updated.body.updatedAt })
        .expect(204);
      const removed = await prisma.receivedQuotation.findUniqueOrThrow({ where: { id: own.id } });
      expect(removed.deletedAt).not.toBeNull();

      // 見積依頼の ID を持たない経路は、範囲内の別の見積依頼の受領見積書もそのまま読める
      const siblingQuotation = await createQuotation(siblingRequestId, 'sibling-flat');
      const flat = await request(app)
        .get(`/api/quotations/${siblingQuotation.id}`)
        .set(...auth(sales))
        .expect(200);
      expect(flat.body.id).toBe(siblingQuotation.id);
      await request(app)
        .get(`/api/quotations/${siblingQuotation.id}/preview`)
        .set(...auth(sales))
        .expect(200);
    });
  });
  /**
   * 見積依頼に紐づかない受領見積書（案件の文脈）の閲覧範囲・不在の扱い・一覧の既定（タスク113.1）。
   * 案件の配下の登録の経路はタスク114.1 で足すため、受領見積書は本番のサービスで作る
   */
  describe('案件の文脈の受領見積書（43.12・43.14、タスク113.1）', () => {
    let projectQuotationId: string;
    let orphanQuotationId: string;
    let service: ReceivedQuotationService;

    beforeAll(async () => {
      const storageProvider = getStorageProvider();
      expect(storageProvider, '前提: ストレージが構成されている').toBeTruthy();
      service = new ReceivedQuotationService({
        prisma,
        storageProvider: storageProvider!,
        auditLogService: new AuditLogService({ prisma }),
      });
      const { quotation: created } = await service.create(
        { kind: 'project', projectId: target.projectId },
        {
          origin: { kind: 'screen' },
          name: `${MARK}-project-context`,
          vendorName: `${MARK}-own-vendor`,
          submittedAt: new Date('2026-11-01'),
          file: {
            buffer: Buffer.from('%PDF-1.4 project context'),
            originalName: 'project-context.pdf',
            mimeType: 'application/pdf',
            size: 24,
          },
        },
        sales.id
      );
      projectQuotationId = created.id;
      // 案件の無い受領見積書（unit-price-ledger の取り込みが作る過去の見積カードの形）
      const orphan = await prisma.receivedQuotation.create({
        data: {
          vendorName: `${MARK}-card-vendor`,
          name: `${MARK}-orphan-card`,
          submittedAt: new Date('2026-11-01'),
          filePath: `quotations/cards/${MARK}/orphan.pdf`,
          fileName: 'orphan.pdf',
          fileMimeType: 'application/pdf',
          fileSize: 10,
        },
        select: { id: true },
      });
      orphanQuotationId = orphan.id;
    });

    /**
     * @requirement estimate-request/REQ-43.7
     */
    it('案件の文脈で作った受領見積書は見積依頼を持たずに案件に属し、ファイルは案件の格納先に置かれる（D1・D3）', async () => {
      const row = await prisma.receivedQuotation.findUniqueOrThrow({
        where: { id: projectQuotationId },
      });
      expect(row.estimateRequestId).toBeNull();
      expect(row.projectId).toBe(target.projectId);
      expect(row.vendorName).toBe(`${MARK}-own-vendor`);
      expect(row.filePath).toBe(
        `quotations/projects/${target.projectId}/${projectQuotationId}/project-context.pdf`
      );
      const root = process.env.LOCAL_STORAGE_PATH;
      expect(root, '前提: ローカルストレージのパス').toBeTruthy();
      expect(fs.existsSync(path.join(root ?? '', row.filePath ?? ''))).toBe(true);
    });

    /**
     * @requirement estimate-request/REQ-43.12
     */
    it('範囲内の利用者は案件の文脈の受領見積書の詳細とプレビューを得られ、範囲外の利用者には存在しない ID と同じ 404 になり記録される', async () => {
      for (const user of [sales, construction, creator, readAll]) {
        const detail = await request(app)
          .get(`/api/quotations/${projectQuotationId}`)
          .set(...auth(user))
          .expect(200);
        expect(detail.body.id).toBe(projectQuotationId);
        const preview = await request(app)
          .get(`/api/quotations/${projectQuotationId}/preview`)
          .set(...auth(user))
          .expect(200);
        expect(preview.body.url, '案件の文脈の受領見積書の署名付きURL').toBeTruthy();
      }

      const deniedBefore = await deniedCount(outsider, target.projectId);
      for (const suffix of ['', '/preview']) {
        const missing = await request(app)
          .get(`/api/quotations/${MISSING_ID}${suffix}`)
          .set(...auth(outsider))
          .expect(404);
        const outOfScope = await request(app)
          .get(`/api/quotations/${projectQuotationId}${suffix}`)
          .set(...auth(outsider))
          .expect(404);
        expect(withoutInstance(outOfScope.body)).toEqual(withoutInstance(missing.body));
        const exposed = JSON.stringify(withoutInstance(outOfScope.body));
        expect(exposed).not.toContain(target.projectId);
        expect(exposed).not.toContain(projectQuotationId);
        expect(outOfScope.body.url).toBeUndefined();
      }
      expect(await deniedCount(outsider, target.projectId)).toBe(deniedBefore + 2);

      // 見積依頼の配下の経路では、見積依頼に属さないため範囲内の利用者にも不在と同じ 404
      await request(app)
        .get(`/api/estimate-requests/${target.estimateRequestId}/quotations/${projectQuotationId}`)
        .set(...auth(sales))
        .expect(404);
    });

    /**
     * @requirement estimate-request/REQ-43.14
     */
    it('案件の無い受領見積書は、全案件閲覧の利用者にも存在しない ID と同じ 404 になり、記録されない', async () => {
      const deniedBefore = await deniedCount(readAll);
      for (const suffix of ['', '/preview']) {
        const missing = await request(app)
          .get(`/api/quotations/${MISSING_ID}${suffix}`)
          .set(...auth(readAll))
          .expect(404);
        const orphan = await request(app)
          .get(`/api/quotations/${orphanQuotationId}${suffix}`)
          .set(...auth(readAll))
          .expect(404);
        expect(withoutInstance(orphan.body)).toEqual(withoutInstance(missing.body));
        expect(orphan.body.url).toBeUndefined();
      }
      expect(await deniedCount(readAll)).toBe(deniedBefore);
      // 発行の箇所（サービス）でも不在として扱う
      await expect(service.getFilePreviewUrl(orphanQuotationId, readAll.id)).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    /**
     * @requirement estimate-request/REQ-43.1
     */
    it('案件の配下の一覧の既定は見積依頼に紐づくものだけを返し、全件の指定では見積依頼の無いものも返す（D2）', async () => {
      const list = await request(app)
        .get(`/api/projects/${target.projectId}/quotations`)
        .set(...auth(sales))
        .expect(200);
      const listedIds = list.body.map((q: { id: string }) => q.id);
      expect(listedIds).toContain(target.quotationId);
      expect(listedIds).not.toContain(projectQuotationId);
      const listed = list.body.find((q: { id: string }) => q.id === target.quotationId);
      expect(listed.vendorName).toBe(`${MARK}-target-vendor`);
      expect(listed.tradingPartnerName).toBe(`${MARK}-target-vendor`);
      // 一覧の各行に見積依頼の名前が入る（D2 の追記、タスク118.1）
      expect(listed.estimateRequestName).toBe(`${MARK}-target-request`);

      const all = await service.findByProjectId(target.projectId, { include: 'all' });
      const allIds = all.map((q) => q.id);
      expect(allIds).toContain(target.quotationId);
      expect(allIds).toContain(projectQuotationId);
      expect(allIds).not.toContain(orphanQuotationId);
      const own = all.find((q) => q.id === projectQuotationId);
      expect(own?.estimateRequestId).toBeNull();
      expect(own?.tradingPartnerName).toBe(`${MARK}-own-vendor`);
      expect(own?.estimateRequestName).toBeNull();
      expect(all.find((q) => q.id === target.quotationId)?.estimateRequestName).toBe(
        `${MARK}-target-request`
      );
    });
  });

  /**
   * 案件の配下の登録の経路・全件の一覧・同じ原本の応答（タスク114.1、design の D2・D3・D6）。
   * 登録は HTTP の経路で行い、範囲外・案件の無い受領見積書の更新と論理削除の 404 も確かめる
   */
  describe('案件の配下の登録の経路（タスク114.1）', () => {
    const ORIGINAL = Buffer.from('%PDF-1.4 er114 original via http');
    let createdResponse: request.Response;
    let createdId: string;
    let cardId: string;

    function postUnderProject(
      user: TestUser,
      projectId: string,
      fields: Record<string, string>,
      file: Buffer | null = ORIGINAL
    ): request.Test {
      const req = request(app)
        .post(`/api/projects/${projectId}/quotations`)
        .set(...auth(user));
      for (const [key, value] of Object.entries(fields)) {
        req.field(key, value);
      }
      if (file) {
        req.attach('file', file, { filename: 'er114.pdf', contentType: 'application/pdf' });
      }
      return req;
    }

    const baseFields = {
      name: `${MARK}-er114-http`,
      submittedAt: '2026-11-02T00:00:00.000Z',
      vendorName: `${MARK}-er114-vendor`,
    };

    /** 受領見積書の行の状態（範囲外の要求の前後で変わらないことを比べる） */
    async function quotationRow(id: string): Promise<unknown> {
      return prisma.receivedQuotation.findUnique({
        where: { id },
        select: { name: true, filePath: true, deletedAt: true, updatedAt: true },
      });
    }

    beforeAll(async () => {
      createdResponse = await postUnderProject(sales, target.projectId, {
        ...baseFields,
        quoteNumber: 'ER114-001',
        siteLocation: '東京都千代田区',
        constructionKind: 'RENOVATION',
        adoption: 'ADOPTED',
        readingStatus: 'CONFIRMED',
        lineItems: JSON.stringify([
          {
            name: '配管',
            sortOrder: 0,
            quantity: 2,
            unitPrice: 1000,
            amount: 2000,
            category: 'DIRECT',
          },
          { name: '足場', sortOrder: 1, amount: 50000, category: 'EXCLUDED' },
        ]),
      });
      createdId = createdResponse.body.id;
      const card = await prisma.receivedQuotation.create({
        data: {
          vendorName: `${MARK}-er114-card-vendor`,
          name: `${MARK}-er114-card`,
          submittedAt: new Date('2026-11-01'),
        },
        select: { id: true },
      });
      cardId = card.id;
    });

    /**
     * @requirement estimate-request/REQ-43.7
     */
    it('案件の経路で、ファイルと台帳の項目を持ち見積依頼に紐づかない受領見積書を登録できる', async () => {
      expect(createdResponse.status).toBe(201);
      expect(createdResponse.body).toMatchObject({
        estimateRequestId: null,
        name: `${MARK}-er114-http`,
        vendorName: `${MARK}-er114-vendor`,
        quoteNumber: 'ER114-001',
        siteLocation: '東京都千代田区',
        constructionKind: 'RENOVATION',
        adoption: 'ADOPTED',
        readingStatus: 'CONFIRMED',
        readingConfirmedById: sales.id,
        totalAmount: 2000,
        sharedOriginalCount: 0,
      });
      const row = await prisma.receivedQuotation.findUniqueOrThrow({
        where: { id: createdId },
        include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
      });
      expect(row.estimateRequestId).toBeNull();
      expect(row.projectId).toBe(target.projectId);
      expect(row.fileSha256).toBe(createHash('sha256').update(ORIGINAL).digest('hex'));
      expect(row.filePath).toBe(`quotations/projects/${target.projectId}/${createdId}/er114.pdf`);
      expect(row.lineItems.map((li) => [li.name, li.category])).toEqual([
        ['配管', 'DIRECT'],
        ['足場', 'EXCLUDED'],
      ]);
      const root = process.env.LOCAL_STORAGE_PATH;
      expect(root, '前提: ローカルストレージのパス').toBeTruthy();
      expect(fs.existsSync(path.join(root ?? '', row.filePath ?? ''))).toBe(true);
    });

    it('ファイルを添えた登録の応答の更新日時は保存された値で、その値で続けて更新できる', async () => {
      const row = await prisma.receivedQuotation.findUniqueOrThrow({ where: { id: createdId } });
      expect(createdResponse.body.updatedAt).toBe(row.updatedAt.toISOString());

      const updated = await request(app)
        .put(`/api/quotations/${createdId}`)
        .set(...auth(sales))
        .field('expectedUpdatedAt', createdResponse.body.updatedAt)
        .field('name', `${MARK}-er114-http-renamed`)
        .expect(200);
      expect(updated.body.name).toBe(`${MARK}-er114-http-renamed`);
      expect(updated.body.sharedOriginalCount).toBe(0);
      const after = await prisma.receivedQuotation.findUniqueOrThrow({ where: { id: createdId } });
      expect(updated.body.updatedAt).toBe(after.updatedAt.toISOString());
    });

    /**
     * @requirement estimate-request/REQ-43.1
     */
    it('案件の一覧は既定で見積依頼に紐づくものだけを返し、include=all で見積依頼の無いものも返す', async () => {
      const requested = await request(app)
        .get(`/api/projects/${target.projectId}/quotations`)
        .set(...auth(sales))
        .expect(200);
      const requestedIds = requested.body.map((q: { id: string }) => q.id);
      expect(requestedIds).toContain(target.quotationId);
      expect(requestedIds).not.toContain(createdId);
      expect(
        requested.body.every((q: { estimateRequestId: string | null }) => q.estimateRequestId)
      ).toBe(true);

      const all = await request(app)
        .get(`/api/projects/${target.projectId}/quotations?include=all`)
        .set(...auth(sales))
        .expect(200);
      const allIds = all.body.map((q: { id: string }) => q.id);
      expect(allIds).toContain(target.quotationId);
      expect(allIds).toContain(createdId);
      expect(allIds).not.toContain(cardId);
      const own = all.body.find((q: { id: string }) => q.id === createdId);
      expect(own.estimateRequestId).toBeNull();
      expect(own.tradingPartnerName).toBe(`${MARK}-er114-vendor`);

      await request(app)
        .get(`/api/projects/${target.projectId}/quotations?include=everything`)
        .set(...auth(sales))
        .expect(400);
    });

    /**
     * @requirement estimate-request/REQ-48.3
     * @requirement estimate-request/REQ-48.10
     */
    it('同じ案件に同じ原本・同じ区別があれば 409 DUPLICATE_ORIGINAL と既存の受領見積書を返し、何も保存しない', async () => {
      const before = await prisma.receivedQuotation.count({
        where: { projectId: target.projectId },
      });
      const existing = await prisma.receivedQuotation.findUniqueOrThrow({
        where: { id: createdId },
      });

      const response = await postUnderProject(sales, target.projectId, {
        ...baseFields,
        name: `${MARK}-er114-second`,
      }).expect(409);

      expect(withoutInstance(response.body)).toEqual({
        type: 'https://architrack.example.com/problems/duplicate-original',
        title: 'Duplicate Original',
        status: 409,
        detail: '同じ原本の受領見積書が既に登録されています',
        code: 'DUPLICATE_ORIGINAL',
        existing: {
          id: createdId,
          name: existing.name,
          vendorName: existing.vendorName,
          submittedAt: existing.submittedAt.toISOString(),
        },
      });
      expect(await prisma.receivedQuotation.count({ where: { projectId: target.projectId } })).toBe(
        before
      );
    });

    /**
     * @requirement estimate-request/REQ-48.4
     */
    it('同じ原本で区別が違えば登録し、同じ原本の他の件数を応答に入れる', async () => {
      const response = await postUnderProject(sales, target.projectId, {
        ...baseFields,
        name: `${MARK}-er114-variant`,
        quoteDiscriminator: 'B案',
      }).expect(201);
      expect(response.body.sharedOriginalCount).toBe(1);
      expect(response.body.quoteDiscriminator).toBe('B案');
    });

    /**
     * @requirement estimate-request/REQ-43.12
     */
    it('範囲外の利用者の登録・更新・削除は存在しない対象と同じ 404 になり、データを変えない', async () => {
      const countBefore = await prisma.receivedQuotation.count({
        where: { projectId: target.projectId },
      });
      const rowBefore = await quotationRow(createdId);
      const deniedBefore = await deniedCount(outsider, target.projectId);

      const missingPost = await postUnderProject(outsider, MISSING_ID, {
        ...baseFields,
        name: `${MARK}-er114-outsider`,
      }).expect(404);
      const deniedPost = await postUnderProject(outsider, target.projectId, {
        ...baseFields,
        name: `${MARK}-er114-outsider`,
      }).expect(404);
      expect(withoutInstance(deniedPost.body)).toEqual(withoutInstance(missingPost.body));

      const latest = (
        await prisma.receivedQuotation.findUniqueOrThrow({ where: { id: createdId } })
      ).updatedAt;
      const missingPut = await request(app)
        .put(`/api/quotations/${MISSING_ID}`)
        .set(...auth(outsider))
        .field('expectedUpdatedAt', latest.toISOString())
        .field('name', `${MARK}-er114-outsider`)
        .expect(404);
      const deniedPut = await request(app)
        .put(`/api/quotations/${createdId}`)
        .set(...auth(outsider))
        .field('expectedUpdatedAt', latest.toISOString())
        .field('name', `${MARK}-er114-outsider`)
        .expect(404);
      expect(withoutInstance(deniedPut.body)).toEqual(withoutInstance(missingPut.body));

      const missingDelete = await request(app)
        .delete(`/api/quotations/${MISSING_ID}`)
        .query({ updatedAt: latest.toISOString() })
        .set(...auth(outsider))
        .expect(404);
      const deniedDelete = await request(app)
        .delete(`/api/quotations/${createdId}`)
        .query({ updatedAt: latest.toISOString() })
        .set(...auth(outsider))
        .expect(404);
      expect(withoutInstance(deniedDelete.body)).toEqual(withoutInstance(missingDelete.body));
      for (const body of [deniedPost.body, deniedPut.body, deniedDelete.body]) {
        const exposed = JSON.stringify(withoutInstance(body));
        expect(exposed).not.toContain(target.projectId);
        expect(exposed).not.toContain(createdId);
      }

      expect(await deniedCount(outsider, target.projectId)).toBe(deniedBefore + 3);
      expect(await prisma.receivedQuotation.count({ where: { projectId: target.projectId } })).toBe(
        countBefore
      );
      expect(await quotationRow(createdId)).toEqual(rowBefore);
    });

    /**
     * @requirement estimate-request/REQ-43.14
     */
    it('案件の無い受領見積書の更新・削除は全案件閲覧の利用者にも存在しない ID と同じ 404 になり、記録もデータの変更もない', async () => {
      const rowBefore = await quotationRow(cardId);
      const deniedBefore = await deniedCount(readAll);
      const stamp = new Date().toISOString();

      const missingPut = await request(app)
        .put(`/api/quotations/${MISSING_ID}`)
        .set(...auth(readAll))
        .field('expectedUpdatedAt', stamp)
        .field('name', `${MARK}-er114-card-renamed`)
        .expect(404);
      const cardPut = await request(app)
        .put(`/api/quotations/${cardId}`)
        .set(...auth(readAll))
        .field('expectedUpdatedAt', stamp)
        .field('name', `${MARK}-er114-card-renamed`)
        .expect(404);
      expect(withoutInstance(cardPut.body)).toEqual(withoutInstance(missingPut.body));

      const missingDelete = await request(app)
        .delete(`/api/quotations/${MISSING_ID}`)
        .query({ updatedAt: stamp })
        .set(...auth(readAll))
        .expect(404);
      const cardDelete = await request(app)
        .delete(`/api/quotations/${cardId}`)
        .query({ updatedAt: stamp })
        .set(...auth(readAll))
        .expect(404);
      expect(withoutInstance(cardDelete.body)).toEqual(withoutInstance(missingDelete.body));

      expect(await deniedCount(readAll)).toBe(deniedBefore);
      expect(await quotationRow(cardId)).toEqual(rowBefore);
    });

    /**
     * @requirement estimate-request/REQ-43.11
     */
    it('権限の無い利用者には一覧と登録が 403 になり、登録しない', async () => {
      const before = await prisma.receivedQuotation.count({
        where: { projectId: target.projectId },
      });
      await request(app)
        .get(`/api/projects/${target.projectId}/quotations?include=all`)
        .set(...auth(noPermission))
        .expect(403);
      await postUnderProject(noPermission, target.projectId, {
        ...baseFields,
        name: `${MARK}-er114-no-permission`,
      }).expect(403);
      expect(await prisma.receivedQuotation.count({ where: { projectId: target.projectId } })).toBe(
        before
      );
    });
  });

  /**
   * 応答の原本の指紋と経路、二重登録の 409 の既存の ID、範囲外の応答（タスク123.4、design の 2026-11-21 の
   * 追補の章の D18・D19）。登録・更新・取得・一覧は HTTP の経路で行い、指紋は保存されたファイルの中身から
   * 試験が求めた sha256 と比べる
   */
  describe('応答の原本の指紋と経路・409 の既存の ID（タスク123.4）', () => {
    const STAMP = `${MARK}-er1234-${Date.now()}`;
    const FIRST_FILE = Buffer.from(`%PDF-1.4 ${STAMP} first`);
    const REPLACED_FILE = Buffer.from(`%PDF-1.4 ${STAMP} replaced`);
    const PROJECT_FILE = Buffer.from(`%PDF-1.4 ${STAMP} under project`);
    const DUPLICATED_FILE = Buffer.from(`%PDF-1.4 ${STAMP} duplicated`);
    const SHA256_PATTERN = /^[0-9a-f]{64}$/;
    const sha256Of = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');

    type Listed = {
      id: string;
      fileSha256: string | null;
      readingConfirmationRoute: string | null;
    };

    let createdUnderRequest: request.Response;
    let updatedUnderRequest: request.Response;
    let createdWithoutFile: request.Response;
    let createdUnderProject: request.Response;

    function post(
      user: TestUser,
      url: string,
      fields: Record<string, string>,
      file: Buffer | null
    ): request.Test {
      const req = request(app)
        .post(url)
        .set(...auth(user));
      for (const [key, value] of Object.entries(fields)) {
        req.field(key, value);
      }
      if (file) {
        req.attach('file', file, { filename: 'er1234.pdf', contentType: 'application/pdf' });
      }
      return req;
    }

    const requestUrl = () => `/api/estimate-requests/${target.estimateRequestId}/quotations`;
    const projectUrl = (projectId: string) => `/api/projects/${projectId}/quotations`;
    const fields = (label: string): Record<string, string> => ({
      name: `${STAMP}-${label}`,
      submittedAt: '2026-11-21T00:00:00.000Z',
      vendorName: `${STAMP}-vendor`,
    });

    /** 保存されたファイルの中身の sha256（ローカルストレージから読む） */
    async function storedFileSha256(quotationId: string): Promise<string> {
      const row = await prisma.receivedQuotation.findUniqueOrThrow({
        where: { id: quotationId },
        select: { filePath: true },
      });
      const root = process.env.LOCAL_STORAGE_PATH;
      expect(root, '前提: ローカルストレージのパス').toBeTruthy();
      expect(row.filePath, '前提: 受領見積書がファイルを持つ').toBeTruthy();
      return sha256Of(fs.readFileSync(path.join(root ?? '', row.filePath ?? '')));
    }

    beforeAll(async () => {
      createdUnderRequest = await post(
        sales,
        requestUrl(),
        { ...fields('request'), readingStatus: 'CONFIRMED' },
        FIRST_FILE
      );
      updatedUnderRequest = await request(app)
        .put(`/api/quotations/${createdUnderRequest.body.id}`)
        .set(...auth(sales))
        .field('expectedUpdatedAt', String(createdUnderRequest.body.updatedAt))
        .attach('file', REPLACED_FILE, {
          filename: 'er1234-replaced.pdf',
          contentType: 'application/pdf',
        });
      createdWithoutFile = await post(
        sales,
        requestUrl(),
        {
          ...fields('no-file'),
          lineItems: JSON.stringify([{ name: '明細', sortOrder: 0, amount: 100 }]),
        },
        null
      );
      createdUnderProject = await post(
        sales,
        projectUrl(target.projectId),
        fields('project'),
        PROJECT_FILE
      );
    });

    afterAll(() => {
      // 見積依頼の配下に格納したファイルを消す（案件の配下のものは cleanup が消す）
      const root = process.env.LOCAL_STORAGE_PATH;
      if (!root) return;
      for (const response of [createdUnderRequest, createdWithoutFile]) {
        const id: unknown = response?.body?.id;
        if (typeof id === 'string') {
          fs.rmSync(path.join(root, 'quotations', target.estimateRequestId, id), {
            recursive: true,
            force: true,
          });
        }
      }
    });

    it('同じファイル名のファイルで 2 度続けて差し替えても、保存したファイルは残り、中身と指紋が最後のファイルに一致し、差し替え前のファイルは取り除かれる（2026-11-21 の不具合の是正）', async () => {
      const root = process.env.LOCAL_STORAGE_PATH;
      expect(root, '前提: ローカルストレージのパス').toBeTruthy();
      // 同じ案件の他の試験の原本と重ならない中身にする（同じ原本は 48.3 で 409 になる）
      const contents = ['first', 'second', 'third'].map((label) =>
        Buffer.from(`%PDF-1.4 ${STAMP}-same-name-${label}`)
      );
      const created = await post(
        sales,
        projectUrl(target.projectId),
        fields('same-name'),
        contents[0]!
      );
      expect(created.status).toBe(201);
      const id = String(created.body.id);
      const pathOf = async (): Promise<string> => {
        const row = await prisma.receivedQuotation.findUniqueOrThrow({
          where: { id },
          select: { filePath: true },
        });
        expect(row.filePath, '前提: 受領見積書がファイルを持つ').toBeTruthy();
        return row.filePath ?? '';
      };

      let updatedAt = String(created.body.updatedAt);
      let previousPath = await pathOf();
      for (const content of contents.slice(1)) {
        const response = await request(app)
          .put(`/api/quotations/${id}`)
          .set(...auth(sales))
          .field('expectedUpdatedAt', updatedAt)
          .attach('file', content, { filename: 'er1234.pdf', contentType: 'application/pdf' });
        expect(response.status).toBe(200);
        updatedAt = String(response.body.updatedAt);

        const storedPath = await pathOf();
        expect(storedPath).not.toBe(previousPath);
        expect(fs.existsSync(path.join(root ?? '', storedPath))).toBe(true);
        expect(await storedFileSha256(id)).toBe(sha256Of(content));
        expect(response.body.fileSha256).toBe(sha256Of(content));
        expect(response.body.fileName).toBe('er1234.pdf');
        expect(fs.existsSync(path.join(root ?? '', previousPath))).toBe(false);
        previousPath = storedPath;
      }

      const preview = await request(app)
        .get(`/api/quotations/${id}/preview`)
        .set(...auth(sales));
      expect(preview.status).toBe(200);
    });

    /**
     * @requirement estimate-request/REQ-48.9
     */
    it('ファイルを添えた登録の応答は、送ったファイルの sha256（16 進の小文字 64 文字）と経路を持つ', async () => {
      expect(createdUnderRequest.status).toBe(201);
      expect(createdUnderRequest.body.fileSha256).toBe(sha256Of(FIRST_FILE));
      expect(createdUnderRequest.body.fileSha256).toMatch(SHA256_PATTERN);
      expect(createdUnderRequest.body.readingConfirmationRoute).toBe('SCREEN');

      expect(createdUnderProject.status).toBe(201);
      expect(createdUnderProject.body.fileSha256).toBe(sha256Of(PROJECT_FILE));
      expect(createdUnderProject.body.fileSha256).toBe(
        await storedFileSha256(createdUnderProject.body.id)
      );
      // 未確認の登録は経路を持たない
      expect(createdUnderProject.body).toHaveProperty('readingConfirmationRoute', null);
    });

    /**
     * @requirement estimate-request/REQ-48.9
     */
    it('ファイルの無い登録の応答は、指紋が null である', () => {
      expect(createdWithoutFile.status).toBe(201);
      expect(createdWithoutFile.body).toHaveProperty('fileSha256', null);
      expect(createdWithoutFile.body).toHaveProperty('readingConfirmationRoute', null);
    });

    /**
     * @requirement estimate-request/REQ-48.9
     */
    it('ファイルを差し替えた更新の応答と詳細の応答は、保存されたファイルの sha256 を持つ', async () => {
      expect(updatedUnderRequest.status).toBe(200);
      const id: string = createdUnderRequest.body.id;
      const stored = await storedFileSha256(id);
      expect(stored).toBe(sha256Of(REPLACED_FILE));
      expect(updatedUnderRequest.body.fileSha256).toBe(stored);
      expect(updatedUnderRequest.body.fileSha256).toMatch(SHA256_PATTERN);

      const detail = await request(app)
        .get(`/api/quotations/${id}`)
        .set(...auth(sales))
        .expect(200);
      expect(detail.body.fileSha256).toBe(stored);
      // 確認済みで登録してからファイルを差し替えたため、未確認に戻り経路は無い（46.18）
      expect(detail.body).toHaveProperty('readingConfirmationRoute', null);

      const noFileDetail = await request(app)
        .get(`/api/quotations/${createdWithoutFile.body.id}`)
        .set(...auth(sales))
        .expect(200);
      expect(noFileDetail.body).toHaveProperty('fileSha256', null);
    });

    /**
     * @requirement estimate-request/REQ-48.9
     */
    it('見積依頼の配下の一覧と案件の配下の一覧（既定・include=all）の応答は、行ごとに保存されたファイルの sha256 を持つ', async () => {
      const requestId: string = createdUnderRequest.body.id;
      const noFileId: string = createdWithoutFile.body.id;
      const projectContextId: string = createdUnderProject.body.id;
      const replaced = sha256Of(REPLACED_FILE);
      const byId = (rows: Listed[], id: string): Listed => {
        const found = rows.find((row) => row.id === id);
        if (!found) throw new Error(`一覧に受領見積書 ${id} が無い`);
        return found;
      };

      const underRequest = await request(app)
        .get(requestUrl())
        .set(...auth(sales))
        .expect(200);
      expect(byId(underRequest.body, requestId).fileSha256).toBe(replaced);
      expect(byId(underRequest.body, requestId)).toHaveProperty('readingConfirmationRoute', null);
      expect(byId(underRequest.body, noFileId)).toHaveProperty('fileSha256', null);

      const requested = await request(app)
        .get(projectUrl(target.projectId))
        .set(...auth(sales))
        .expect(200);
      expect(byId(requested.body, requestId).fileSha256).toBe(replaced);
      expect(byId(requested.body, requestId)).toHaveProperty('readingConfirmationRoute', null);
      expect(byId(requested.body, noFileId)).toHaveProperty('fileSha256', null);

      const all = await request(app)
        .get(`${projectUrl(target.projectId)}?include=all`)
        .set(...auth(sales))
        .expect(200);
      expect(byId(all.body, requestId).fileSha256).toBe(replaced);
      expect(byId(all.body, projectContextId).fileSha256).toBe(sha256Of(PROJECT_FILE));
      expect(byId(all.body, projectContextId)).toHaveProperty('readingConfirmationRoute', null);
      expect(byId(all.body, noFileId)).toHaveProperty('fileSha256', null);
      // どの行も欄を持ち、値は null か 16 進の小文字 64 文字
      for (const row of all.body as Listed[]) {
        expect(row).toHaveProperty('fileSha256');
        expect(row).toHaveProperty('readingConfirmationRoute');
        if (row.fileSha256 !== null) expect(row.fileSha256).toMatch(SHA256_PATTERN);
      }
    });

    /**
     * @requirement estimate-request/REQ-48.10
     * @requirement estimate-request/REQ-48.7
     */
    it('二度目の登録の 409 の existing.id は、同じ案件の一度目の受領見積書の ID で、先に別の案件へ登録された同じ原本を示さない', async () => {
      // 別の案件へ先に同じ原本を登録しておく（全体では最も早い）
      const elsewhere = await post(
        outsider,
        projectUrl(other.projectId),
        fields('duplicated-elsewhere'),
        DUPLICATED_FILE
      ).expect(201);
      const first = await post(
        sales,
        projectUrl(target.projectId),
        fields('duplicated-first'),
        DUPLICATED_FILE
      ).expect(201);

      const second = await post(
        sales,
        projectUrl(target.projectId),
        fields('duplicated-second'),
        DUPLICATED_FILE
      ).expect(409);

      expect(second.body.code).toBe('DUPLICATE_ORIGINAL');
      expect(second.body.existing).toEqual({
        id: first.body.id,
        name: `${STAMP}-duplicated-first`,
        vendorName: `${STAMP}-vendor`,
        submittedAt: '2026-11-21T00:00:00.000Z',
      });
      expect(second.body.existing.id).not.toBe(elsewhere.body.id);
      expect(JSON.stringify(second.body)).not.toContain(elsewhere.body.id);
      const existingRow = await prisma.receivedQuotation.findUniqueOrThrow({
        where: { id: second.body.existing.id },
        select: { projectId: true },
      });
      expect(existingRow.projectId).toBe(target.projectId);

      // 見積依頼の配下の登録の経路でも同じ ID を返す
      const viaRequest = await post(
        sales,
        requestUrl(),
        fields('duplicated-via-request'),
        DUPLICATED_FILE
      ).expect(409);
      expect(viaRequest.body.existing.id).toBe(first.body.id);
    });

    /**
     * @requirement estimate-request/REQ-48.11
     */
    it('範囲外の利用者の取得・一覧・登録・更新は 404 になり、本文に指紋も受領見積書の ID も持たない', async () => {
      const requestId: string = createdUnderRequest.body.id;
      const projectContextId: string = createdUnderProject.body.id;
      const countBefore = await prisma.receivedQuotation.count({
        where: { projectId: target.projectId },
      });

      const detail = await request(app)
        .get(`/api/quotations/${requestId}`)
        .set(...auth(outsider))
        .expect(404);
      const underRequest = await request(app)
        .get(requestUrl())
        .set(...auth(outsider))
        .expect(404);
      const requested = await request(app)
        .get(projectUrl(target.projectId))
        .set(...auth(outsider))
        .expect(404);
      const all = await request(app)
        .get(`${projectUrl(target.projectId)}?include=all`)
        .set(...auth(outsider))
        .expect(404);
      // 範囲内の利用者なら 409 と既存の ID が返る要求（同じ原本・同じ区別）も、範囲外には 404 が先に返る
      const duplicatePost = await post(
        outsider,
        projectUrl(target.projectId),
        fields('outsider-duplicate'),
        PROJECT_FILE
      ).expect(404);
      const duplicatePostUnderRequest = await post(
        outsider,
        requestUrl(),
        fields('outsider-duplicate-request'),
        REPLACED_FILE
      ).expect(404);
      const duplicatePut = await request(app)
        .put(`/api/quotations/${requestId}`)
        .set(...auth(outsider))
        .field('expectedUpdatedAt', String(updatedUnderRequest.body.updatedAt))
        .attach('file', PROJECT_FILE, { filename: 'er1234.pdf', contentType: 'application/pdf' })
        .expect(404);

      const hashes = [sha256Of(FIRST_FILE), sha256Of(REPLACED_FILE), sha256Of(PROJECT_FILE)];
      for (const response of [
        detail,
        underRequest,
        requested,
        all,
        duplicatePost,
        duplicatePostUnderRequest,
        duplicatePut,
      ]) {
        expect(response.body).not.toHaveProperty('fileSha256');
        expect(response.body).not.toHaveProperty('existing');
        expect(response.body).not.toHaveProperty('id');
        const whole = JSON.stringify(response.body);
        for (const hash of hashes) {
          expect(whole).not.toContain(hash);
        }
        // 要求の経路の写し（instance）を除いた本文に、受領見積書の ID が無い
        const exposed = JSON.stringify(withoutInstance(response.body));
        expect(exposed).not.toContain(requestId);
        expect(exposed).not.toContain(projectContextId);
      }
      // 要求の経路が ID を持たない応答は、本文の全体に受領見積書の ID が無い
      for (const response of [
        underRequest,
        requested,
        all,
        duplicatePost,
        duplicatePostUnderRequest,
      ]) {
        const whole = JSON.stringify(response.body);
        expect(whole).not.toContain(requestId);
        expect(whole).not.toContain(projectContextId);
      }
      expect(await prisma.receivedQuotation.count({ where: { projectId: target.projectId } })).toBe(
        countBefore
      );
      expect(await storedFileSha256(requestId)).toBe(sha256Of(REPLACED_FILE));
    });
  });
});
