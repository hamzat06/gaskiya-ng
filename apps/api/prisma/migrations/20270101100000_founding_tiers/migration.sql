-- AlterTable
ALTER TABLE "firms" ADD COLUMN     "founding_discount_started_at" TIMESTAMPTZ(3),
ADD COLUMN     "founding_step_down_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "current_period_start" TIMESTAMPTZ(3);

-- Backfill: the period paid for now starts one interval before it ends.
UPDATE "subscriptions"
SET "current_period_start" = "current_period_end" - CASE WHEN "interval" = 'ANNUAL' THEN INTERVAL '1 year' ELSE INTERVAL '1 month' END
WHERE "current_period_end" IS NOT NULL;

-- Backfill: a founding firm's 12 months at 50% start at its first payment after being marked
-- (a payment made during the trial covers from the trial's end).
WITH first_paid AS (
  SELECT f."id" AS firm_id,
         MIN(CASE WHEN p."kind" = 'NEW_PLAN' THEN GREATEST(p."paid_at", f."trial_ends_at") ELSE p."paid_at" END) AS started
  FROM "firms" f
  JOIN "subscription_payments" p ON p."firm_id" = f."id"
  WHERE f."is_founding_member"
    AND p."kind" IN ('NEW_PLAN', 'RENEWAL')
    AND p."paid_at" >= COALESCE(f."founding_marked_at", '-infinity'::timestamptz)
  GROUP BY f."id"
)
UPDATE "firms" f
SET "founding_discount_started_at" = fp.started,
    "founding_step_down_at" = fp.started + INTERVAL '12 months'
FROM first_paid fp
WHERE f."id" = fp.firm_id;
