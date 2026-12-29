-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('CHECKING', 'READY', 'IMPORTING', 'DONE', 'FAILED', 'CANCELLED', 'EXPIRED', 'UNDONE');

-- CreateEnum
CREATE TYPE "ExportKind" AS ENUM ('CLIENTS', 'CASES', 'HEARINGS', 'INVOICES', 'EVERYTHING');

-- CreateEnum
CREATE TYPE "ExportStatus" AS ENUM ('QUEUED', 'RUNNING', 'READY', 'FAILED', 'EXPIRED');

-- AlterTable
ALTER TABLE "cases" ADD COLUMN     "import_id" UUID;

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "import_id" UUID;

-- AlterTable
ALTER TABLE "firms" ADD COLUMN     "lawyers_export_clients" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "data_imports" (
    "id" UUID NOT NULL,
    "firm_id" UUID NOT NULL,
    "status" "ImportStatus" NOT NULL DEFAULT 'CHECKING',
    "file_name" TEXT NOT NULL,
    "file_key" TEXT,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "stage" TEXT,
    "preview" JSONB,
    "choices" JSONB,
    "counts" JSONB,
    "error" TEXT,
    "created_by" UUID,
    "created_by_name" TEXT NOT NULL,
    "membership_id" UUID NOT NULL,
    "confirmed_at" TIMESTAMPTZ(3),
    "confirmed_by_name" TEXT,
    "finished_at" TIMESTAMPTZ(3),
    "undone_at" TIMESTAMPTZ(3),
    "undone_by_name" TEXT,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "data_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_exports" (
    "id" UUID NOT NULL,
    "firm_id" UUID NOT NULL,
    "kind" "ExportKind" NOT NULL,
    "filters" JSONB,
    "status" "ExportStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "row_count" INTEGER,
    "file_key" TEXT,
    "file_name" TEXT NOT NULL,
    "error" TEXT,
    "requested_by" UUID,
    "requested_by_name" TEXT NOT NULL,
    "membership_id" UUID NOT NULL,
    "finished_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "data_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "data_imports_firm_id_created_at_idx" ON "data_imports"("firm_id", "created_at");

-- CreateIndex
CREATE INDEX "data_imports_status_expires_at_idx" ON "data_imports"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "data_imports_firm_id_id_key" ON "data_imports"("firm_id", "id");

-- CreateIndex
CREATE INDEX "data_exports_firm_id_created_at_idx" ON "data_exports"("firm_id", "created_at");

-- CreateIndex
CREATE INDEX "data_exports_status_expires_at_idx" ON "data_exports"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "data_exports_firm_id_id_key" ON "data_exports"("firm_id", "id");

-- CreateIndex
CREATE INDEX "cases_import_id_idx" ON "cases"("import_id");

-- CreateIndex
CREATE INDEX "clients_import_id_idx" ON "clients"("import_id");

-- AddForeignKey
ALTER TABLE "data_imports" ADD CONSTRAINT "data_imports_firm_id_fkey" FOREIGN KEY ("firm_id") REFERENCES "firms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_exports" ADD CONSTRAINT "data_exports_firm_id_fkey" FOREIGN KEY ("firm_id") REFERENCES "firms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
