-- CreateEnum
CREATE TYPE "InspectorEntryType" AS ENUM ('REQUEST', 'QUERY', 'JOB', 'NOTIFICATION', 'EXCEPTION');

-- CreateTable
CREATE TABLE "inspector_entries" (
    "id" UUID NOT NULL,
    "type" "InspectorEntryType" NOT NULL,
    "batch_id" TEXT,
    "firm_id" UUID,
    "user_id" UUID,
    "summary" TEXT NOT NULL,
    "status" TEXT,
    "duration_ms" DOUBLE PRECISION,
    "content" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspector_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inspector_entries_type_created_at_idx" ON "inspector_entries"("type", "created_at" DESC);

-- CreateIndex
CREATE INDEX "inspector_entries_batch_id_idx" ON "inspector_entries"("batch_id");

-- CreateIndex
CREATE INDEX "inspector_entries_created_at_idx" ON "inspector_entries"("created_at");
