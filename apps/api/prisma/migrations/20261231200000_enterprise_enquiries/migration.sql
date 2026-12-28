-- CreateTable
CREATE TABLE "enterprise_enquiries" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "firm_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "firm_size" TEXT NOT NULL,
    "message" TEXT,
    "firm_id" UUID,
    "user_id" UUID,
    "ip" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enterprise_enquiries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "enterprise_enquiries_created_at_idx" ON "enterprise_enquiries"("created_at");
