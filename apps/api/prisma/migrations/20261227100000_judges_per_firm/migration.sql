-- DropForeignKey
ALTER TABLE "judges" DROP CONSTRAINT "judges_added_by_firm_id_fkey";

-- DropIndex
DROP INDEX "judges_court_id_name_norm_key";

-- CreateIndex
CREATE INDEX "judges_court_id_name_norm_idx" ON "judges"("court_id", "name_norm");

-- CreateIndex
CREATE UNIQUE INDEX "judges_court_id_added_by_firm_id_name_norm_key" ON "judges"("court_id", "added_by_firm_id", "name_norm");

-- AddForeignKey
ALTER TABLE "judges" ADD CONSTRAINT "judges_added_by_firm_id_fkey" FOREIGN KEY ("added_by_firm_id") REFERENCES "firms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
