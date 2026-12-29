-- CreateTable
CREATE TABLE "metric_snapshots" (
    "date" TEXT NOT NULL,
    "total_firms" INTEGER NOT NULL,
    "trials" INTEGER NOT NULL,
    "paying" INTEGER NOT NULL,
    "mrr_kobo" BIGINT NOT NULL,
    "at_risk_kobo" BIGINT,
    "signups" INTEGER NOT NULL,
    "conversions" INTEGER NOT NULL,
    "cancellations" INTEGER NOT NULL,
    "estimated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "metric_snapshots_pkey" PRIMARY KEY ("date")
);
