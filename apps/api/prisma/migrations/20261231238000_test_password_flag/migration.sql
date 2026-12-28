-- AlterTable
ALTER TABLE "operator_users" ADD COLUMN     "uses_test_password" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "uses_test_password" BOOLEAN NOT NULL DEFAULT false;
