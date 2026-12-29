-- Renewal guard: a plan subscription on a shared Paystack customer that no firm has on record.
ALTER TABLE "subscriptions" ADD COLUMN "unclear_owner_since" TIMESTAMPTZ(3);
