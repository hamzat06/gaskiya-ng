-- Chambers plan (3 people, 10 GB), between Solo and Firm. Adding an enum value touches no rows.
ALTER TYPE "Plan" ADD VALUE 'CHAMBERS' BEFORE 'FIRM';

-- Founding firms: 50% off while subscribed. Every existing firm starts unmarked.
ALTER TABLE "firms" ADD COLUMN "is_founding_member" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "founding_marked_at" TIMESTAMPTZ(3);
