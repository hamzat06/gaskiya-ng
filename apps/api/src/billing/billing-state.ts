import { type BillingInterval, GRACE_DAYS, type SubscriptionStatus } from '@gaskiya/shared';

const DAY = 24 * 3600 * 1000;

/**
 * How long after the paid period ends we wait to hear about the renewal before treating it as
 * failed (missed webhook). The daily job asks Paystack directly before then.
 */
export const RENEWAL_WAIT_MS = DAY;

export interface BillingDates {
  subscriptionStatus: SubscriptionStatus;
  trialEndsAt: Date;
  currentPeriodEnd: Date | null;
  graceUntil: Date | null;
}

/**
 * The status a firm is really in at `now` (SPEC "Plans, trial and subscriptions"):
 * - TRIAL until trialEndsAt, then EXPIRED (read-only).
 * - ACTIVE renews at currentPeriodEnd. No word of a renewal a day later → GRACE, counted from the
 *   period end, as if the renewal had failed.
 * - GRACE (renewal failed) until graceUntil, then EXPIRED.
 * - CANCELLED keeps access until currentPeriodEnd, then EXPIRED.
 * Used by the per-request check and the daily job, so both agree.
 */
export function effectiveStatus(
  f: BillingDates,
  now = new Date(),
): { status: SubscriptionStatus; graceUntil: Date | null } {
  const t = now.getTime();
  const end = f.currentPeriodEnd?.getTime();
  switch (f.subscriptionStatus) {
    case 'TRIAL':
      return f.trialEndsAt.getTime() <= t
        ? { status: 'EXPIRED', graceUntil: null }
        : { status: 'TRIAL', graceUntil: null };
    case 'ACTIVE': {
      if (end === undefined || t < end + RENEWAL_WAIT_MS)
        return { status: 'ACTIVE', graceUntil: null };
      const graceUntil = new Date(end + GRACE_DAYS * DAY);
      return graceUntil.getTime() <= t
        ? { status: 'EXPIRED', graceUntil: null }
        : { status: 'GRACE', graceUntil };
    }
    case 'GRACE':
      return f.graceUntil && f.graceUntil.getTime() <= t
        ? { status: 'EXPIRED', graceUntil: null }
        : { status: 'GRACE', graceUntil: f.graceUntil };
    case 'CANCELLED':
      return end !== undefined && end <= t
        ? { status: 'EXPIRED', graceUntil: null }
        : { status: 'CANCELLED', graceUntil: null };
    default:
      return { status: 'EXPIRED', graceUntil: null };
  }
}

/** Calendar months or years in UTC; the 31st becomes the month's last day. */
export function addInterval(from: Date, interval: BillingInterval, times = 1): Date {
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  if (interval === 'MONTHLY') d.setUTCMonth(d.getUTCMonth() + times);
  else d.setUTCFullYear(d.getUTCFullYear() + times);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/**
 * The upgrade difference for the rest of the period, in kobo, rounded to whole naira.
 * Below ₦100 nothing is charged (Paystack fees would exceed it).
 */
export function prorate(
  diffKobo: number,
  periodEnd: Date,
  interval: BillingInterval,
  now = new Date(),
): number {
  const start = addInterval(periodEnd, interval, -1).getTime();
  const total = periodEnd.getTime() - start;
  const left = Math.max(0, Math.min(total, periodEnd.getTime() - now.getTime()));
  const kobo = Math.round((diffKobo * left) / total / 100) * 100;
  return kobo < 100_00 ? 0 : kobo;
}
