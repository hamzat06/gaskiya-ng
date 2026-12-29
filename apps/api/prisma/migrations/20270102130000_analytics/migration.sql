-- AlterTable
ALTER TABLE "cases" ADD COLUMN     "closed_at" TIMESTAMPTZ(3),
ADD COLUMN     "closed_at_estimated" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "cases_firm_id_created_at_idx" ON "cases"("firm_id", "created_at");

-- CreateIndex
CREATE INDEX "cases_firm_id_closed_at_idx" ON "cases"("firm_id", "closed_at");

-- CreateIndex
CREATE INDEX "hearings_firm_id_date_idx" ON "hearings"("firm_id", "date");

-- CreateIndex
CREATE INDEX "invoices_firm_id_issue_date_idx" ON "invoices"("firm_id", "issue_date");

-- CreateIndex
CREATE INDEX "payments_firm_id_paid_on_idx" ON "payments"("firm_id", "paid_on");

-- Backfill: a closed case's closing date is the last time the audit log saw it change to Closed
-- (same firm). Cases with no such entry (created or imported closed) get their last update,
-- marked estimated: Analytics leaves those out of "Average time to close".
UPDATE "cases" AS c
SET "closed_at" = a."created_at", "closed_at_estimated" = false
FROM (
  SELECT DISTINCT ON ("firm_id", "entity_id") "firm_id", "entity_id", "created_at"
  FROM "audit_logs"
  WHERE "entity" = 'case' AND "action" = 'case.updated'
    AND "changes" -> 'status' ->> 'to' = 'CLOSED'
  ORDER BY "firm_id", "entity_id", "created_at" DESC
) AS a
WHERE c."status" = 'CLOSED' AND a."firm_id" = c."firm_id" AND a."entity_id" = c."id"::text;

UPDATE "cases"
SET "closed_at" = "updated_at", "closed_at_estimated" = true
WHERE "status" = 'CLOSED' AND "closed_at" IS NULL;
