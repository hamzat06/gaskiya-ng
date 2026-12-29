-- CreateEnum
CREATE TYPE "StoragePackSize" AS ENUM ('PACK_25GB', 'PACK_100GB');

-- CreateEnum
CREATE TYPE "StoragePackStatus" AS ENUM ('PENDING', 'ACTIVE', 'NON_RENEWING', 'PAST_DUE', 'ENDED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SubscriptionPaymentKind" ADD VALUE 'PACK_NEW';
ALTER TYPE "SubscriptionPaymentKind" ADD VALUE 'PACK_RENEWAL';

-- AlterTable
ALTER TABLE "subscription_payments" ADD COLUMN     "pack_size" "StoragePackSize",
ALTER COLUMN "plan" DROP NOT NULL;

-- CreateTable
CREATE TABLE "storage_packs" (
    "id" UUID NOT NULL,
    "firm_id" UUID NOT NULL,
    "size" "StoragePackSize" NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "status" "StoragePackStatus" NOT NULL DEFAULT 'PENDING',
    "reference" TEXT NOT NULL,
    "paystack_subscription_code" TEXT,
    "paystack_email_token" TEXT,
    "paystack_plan_code" TEXT,
    "paid_until" TIMESTAMPTZ(3),
    "grace_until" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "created_by" UUID,
    "created_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "storage_packs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "storage_packs_reference_key" ON "storage_packs"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "storage_packs_paystack_subscription_code_key" ON "storage_packs"("paystack_subscription_code");

-- CreateIndex
CREATE INDEX "storage_packs_firm_id_status_idx" ON "storage_packs"("firm_id", "status");

-- AddForeignKey
ALTER TABLE "storage_packs" ADD CONSTRAINT "storage_packs_firm_id_fkey" FOREIGN KEY ("firm_id") REFERENCES "firms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
