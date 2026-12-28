-- AlterTable
ALTER TABLE "hearings" ADD COLUMN     "client_update" TEXT,
ADD COLUMN     "client_update_by_name" TEXT;

-- CreateTable
CREATE TABLE "case_links" (
    "id" UUID NOT NULL,
    "firm_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "client_title" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "failed_tries" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "last_viewed_at" TIMESTAMPTZ(3),
    "view_count" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "case_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_link_codes" (
    "id" UUID NOT NULL,
    "firm_id" UUID NOT NULL,
    "link_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "case_link_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_link_visits" (
    "id" UUID NOT NULL,
    "firm_id" UUID NOT NULL,
    "link_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "case_link_visits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "case_links_token_hash_key" ON "case_links"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "case_links_firm_id_case_id_key" ON "case_links"("firm_id", "case_id");

-- CreateIndex
CREATE UNIQUE INDEX "case_links_firm_id_id_key" ON "case_links"("firm_id", "id");

-- CreateIndex
CREATE INDEX "case_link_codes_link_id_created_at_idx" ON "case_link_codes"("link_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "case_link_visits_token_hash_key" ON "case_link_visits"("token_hash");

-- CreateIndex
CREATE INDEX "case_link_visits_link_id_idx" ON "case_link_visits"("link_id");

-- AddForeignKey
ALTER TABLE "case_links" ADD CONSTRAINT "case_links_firm_id_fkey" FOREIGN KEY ("firm_id") REFERENCES "firms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_links" ADD CONSTRAINT "case_links_firm_id_case_id_fkey" FOREIGN KEY ("firm_id", "case_id") REFERENCES "cases"("firm_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_link_codes" ADD CONSTRAINT "case_link_codes_firm_id_link_id_fkey" FOREIGN KEY ("firm_id", "link_id") REFERENCES "case_links"("firm_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_link_visits" ADD CONSTRAINT "case_link_visits_firm_id_link_id_fkey" FOREIGN KEY ("firm_id", "link_id") REFERENCES "case_links"("firm_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
