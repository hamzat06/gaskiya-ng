-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "updates_agreed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "updates_agreed_at" TIMESTAMPTZ(3),
ADD COLUMN     "updates_agreed_by" UUID,
ADD COLUMN     "updates_agreed_by_name" TEXT;

-- AlterTable
ALTER TABLE "firms" ADD COLUMN     "client_updates" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "staff_client_updates" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "hearings" ADD COLUMN     "client_told_at" TIMESTAMPTZ(3),
ADD COLUMN     "client_told_by" UUID,
ADD COLUMN     "client_told_by_name" TEXT;

-- AlterTable
ALTER TABLE "notification_preferences" ALTER COLUMN "timing" SET DEFAULT ARRAY['DAY_BEFORE', 'MORNING_OF']::TEXT[];
