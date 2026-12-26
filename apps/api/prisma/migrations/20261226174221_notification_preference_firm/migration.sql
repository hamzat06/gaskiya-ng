-- DropForeignKey
ALTER TABLE "notification_preferences" DROP CONSTRAINT "notification_preferences_membership_id_fkey";

-- AlterTable
ALTER TABLE "notification_preferences" ADD COLUMN     "firm_id" UUID NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "notification_preferences_firm_id_membership_id_key" ON "notification_preferences"("firm_id", "membership_id");

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_firm_id_fkey" FOREIGN KEY ("firm_id") REFERENCES "firms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_firm_id_membership_id_fkey" FOREIGN KEY ("firm_id", "membership_id") REFERENCES "memberships"("firm_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
