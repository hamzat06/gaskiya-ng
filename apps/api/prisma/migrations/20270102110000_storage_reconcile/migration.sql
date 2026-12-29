-- CreateEnum
CREATE TYPE "StoredFileKind" AS ENUM ('DOCUMENT', 'LOGO', 'IMPORT', 'EXPORT');

-- CreateTable
CREATE TABLE "pending_uploads" (
    "id" UUID NOT NULL,
    "firm_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "kind" "StoredFileKind" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pending_uploads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storage_checks" (
    "id" UUID NOT NULL,
    "dry_run" BOOLEAN NOT NULL,
    "status" TEXT NOT NULL,
    "objects" INTEGER NOT NULL DEFAULT 0,
    "orphans" INTEGER NOT NULL DEFAULT 0,
    "orphan_bytes" BIGINT NOT NULL DEFAULT 0,
    "deleted" INTEGER NOT NULL DEFAULT 0,
    "missing" JSONB NOT NULL DEFAULT '[]',
    "missing_total" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "storage_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pending_uploads_storage_key_key" ON "pending_uploads"("storage_key");

-- CreateIndex
CREATE INDEX "pending_uploads_firm_id_idx" ON "pending_uploads"("firm_id");

-- CreateIndex
CREATE INDEX "pending_uploads_created_at_idx" ON "pending_uploads"("created_at");

-- CreateIndex
CREATE INDEX "storage_checks_started_at_idx" ON "storage_checks"("started_at");

-- AddForeignKey
ALTER TABLE "pending_uploads" ADD CONSTRAINT "pending_uploads_firm_id_fkey" FOREIGN KEY ("firm_id") REFERENCES "firms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

