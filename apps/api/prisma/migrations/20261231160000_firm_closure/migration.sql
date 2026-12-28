-- AlterTable
ALTER TABLE "firms" ADD COLUMN     "closed_at" TIMESTAMPTZ(3),
ADD COLUMN     "closed_by_id" UUID,
ADD COLUMN     "closed_by_name" TEXT,
ADD COLUMN     "purge_after" TIMESTAMPTZ(3),
ADD COLUMN     "purged_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "firms_purge_after_idx" ON "firms"("purge_after");
