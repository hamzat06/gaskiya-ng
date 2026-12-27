-- CreateEnum
CREATE TYPE "CheckoutStatus" AS ENUM ('PENDING', 'PAID', 'FAILED');

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "authorization_code" TEXT,
ADD COLUMN     "billing_email" TEXT,
ADD COLUMN     "card_brand" TEXT,
ADD COLUMN     "card_expires" TEXT,
ADD COLUMN     "card_last4" TEXT,
ADD COLUMN     "pending_cancel_invite_ids" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "pending_deactivate_ids" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "pending_interval" "BillingInterval";

-- CreateTable
CREATE TABLE "billing_checkouts" (
    "id" UUID NOT NULL,
    "firm_id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "plan" "Plan" NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "amount_kobo" INTEGER NOT NULL,
    "email" TEXT NOT NULL,
    "deactivate_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "cancel_invite_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "status" "CheckoutStatus" NOT NULL DEFAULT 'PENDING',
    "created_by_id" UUID NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "paid_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_checkouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_events" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "firm_id" UUID,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "billing_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_checkouts_reference_key" ON "billing_checkouts"("reference");

-- CreateIndex
CREATE INDEX "billing_checkouts_firm_id_created_at_idx" ON "billing_checkouts"("firm_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "billing_events_key_key" ON "billing_events"("key");

-- CreateIndex
CREATE INDEX "billing_events_received_at_idx" ON "billing_events"("received_at");

-- AddForeignKey
ALTER TABLE "billing_checkouts" ADD CONSTRAINT "billing_checkouts_firm_id_fkey" FOREIGN KEY ("firm_id") REFERENCES "firms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
