-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "renewal_lock_until" TIMESTAMPTZ(3);
