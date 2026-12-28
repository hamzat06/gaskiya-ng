-- AlterTable
ALTER TABLE "firms" ADD COLUMN     "expired_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "paystack_plan_code" TEXT,
ADD COLUMN     "renewal_switch_code" TEXT,
ADD COLUMN     "renewal_switch_plan_code" TEXT,
ADD COLUMN     "renewal_switch_token" TEXT;

-- Firms already expired: count their 30 days from now (the founding-price rule starts today).
UPDATE "firms" SET "expired_at" = now() WHERE "subscription_status" = 'EXPIRED';
