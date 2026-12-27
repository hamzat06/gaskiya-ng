-- CreateEnum
CREATE TYPE "ScanStatus" AS ENUM ('PENDING', 'CLEAN', 'INFECTED', 'NOT_SCANNED');

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "scan_status" "ScanStatus" NOT NULL DEFAULT 'NOT_SCANNED';
