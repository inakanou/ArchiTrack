-- connector の 1 回限りのアップロード先（claude-connector タスク 1.2、要件9.2, 9.5）。
-- 新しい表と状態の enum を足すだけで、既存の行は変えない。
-- IF NOT EXISTS と重複時に何もしない enum の作成で、やり直せる。

-- 1. 状態。ISSUED → RECEIVING → UPLOADED ⇄ CLAIMED → CONSUMED。RECEIVING → FAILED もある
DO $$
BEGIN
    CREATE TYPE "ConnectorUploadSlotStatus" AS ENUM ('ISSUED', 'RECEIVING', 'UPLOADED', 'CLAIMED', 'CONSUMED', 'FAILED');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END
$$;

-- 2. アップロード先。トークンの値は持たず、SHA-256 の 16 進だけを一意の鍵に持つ。
-- 短命の行で後始末が消すため、利用者・案件への外部キーは持たない
CREATE TABLE IF NOT EXISTS "connector_upload_slots" (
    "id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "status" "ConnectorUploadSlotStatus" NOT NULL DEFAULT 'ISSUED',
    "size_bytes" INTEGER,
    "sha256" TEXT,
    "storage_key" TEXT,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "uploaded_at" TIMESTAMP(3),
    "claimed_at" TIMESTAMP(3),
    "consumed_at" TIMESTAMP(3),

    CONSTRAINT "connector_upload_slots_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "connector_upload_slots_token_hash_key" ON "connector_upload_slots"("token_hash");
CREATE INDEX IF NOT EXISTS "connector_upload_slots_issued_at_idx" ON "connector_upload_slots"("issued_at");
CREATE INDEX IF NOT EXISTS "connector_upload_slots_user_id_status_idx" ON "connector_upload_slots"("user_id", "status");
