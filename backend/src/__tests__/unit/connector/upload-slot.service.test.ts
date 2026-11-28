/**
 * @fileoverview 1 回限りのアップロード先のサービスの単体の試験（claude-connector タスク 5.1, 5.3, 5.5）
 *
 * DB と保存先は偽物にし、サービスが DB に渡す条件と、結果の分かれ道を確かめる
 * （実 DB での条件つきの更新の競合は connector-upload-slot-service・connector-upload-cleanup の統合の試験）。
 * - 発行：受けない種類・ファイル名の誤りは行も監査も作らない。発行は行と監査を同じ取引で書き、
 *   表にはトークンの SHA-256 だけを、監査にはトークンも URL も残さない（3.3, 9.2, 10.3）
 * - 受け取りの前の照合：401 → 404 → 411 → 413 → 415 → 409 の順で、1〜4 の拒否では行を変えない（9.5, 9.6）
 * - 受け取り：上限超え 413・申告違い 400 は保存せずに失敗にし、受け取れたら SHA-256 と大きさを返す（9.4, 9.6）
 * - 使用・戻し・使用済み：別の利用者の識別子も存在しないものと同じ誤りにする（9.10）
 * - 後始末：発行から 1 時間を過ぎ、使用中から 5 分の間でない行だけを消す。ファイルを消せない行は残す（9.9）
 *
 * Requirements (claude-connector): 3.3, 9.2, 9.3, 9.4, 9.5, 9.6, 9.9, 9.10, 10.3
 */

import { createHash } from 'crypto';
import { describe, it, expect, vi } from 'vitest';
import type { PrismaClient } from '../../../generated/prisma/client.js';
import type { ConnectorCallContext } from '../../../connector/connector.types.js';
import {
  UPLOAD_SLOT_CLAIM_GRACE_MS,
  UPLOAD_SLOT_FILE_NAME_MAX_LENGTH,
  UPLOAD_SLOT_MAX_BYTES,
  UPLOAD_SLOT_RETENTION_MS,
  UPLOAD_SLOT_TTL_MS,
  UploadSlotService,
  createLazyUploadSlotStorage,
  hashUploadToken,
  purgeExpiredUploadSlots,
  stagingKeyOf,
  type UploadSlotStorage,
} from '../../../connector/upload/upload-slot.service.js';

const SLOT_ID = '77777777-7777-4777-8777-777777777777';
const OTHER_SLOT_ID = '88888888-8888-4888-8888-888888888888';
const PROJECT_ID = 'project-1';
const NOW = new Date('2026-11-28T00:00:00.000Z');
const PURPOSE = 'received_quotation_original';

const ctx: ConnectorCallContext = {
  principal: {
    userId: 'user-1',
    clientId: 'client-1',
    connectionId: 'conn-1',
    scopes: ['read', 'write'],
  },
  request: {
    requestId: 'req-1',
    method: 'POST',
    path: '/mcp',
    ipAddress: '203.0.113.1',
    userAgent: 'Claude-User/1.0',
  },
  now: NOW,
};

