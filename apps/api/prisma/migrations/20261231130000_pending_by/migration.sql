-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "pending_by" UUID,
ADD COLUMN     "pending_by_name" TEXT;
