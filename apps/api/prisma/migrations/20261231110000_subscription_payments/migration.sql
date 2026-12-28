-- CreateEnum
CREATE TYPE "SubscriptionPaymentKind" AS ENUM ('NEW_PLAN', 'UPGRADE', 'RENEWAL');

-- CreateTable
CREATE TABLE "subscription_payments" (
    "id" UUID NOT NULL,
    "firm_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "kind" "SubscriptionPaymentKind" NOT NULL,
    "plan" "Plan" NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "amount_kobo" BIGINT NOT NULL,
    "reference" TEXT,
    "card_brand" TEXT,
    "card_last4" TEXT,
    "paid_by" UUID,
    "paid_by_name" TEXT,
    "paid_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "subscription_payments_firm_id_paid_at_idx" ON "subscription_payments"("firm_id", "paid_at");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_payments_firm_id_key_key" ON "subscription_payments"("firm_id", "key");

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_firm_id_fkey" FOREIGN KEY ("firm_id") REFERENCES "firms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
