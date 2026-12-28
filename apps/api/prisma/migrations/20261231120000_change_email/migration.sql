-- AlterEnum
ALTER TYPE "EmailCodePurpose" ADD VALUE 'CHANGE_EMAIL';

-- AlterTable
ALTER TABLE "email_codes" ADD COLUMN     "target" TEXT;
