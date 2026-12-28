-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'WITHHOLDING_TAX';

-- AlterTable
ALTER TABLE "firms" ADD COLUMN     "bank_account_name" TEXT,
ADD COLUMN     "bank_account_number" TEXT,
ADD COLUMN     "bank_name" TEXT,
ADD COLUMN     "invoice_due_days" INTEGER NOT NULL DEFAULT 14,
ADD COLUMN     "invoice_footer" TEXT,
ADD COLUMN     "invoice_prefix" TEXT NOT NULL DEFAULT 'INV',
ADD COLUMN     "invoice_reminders" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "invoice_vat_default" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "staff_invoices" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tax_id" TEXT;

-- AlterTable
ALTER TABLE "invoices" DROP COLUMN "issued_at",
ADD COLUMN     "bill_to" JSONB,
ADD COLUMN     "cancel_reason" TEXT,
ADD COLUMN     "cancelled_at" TIMESTAMPTZ(3),
ADD COLUMN     "cancelled_by" UUID,
ADD COLUMN     "cancelled_by_name" TEXT,
ADD COLUMN     "case_title" TEXT,
ADD COLUMN     "duplicated_from" UUID,
ADD COLUMN     "emailed_at" TIMESTAMPTZ(3),
ADD COLUMN     "issue_date" DATE NOT NULL,
ADD COLUMN     "issuer" JSONB,
ADD COLUMN     "last_reminder_at" TIMESTAMPTZ(3),
ADD COLUMN     "note" TEXT,
ADD COLUMN     "reminders_off" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reminders_sent" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sent_at" TIMESTAMPTZ(3),
ADD COLUMN     "sent_by" UUID,
ADD COLUMN     "sent_by_name" TEXT,
ADD COLUMN     "seq" INTEGER,
ADD COLUMN     "vat_rate_bp" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "year" INTEGER,
ALTER COLUMN "number" DROP NOT NULL,
ALTER COLUMN "due_date" SET NOT NULL;

-- AlterTable
ALTER TABLE "payments" DROP COLUMN "paid_at",
ADD COLUMN     "note" TEXT,
ADD COLUMN     "paid_on" DATE NOT NULL,
ADD COLUMN     "reference" TEXT,
ADD COLUMN     "reversal_note" TEXT,
ADD COLUMN     "reversed_at" TIMESTAMPTZ(3),
ADD COLUMN     "reversed_by" UUID,
ADD COLUMN     "reversed_by_name" TEXT;

-- CreateIndex
CREATE INDEX "invoices_firm_id_client_id_idx" ON "invoices"("firm_id", "client_id");

-- CreateIndex
CREATE INDEX "invoices_firm_id_case_id_idx" ON "invoices"("firm_id", "case_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_firm_id_year_seq_key" ON "invoices"("firm_id", "year", "seq");

-- Money can't go wrong in the database either.
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_positive" CHECK ("amount_kobo" > 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_paid_within_total" CHECK ("amount_paid_kobo" >= 0 AND "amount_paid_kobo" <= "total_kobo");
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_totals_add_up" CHECK ("total_kobo" = "subtotal_kobo" + "vat_kobo" AND "subtotal_kobo" >= 0 AND "vat_kobo" >= 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_numbered_when_sent" CHECK (("status" = 'DRAFT') = ("number" IS NULL));