function fakeSlotTable() {
  return {
    create: vi.fn().mockResolvedValue({}),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    findMany: vi.fn().mockResolvedValue([]),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
}

function setup(options: { publicOrigin?: string } = {}) {
  const slot = fakeSlotTable();
  const tx = { connectorUploadSlot: slot };
  const prisma = {
    connectorUploadSlot: slot,
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const storage = {
    upload: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue(null),
    delete: vi.fn().mockResolvedValue(undefined),
  };
  const auditLogService = { createLog: vi.fn().mockResolvedValue({}) };
  const logger = { error: vi.fn(), warn: vi.fn() };
  const service = new UploadSlotService({
    prisma: prisma as unknown as PrismaClient,
    storage: storage as unknown as UploadSlotStorage,
    auditLogService,
    publicOrigin: options.publicOrigin ?? 'https://architrack.example/',
    logger,
  });
  return { service, prisma, slot, tx, storage, auditLogService, logger };
}

describe('部品の関数', () => {
  it('仮置きの格納先は識別子から決まり、トークンは SHA-256 の 16 進で残す', () => {
    expect(stagingKeyOf(SLOT_ID)).toBe(`connector-uploads/${SLOT_ID}`);
    expect(hashUploadToken('token')).toBe(createHash('sha256').update('token').digest('hex'));
    expect(hashUploadToken('token')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('遅延の保存先は呼ぶたびに解決し、未設定なら呼び出しの時点で例外にする', async () => {
    const real = {
      upload: vi.fn().mockResolvedValue(undefined),
      get: vi.fn().mockResolvedValue(Buffer.from('x')),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    const resolve = vi.fn<() => UploadSlotStorage | null>(
      () => real as unknown as UploadSlotStorage
    );
    const lazy = createLazyUploadSlotStorage(resolve);
    expect(resolve).not.toHaveBeenCalled();

    await lazy.upload('k', Buffer.from('a'));
    await expect(lazy.get('k')).resolves.toEqual(Buffer.from('x'));
    await lazy.delete('k');
    expect(resolve).toHaveBeenCalledTimes(3);
    expect(real.upload).toHaveBeenCalledWith('k', Buffer.from('a'), undefined);

    resolve.mockReturnValue(null);
    expect(() => lazy.get('k')).toThrow('Storage provider is not configured');
  });
});

describe('発行（9.2, 3.3）', () => {
  it('受けない種類と長すぎるファイル名は、欄ごとの誤りにして行も監査も作らない', async () => {
    const { service, prisma, auditLogService } = setup();

    const result = await service.issue(ctx, {
      projectId: PROJECT_ID,
      purpose: PURPOSE,
      fileName: 'a'.repeat(UPLOAD_SLOT_FILE_NAME_MAX_LENGTH + 1),
      contentType: 'image/gif',
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(result.error.fields?.map((field) => field.path)).toEqual(['contentType', 'fileName']);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(auditLogService.createLog).not.toHaveBeenCalled();
  });

  it('空のファイル名も拒む', async () => {
    const { service } = setup();
    const result = await service.issue(ctx, {
      projectId: PROJECT_ID,
      purpose: PURPOSE,
      fileName: '',
      contentType: 'application/pdf',
    });
    expect(result.ok).toBe(false);
  });

  it('5 分の期限・10MB の上限で発行し、表にはトークンの SHA-256 だけ、監査にはトークンも URL も残さない', async () => {
    const { service, slot, tx, auditLogService } = setup();

    const result = await service.issue(ctx, {
      projectId: PROJECT_ID,
      purpose: PURPOSE,
      fileName: '見積書.pdf',
      contentType: 'application/pdf',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const issued = result.value;
    expect(issued.slotId).toMatch(/^[0-9a-f-]{36}$/);
    // 公開の origin の末尾の / を除き、URL にトークンを入れない
    expect(issued.uploadUrl).toBe(`https://architrack.example/connector-uploads/${issued.slotId}`);
    expect(issued.uploadUrl).not.toContain(issued.token);
    expect(Buffer.from(issued.token, 'base64url')).toHaveLength(32);
    expect(issued.expiresAt).toEqual(new Date(NOW.getTime() + UPLOAD_SLOT_TTL_MS));
    expect(issued.maxBytes).toBe(UPLOAD_SLOT_MAX_BYTES);
    expect(UPLOAD_SLOT_MAX_BYTES).toBe(10 * 1024 * 1024);

    expect(slot.create).toHaveBeenCalledWith({
      data: {
        id: issued.slotId,
        tokenHash: hashUploadToken(issued.token),
        userId: 'user-1',
        clientId: 'client-1',
        projectId: PROJECT_ID,
        purpose: PURPOSE,
        fileName: '見積書.pdf',
        contentType: 'application/pdf',
        issuedAt: NOW,
        expiresAt: issued.expiresAt,
      },
    });
    const [entry, client] = auditLogService.createLog.mock.calls[0] ?? [];
    // 行と監査は同じ取引
    expect(client).toBe(tx);
    expect(entry).toMatchObject({
      action: 'CONNECTOR_UPLOAD_ISSUED',
      actorId: 'user-1',
      targetType: 'Project',
      targetId: PROJECT_ID,
      metadata: {
        externalClientId: 'client-1',
        projectId: PROJECT_ID,
        purpose: PURPOSE,
        expiresAt: issued.expiresAt.toISOString(),
        slotId: issued.slotId,
      },
    });
    const serialized = JSON.stringify(entry);
    expect(serialized).not.toContain(issued.token);
    expect(serialized).not.toContain(issued.uploadUrl);
  });

  it('取引が失敗すれば、例外をそのまま投げて結果を返さない', async () => {
    const { service, auditLogService } = setup();
    auditLogService.createLog.mockRejectedValue(new Error('audit down'));

    await expect(
      service.issue(ctx, {
        projectId: PROJECT_ID,
        purpose: PURPOSE,
        fileName: 'a.pdf',
        contentType: 'application/pdf',
      })
    ).rejects.toThrow('audit down');
  });
});

describe('受け取りの前の照合（9.5, 9.6）', () => {
  const valid = {
    slotId: SLOT_ID,
    token: 'token-1',
    contentType: 'application/pdf',
    contentLength: 100,
  };

  it('トークンが無い・空なら 401 で、行を読まない', async () => {
    const { service, slot } = setup();
    await expect(service.beginReceive({ ...valid, token: null })).resolves.toEqual({
      ok: false,
      status: 401,
    });
    await expect(service.beginReceive({ ...valid, token: '' })).resolves.toEqual({
      ok: false,
      status: 401,
    });
    expect(slot.findFirst).not.toHaveBeenCalled();
  });

  it('形の違う識別子は照合せずに 404 にする', async () => {
    const { service, slot } = setup();
    await expect(service.beginReceive({ ...valid, slotId: '../etc' })).resolves.toEqual({
      ok: false,
      status: 404,
    });
    expect(slot.findFirst).not.toHaveBeenCalled();
  });

  it('識別子とトークンの SHA-256 が一致する行が無ければ 404', async () => {
    const { service, slot } = setup();
    await expect(service.beginReceive(valid)).resolves.toEqual({ ok: false, status: 404 });
    expect(slot.findFirst).toHaveBeenCalledWith({
      where: { id: SLOT_ID, tokenHash: hashUploadToken('token-1') },
      select: { contentType: true },
    });
  });

  it.each([
    [{ contentLength: null }, 411],
    [{ contentLength: UPLOAD_SLOT_MAX_BYTES + 1 }, 413],
    [{ contentType: 'image/png' }, 415],
  ] as const)('%o は %i で、行を変えない', async (override, status) => {
    const { service, slot } = setup();
    slot.findFirst.mockResolvedValue({ contentType: 'application/pdf' });

    await expect(service.beginReceive({ ...valid, ...override })).resolves.toEqual({
      ok: false,
      status,
    });
    expect(slot.updateMany).not.toHaveBeenCalled();
  });

  it('上限ちょうどの申告は通し、発行済みかつ期限の前の行だけを受け取り中にする', async () => {
    const { service, slot } = setup();
    slot.findFirst.mockResolvedValue({ contentType: 'application/pdf' });

    await expect(
      service.beginReceive({ ...valid, contentLength: UPLOAD_SLOT_MAX_BYTES }, NOW)
    ).resolves.toEqual({ ok: true, slotId: SLOT_ID });
    expect(slot.updateMany).toHaveBeenCalledWith({
      where: { id: SLOT_ID, status: 'ISSUED', expiresAt: { gt: NOW } },
      data: { status: 'RECEIVING' },
    });
  });

  it('発行済みかつ期限の前でなければ（使用済み・期限切れ・受け取り中）409', async () => {
    const { service, slot } = setup();
    slot.findFirst.mockResolvedValue({ contentType: 'application/pdf' });
    slot.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.beginReceive(valid)).resolves.toEqual({ ok: false, status: 409 });
  });
});

describe('受け取り（9.4, 9.6）', () => {
  it('上限を超える本文は保存せずに 413 にし、受け取り中を失敗にする', async () => {
    const { service, slot, storage } = setup();
    const body = Buffer.alloc(UPLOAD_SLOT_MAX_BYTES + 1);

    await expect(service.completeReceive(SLOT_ID, body, body.length)).resolves.toEqual({
      ok: false,
      status: 413,
    });
    expect(storage.upload).not.toHaveBeenCalled();
    expect(slot.updateMany).toHaveBeenCalledWith({
      where: { id: SLOT_ID, status: 'RECEIVING' },
      data: { status: 'FAILED' },
    });
  });

  it('申告と違う大きさの本文は保存せずに 400 にする', async () => {
    const { service, storage, slot } = setup();

    await expect(service.completeReceive(SLOT_ID, Buffer.from('abc'), 4)).resolves.toEqual({
      ok: false,
      status: 400,
    });
    expect(storage.upload).not.toHaveBeenCalled();
    expect(slot.updateMany.mock.calls[0]?.[0]?.data).toEqual({ status: 'FAILED' });
  });

  it('受け取れたら SHA-256 と大きさを返し、仮置きに保存して上げ済みにする', async () => {
    const { service, storage, slot } = setup();
    const body = Buffer.from('%PDF-1.7 body');

    const result = await service.completeReceive(SLOT_ID, body, body.length);

    const sha256 = createHash('sha256').update(body).digest('hex');
    expect(result).toEqual({ ok: true, slotId: SLOT_ID, sha256, size: body.length });
    expect(storage.upload).toHaveBeenCalledWith(stagingKeyOf(SLOT_ID), body);
    expect(slot.updateMany).toHaveBeenCalledWith({
      where: { id: SLOT_ID, status: 'RECEIVING' },
      data: expect.objectContaining({
        status: 'UPLOADED',
        sizeBytes: body.length,
        sha256,
        storageKey: stagingKeyOf(SLOT_ID),
      }),
    });
  });

  it('保存に失敗したら受け取り中を失敗にして例外を投げ直す', async () => {
    const { service, storage, slot } = setup();
    storage.upload.mockRejectedValue(new Error('s3 down'));

    await expect(service.completeReceive(SLOT_ID, Buffer.from('a'), 1)).rejects.toThrow('s3 down');
    expect(slot.updateMany).toHaveBeenCalledWith({
      where: { id: SLOT_ID, status: 'RECEIVING' },
      data: { status: 'FAILED' },
    });
  });

  it('受け取りの途中で行が消されていたら、置いたファイルを消して例外にする（消せなくても記録して投げる）', async () => {
    const { service, storage, slot, logger } = setup();
    slot.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.completeReceive(SLOT_ID, Buffer.from('a'), 1)).rejects.toThrow(
      'Connector upload slot is no longer receiving'
    );
    expect(storage.delete).toHaveBeenCalledWith(stagingKeyOf(SLOT_ID));
    expect(logger.error).not.toHaveBeenCalled();

    storage.delete.mockRejectedValue(new Error('delete failed'));
    await expect(service.completeReceive(SLOT_ID, Buffer.from('a'), 1)).rejects.toThrow(
      'Connector upload slot is no longer receiving'
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ slotId: SLOT_ID }),
      'Failed to delete connector upload staging file'
    );
  });
});

describe('使用・戻し・使用済み（9.10）', () => {
  const claimInput = { slotId: SLOT_ID, projectId: PROJECT_ID, purpose: PURPOSE } as const;

  it('持ち主・案件・用途・上げ済みの条件で 1 回だけ使用中にし、ファイルを返す', async () => {
    const { service, slot, storage } = setup();
    slot.findUnique.mockResolvedValue({
      storageKey: 'connector-uploads/custom',
      fileName: '見積書.pdf',
      contentType: 'application/pdf',
    });
    storage.get.mockResolvedValue(Buffer.from('file'));

    const result = await service.claim(ctx, claimInput);

    expect(slot.updateMany).toHaveBeenCalledWith({
      where: {
        id: SLOT_ID,
        userId: 'user-1',
        projectId: PROJECT_ID,
        purpose: PURPOSE,
        status: 'UPLOADED',
      },
      data: { status: 'CLAIMED', claimedAt: NOW },
    });
    expect(storage.get).toHaveBeenCalledWith('connector-uploads/custom');
    expect(result).toEqual({
      ok: true,
      value: {
        buffer: Buffer.from('file'),
        originalName: '見積書.pdf',
        mimeType: 'application/pdf',
        size: 4,
      },
    });
  });

  it('条件に合わない（別の利用者を含む）・使用中にした直後に消された行は、同じ UPLOAD_SLOT_UNAVAILABLE', async () => {
    const { service, slot, storage } = setup();
    slot.updateMany.mockResolvedValueOnce({ count: 0 });
    const notMatched = await service.claim(ctx, claimInput);

    const vanished = await service.claim(ctx, claimInput);

    expect(notMatched).toEqual(vanished);
    expect(notMatched).toMatchObject({ ok: false, error: { code: 'UPLOAD_SLOT_UNAVAILABLE' } });
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('格納先が空ならば仮置きの既定の格納先から取り出す。ファイルが無ければ失敗にして使えなくする', async () => {
    const { service, slot, storage, logger } = setup();
    slot.findUnique.mockResolvedValue({
      storageKey: null,
      fileName: 'a.pdf',
      contentType: 'application/pdf',
    });

    const result = await service.claim(ctx, claimInput);

    expect(storage.get).toHaveBeenCalledWith(stagingKeyOf(SLOT_ID));
    expect(result).toMatchObject({ ok: false, error: { code: 'UPLOAD_SLOT_UNAVAILABLE' } });
    expect(slot.updateMany).toHaveBeenLastCalledWith({
      where: { id: SLOT_ID, status: 'CLAIMED' },
      data: { status: 'FAILED' },
    });
    expect(logger.warn).toHaveBeenCalledWith(
      { slotId: SLOT_ID },
      'connector upload staging file is missing'
    );
  });

  it('取り出しの一時の失敗は上げ済みに戻して例外を投げ直す（やり直せる）', async () => {
    const { service, slot, storage } = setup();
    slot.findUnique.mockResolvedValue({
      storageKey: null,
      fileName: 'a.pdf',
      contentType: 'application/pdf',
    });
    storage.get.mockRejectedValue(new Error('s3 timeout'));

    await expect(service.claim(ctx, claimInput)).rejects.toThrow('s3 timeout');
    expect(slot.updateMany).toHaveBeenLastCalledWith({
      where: { id: SLOT_ID, status: 'CLAIMED' },
      data: { status: 'UPLOADED', claimedAt: null },
    });
  });

  it('使用済みにして仮置きを消す。行が先に消されていても既定の格納先を消し、消せなくても記録して続ける', async () => {
    const { service, slot, storage, logger } = setup();
    slot.findUnique.mockResolvedValueOnce({ storageKey: 'connector-uploads/custom' });

    await service.consume(SLOT_ID);
    expect(slot.updateMany).toHaveBeenCalledWith({
      where: { id: SLOT_ID, status: 'CLAIMED' },
      data: { status: 'CONSUMED', consumedAt: expect.any(Date) },
    });
    expect(storage.delete).toHaveBeenLastCalledWith('connector-uploads/custom');

    slot.updateMany.mockResolvedValue({ count: 0 });
    storage.delete.mockRejectedValue(new Error('delete failed'));
    await expect(service.consume(OTHER_SLOT_ID)).resolves.toBeUndefined();
    expect(storage.delete).toHaveBeenLastCalledWith(stagingKeyOf(OTHER_SLOT_ID));
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ slotId: OTHER_SLOT_ID }),
      'Failed to delete connector upload staging file'
    );
  });
});

describe('後始末（9.9）', () => {
  function purgeSetup(batches: Array<Array<{ id: string; storageKey: string | null }>>) {
    const slot = fakeSlotTable();
    for (const batch of batches) {
      slot.findMany.mockResolvedValueOnce(batch);
    }
    slot.findMany.mockResolvedValue([]);
    return { slot, prisma: { connectorUploadSlot: slot } as unknown as PrismaClient };
  }

  it('発行から 1 時間を過ぎ、使用中から 5 分の間でない行を対象にする', async () => {
    const { slot, prisma } = purgeSetup([]);
    const storage = { delete: vi.fn() };

    await expect(purgeExpiredUploadSlots({ prisma, storage }, NOW)).resolves.toEqual({
      removedRows: 0,
      removedFiles: 0,
      failedRows: 0,
    });
    expect(slot.findMany).toHaveBeenCalledWith({
      where: {
        issuedAt: { lt: new Date(NOW.getTime() - UPLOAD_SLOT_RETENTION_MS) },
        OR: [
          { status: { not: 'CLAIMED' } },
          { claimedAt: null },
          { claimedAt: { lt: new Date(NOW.getTime() - UPLOAD_SLOT_CLAIM_GRACE_MS) } },
        ],
      },
      select: { id: true, storageKey: true },
      orderBy: { id: 'asc' },
      take: 100,
    });
  });

  it('1 行ずつ失敗にしてからファイルと行を消し、読んだ後に条件から外れた行は飛ばし、消せない行は残す', async () => {
    const rows = [
      { id: 'a', storageKey: 'connector-uploads/a' },
      { id: 'b', storageKey: null },
      { id: 'c', storageKey: 'connector-uploads/c' },
      { id: 'd', storageKey: 'other/d' },
    ];
    const { slot, prisma } = purgeSetup([rows.slice(0, 2), rows.slice(2)]);
    // c は読んだ後に使用中になった
    slot.updateMany.mockImplementation(async ({ where }: { where: { AND: unknown[] } }) => ({
      count: (where.AND[1] as { id: string }).id === 'c' ? 0 : 1,
    }));
    const storage = {
      delete: vi.fn(async (key: string) => {
        if (key === 'other/d') throw new Error('delete failed');
      }),
    };
    const logger = { error: vi.fn() };

    const result = await purgeExpiredUploadSlots({ prisma, storage, logger, batchSize: 2 }, NOW);

    expect(result).toEqual({ removedRows: 2, removedFiles: 1, failedRows: 1 });
    // 2 回目の問い合わせは前の回の最後の識別子より後から読む
    expect(slot.findMany.mock.calls[1]?.[0]?.where).toEqual({
      AND: [expect.any(Object), { id: { gt: 'b' } }],
    });
    expect(slot.updateMany).toHaveBeenCalledWith({
      where: { AND: [expect.any(Object), { id: 'a' }] },
      data: { status: 'FAILED' },
    });
    expect(storage.delete.mock.calls.map(([key]) => key)).toEqual([
      'connector-uploads/a',
      'connector-uploads/b',
      'connector-uploads/d',
      'other/d',
    ]);
    expect(slot.deleteMany.mock.calls.map(([arg]) => arg)).toEqual([
      { where: { id: 'a' } },
      { where: { id: 'b' } },
    ]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ slotId: 'd' }),
      'Failed to delete connector upload staging file'
    );
  });

  it('サービスの後始末は同じ DB と保存先で後始末を行う', async () => {
    const { service, slot, storage } = setup();
    slot.findMany.mockResolvedValueOnce([{ id: SLOT_ID, storageKey: stagingKeyOf(SLOT_ID) }]);

    await expect(service.purgeExpired(NOW)).resolves.toEqual({
      removedRows: 1,
      removedFiles: 1,
      failedRows: 0,
    });
    expect(storage.delete).toHaveBeenCalledWith(stagingKeyOf(SLOT_ID));
  });
});
