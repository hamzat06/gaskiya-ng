-- CreateTable
CREATE TABLE "session_firms" (
    "id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "firm_id" UUID NOT NULL,
    "method" TEXT NOT NULL,
    "signed_in_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_firms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "session_firms_user_id_firm_id_idx" ON "session_firms"("user_id", "firm_id");

-- CreateIndex
CREATE INDEX "session_firms_firm_id_idx" ON "session_firms"("firm_id");

-- CreateIndex
CREATE UNIQUE INDEX "session_firms_family_id_firm_id_key" ON "session_firms"("family_id", "firm_id");

-- AddForeignKey
ALTER TABLE "session_firms" ADD CONSTRAINT "session_firms_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_firms" ADD CONSTRAINT "session_firms_firm_id_fkey" FOREIGN KEY ("firm_id") REFERENCES "firms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sessions live at the time of this change keep the firms they could open, so nobody is logged out.
INSERT INTO "session_firms" ("id", "family_id", "user_id", "firm_id", "method")
SELECT gen_random_uuid(), s."family_id", s."user_id", m."firm_id", 'migrated'
FROM (
  SELECT DISTINCT "family_id", "user_id" FROM "refresh_tokens"
  WHERE "revoked_at" IS NULL AND "expires_at" > now()
) s
JOIN "memberships" m ON m."user_id" = s."user_id" AND m."status" = 'ACTIVE'
ON CONFLICT DO NOTHING;
