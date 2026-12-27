-- Trigram matching for search and the conflict check (2 Jan).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- AlterTable
ALTER TABLE "memberships" ADD COLUMN     "notifications_reviewed_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "case_parties_name_trgm_idx" ON "case_parties" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "cases_title_trgm_idx" ON "cases" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "clients_name_trgm_idx" ON "clients" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "documents_file_name_trgm_idx" ON "documents" USING GIN ("file_name" gin_trgm_ops);
