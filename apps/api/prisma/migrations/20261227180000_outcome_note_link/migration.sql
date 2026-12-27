-- AlterTable
ALTER TABLE "case_notes" ADD COLUMN     "hearing_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "case_notes_hearing_id_key" ON "case_notes"("hearing_id");

-- AddForeignKey
ALTER TABLE "case_notes" ADD CONSTRAINT "case_notes_hearing_id_fkey" FOREIGN KEY ("hearing_id") REFERENCES "hearings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
