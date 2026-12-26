-- Second migration, applied right after Prisma's generated init migration.

-- 1. Extensions
CREATE EXTENSION IF NOT EXISTS vector;   -- smart search later (SearchChunk is not created yet)

-- 2. DocumentText.tsv: generated tsvector + GIN index (app never writes it)
ALTER TABLE "document_texts" DROP COLUMN IF EXISTS "tsv";
ALTER TABLE "document_texts"
  ADD COLUMN "tsv" tsvector
  GENERATED ALWAYS AS (to_tsvector('english', coalesce("content", ''))) STORED;
CREATE INDEX "document_texts_tsv_idx" ON "document_texts" USING GIN ("tsv");

-- 3. Audit log is insert-only, enforced by the database for every role
CREATE OR REPLACE FUNCTION audit_logs_block_changes() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is insert-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_block_changes();
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_block_changes();
