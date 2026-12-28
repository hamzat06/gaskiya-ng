-- AlterTable
ALTER TABLE "enterprise_enquiries" ADD COLUMN     "handled_at" TIMESTAMPTZ(3),
ADD COLUMN     "handled_by_id" UUID,
ADD COLUMN     "handled_by_name" TEXT;

-- CreateTable
CREATE TABLE "operator_users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "totp_secret" TEXT,
    "totp_enabled_at" TIMESTAMPTZ(3),
    "totp_last_step" INTEGER,
    "disabled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "operator_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operator_refresh_tokens" (
    "id" UUID NOT NULL,
    "operator_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "replaced_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operator_refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operator_audit_logs" (
    "id" UUID NOT NULL,
    "operator_id" UUID,
    "operator_name" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "firm_id" UUID,
    "target" TEXT,
    "reason" TEXT,
    "detail" JSONB,
    "ip" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operator_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backup_runs" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "bytes" BIGINT,
    "error" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "backup_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "operator_users_email_key" ON "operator_users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "operator_refresh_tokens_token_hash_key" ON "operator_refresh_tokens"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "operator_refresh_tokens_replaced_by_id_key" ON "operator_refresh_tokens"("replaced_by_id");

-- CreateIndex
CREATE INDEX "operator_refresh_tokens_operator_id_idx" ON "operator_refresh_tokens"("operator_id");

-- CreateIndex
CREATE INDEX "operator_refresh_tokens_family_id_idx" ON "operator_refresh_tokens"("family_id");

-- CreateIndex
CREATE INDEX "operator_audit_logs_created_at_idx" ON "operator_audit_logs"("created_at");

-- CreateIndex
CREATE INDEX "operator_audit_logs_firm_id_created_at_idx" ON "operator_audit_logs"("firm_id", "created_at");

-- CreateIndex
CREATE INDEX "backup_runs_started_at_idx" ON "backup_runs"("started_at");

-- CreateIndex
CREATE INDEX "notification_logs_channel_created_at_idx" ON "notification_logs"("channel", "created_at");

-- AddForeignKey
ALTER TABLE "operator_refresh_tokens" ADD CONSTRAINT "operator_refresh_tokens_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "operator_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Operator audit log is insert-only, enforced by the database for every role
CREATE OR REPLACE FUNCTION operator_audit_logs_block_changes() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'operator_audit_logs is insert-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER operator_audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON "operator_audit_logs"
  FOR EACH ROW EXECUTE FUNCTION operator_audit_logs_block_changes();
CREATE TRIGGER operator_audit_logs_no_truncate
  BEFORE TRUNCATE ON "operator_audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION operator_audit_logs_block_changes();
