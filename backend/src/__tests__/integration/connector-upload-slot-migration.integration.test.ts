/**
 * @fileoverview 1 回限りのアップロード先の migration の統合検証（claude-connector タスク 1.2）
 *
 * 確かめること:
 * - 9.2: 利用者・外部アプリ・案件・用途・期限・大きさ・指紋を持つ表があり、状態は 6 値で既定は ISSUED
 * - 9.5: トークンの SHA-256 は一意（同じトークンの行を二つ作れない）
 * - 発行の日時と、利用者と状態の組に索引がある
 * - migration を空の DB へ全件の順で適用でき、やり直せる
 *
 * Design: claude-connector > Data Models > Physical Data Model（ConnectorUploadSlot）
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { createHash, randomUUID } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { resolve } from 'path';
import pg from 'pg';
import { validateEnv } from '../../config/env.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';

// 環境変数を初期化（サービスのインポート前に実行）
validateEnv();

import getPrismaClient from '../../db.js';

const MARK = 'test-connector12-migration';
const MIGRATION_NAME = '20261128000000_connector_upload_slots';
const TABLE = 'connector_upload_slots';
const MIGRATIONS_DIR = resolve(__dirname, '../../../prisma/migrations');

function migrationNames(): string[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function migrationSql(name: string): string {
  return readFileSync(resolve(MIGRATIONS_DIR, name, 'migration.sql'), 'utf-8');
}

function databaseUrl(databaseName: string): string {
  const url = new URL(process.env.DATABASE_URL as string);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

/** 一時的な DB を作り、終わったら必ず消す */
async function withTemporaryDatabase(
  admin: pg.Pool,
  run: (client: pg.Client) => Promise<void>
): Promise<void> {
  const databaseName = `connector12_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  const client = new pg.Client({ connectionString: databaseUrl(databaseName) });
  try {
    await client.connect();
    await run(client);
  } finally {
    await client.end().catch(() => undefined);
    await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  }
}

function tokenHash(): string {
  return createHash('sha256').update(`${MARK}-${randomUUID()}`).digest('hex');
}

type ColumnRow = { column_name: string; data_type: string; is_nullable: string };

async function columns(client: pg.Pool | pg.Client): Promise<ColumnRow[]> {
  const result = await client.query<ColumnRow>(
    `SELECT column_name, data_type, is_nullable FROM information_schema.columns
     WHERE table_name = $1 ORDER BY column_name`,
    [TABLE]
  );
  return result.rows;
}

async function indexNames(client: pg.Pool | pg.Client): Promise<string[]> {
  const result = await client.query<{ indexname: string }>(
    `SELECT indexname FROM pg_indexes WHERE tablename = $1`,
    [TABLE]
  );
  return result.rows.map((row) => row.indexname);
}

const EXPECTED_COLUMNS: ColumnRow[] = [
  { column_name: 'claimed_at', data_type: 'timestamp without time zone', is_nullable: 'YES' },
  { column_name: 'client_id', data_type: 'text', is_nullable: 'NO' },
  { column_name: 'consumed_at', data_type: 'timestamp without time zone', is_nullable: 'YES' },
  { column_name: 'content_type', data_type: 'text', is_nullable: 'NO' },
  { column_name: 'expires_at', data_type: 'timestamp without time zone', is_nullable: 'NO' },
  { column_name: 'file_name', data_type: 'text', is_nullable: 'NO' },
  { column_name: 'id', data_type: 'text', is_nullable: 'NO' },
  { column_name: 'issued_at', data_type: 'timestamp without time zone', is_nullable: 'NO' },
  { column_name: 'project_id', data_type: 'text', is_nullable: 'NO' },
  { column_name: 'purpose', data_type: 'text', is_nullable: 'NO' },
  { column_name: 'sha256', data_type: 'text', is_nullable: 'YES' },
  { column_name: 'size_bytes', data_type: 'integer', is_nullable: 'YES' },
  { column_name: 'status', data_type: 'USER-DEFINED', is_nullable: 'NO' },
  { column_name: 'storage_key', data_type: 'text', is_nullable: 'YES' },
  { column_name: 'token_hash', data_type: 'text', is_nullable: 'NO' },
  { column_name: 'uploaded_at', data_type: 'timestamp without time zone', is_nullable: 'YES' },
  { column_name: 'user_id', data_type: 'text', is_nullable: 'NO' },
];

const EXPECTED_INDEXES = [
  'connector_upload_slots_pkey',
  'connector_upload_slots_token_hash_key',
  'connector_upload_slots_issued_at_idx',
  'connector_upload_slots_user_id_status_idx',
];

describe('1 回限りのアップロード先の migration（統合・実 DB）', () => {
  let prisma: PrismaClient;
  let pool: pg.Pool;

  function createSlot(hash: string) {
    return prisma.connectorUploadSlot.create({
      data: {
        tokenHash: hash,
        userId: `${MARK}-user`,
        clientId: `${MARK}-client`,
        projectId: `${MARK}-project`,
        purpose: 'received_quotation_original',
        fileName: 'quote.pdf',
        contentType: 'application/pdf',
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      },
    });
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  });

  afterEach(async () => {
    await prisma.connectorUploadSlot.deleteMany({ where: { userId: `${MARK}-user` } });
  });

  afterAll(async () => {
    await pool.end();
  });

  describe('表の形（9.2）', () => {
    /**
     * @requirement claude-connector/REQ-9.2
     */
    it('設計の列が設計の型と NULL の可否で存在する', async () => {
      expect(await columns(pool)).toEqual(EXPECTED_COLUMNS);
    });

    /**
     * @requirement claude-connector/REQ-9.2
     */
    it('状態の enum は 6 値を順に持つ', async () => {
      const result = await pool.query<{ enumlabel: string }>(
        `SELECT e.enumlabel FROM pg_enum e
         JOIN pg_type t ON t.oid = e.enumtypid
         WHERE t.typname = 'ConnectorUploadSlotStatus'
         ORDER BY e.enumsortorder`
      );
      expect(result.rows.map((row) => row.enumlabel)).toEqual([
        'ISSUED',
        'RECEIVING',
        'UPLOADED',
        'CLAIMED',
        'CONSUMED',
        'FAILED',
      ]);
    });

    /**
     * @requirement claude-connector/REQ-9.2
     */
    it('発行した行は状態が ISSUED・発行の日時が入り、受け取りの欄は空になる', async () => {
      const before = new Date();
      const slot = await createSlot(tokenHash());

      expect(slot.status).toBe('ISSUED');
      expect(slot.issuedAt.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
      expect(slot.sizeBytes).toBeNull();
      expect(slot.sha256).toBeNull();
      expect(slot.storageKey).toBeNull();
      expect(slot.uploadedAt).toBeNull();
      expect(slot.claimedAt).toBeNull();
      expect(slot.consumedAt).toBeNull();
    });

    it('enum に無い状態は保存できない', async () => {
      const error = await pool
        .query(
          `INSERT INTO "${TABLE}"
           ("id", "token_hash", "user_id", "client_id", "project_id", "purpose",
            "file_name", "content_type", "status", "expires_at")
           VALUES ($1, $2, 'u', 'c', 'p', 'received_quotation_original',
                   'a.pdf', 'application/pdf', 'EXPIRED', now())`,
          [randomUUID(), tokenHash()]
        )
        .catch((e: unknown) => e);
      expect((error as { code?: string }).code).toBe('22P02');
    });
  });

  describe('一意の制約と索引（9.5）', () => {
    /**
     * @requirement claude-connector/REQ-9.5
     */
    it('同じトークンの SHA-256 の行は二つ作れない', async () => {
      const hash = tokenHash();
      await createSlot(hash);

      const error = await createSlot(hash).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      expect((error as Prisma.PrismaClientKnownRequestError).code).toBe('P2002');
    });

    it('一意の鍵・発行の日時・利用者と状態の組に索引がある', async () => {
      expect(await indexNames(pool)).toEqual(expect.arrayContaining(EXPECTED_INDEXES));

      const result = await pool.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = $1`,
        [TABLE]
      );
      const defs = new Map(result.rows.map((row) => [row.indexname, row.indexdef]));
      expect(defs.get('connector_upload_slots_token_hash_key')).toMatch(
        /CREATE UNIQUE INDEX .* \(token_hash\)/
      );
      expect(defs.get('connector_upload_slots_issued_at_idx')).toMatch(/\(issued_at\)/);
      expect(defs.get('connector_upload_slots_user_id_status_idx')).toMatch(/\(user_id, status\)/);
    });
  });

  describe('migration の適用', () => {
    it('空の DB へ全ての migration を順に適用でき、やり直しても失敗しない', async () => {
      const names = migrationNames();
      expect(names).toContain(MIGRATION_NAME);

      await withTemporaryDatabase(pool, async (client) => {
        for (const name of names) {
          await client.query(migrationSql(name));
        }
        expect(await columns(client)).toEqual(EXPECTED_COLUMNS);
        expect(await indexNames(client)).toEqual(expect.arrayContaining(EXPECTED_INDEXES));

        await client.query(migrationSql(MIGRATION_NAME));
        expect(await indexNames(client)).toEqual(expect.arrayContaining(EXPECTED_INDEXES));
      });
    }, 120_000);
  });
});
