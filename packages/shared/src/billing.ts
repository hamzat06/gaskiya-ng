import { z } from 'zod';
import { BillingInterval, INTERVAL_LABEL, Plan, SubscriptionStatus } from './enums.js';
import { lagosDateKey } from './dates.js';
import { formatBytes } from './documents.js';
import {
  FOUNDING_FIRST_MONTHS,
  PAID_PLANS,
  PaidPlan,
  PLAN_LABEL,
  PLANS,
  type PriceTier,
  STORAGE_PACKS,
  StoragePackSize,
} from './plans.js';

/** SPEC: a failed renewal gives 7 days' grace, then read-only. */
export const GRACE_DAYS = 7;
/** SPEC: the trial banner shows from day 10 of 14, so in the last 4 days. */
export const TRIAL_BANNER_DAYS = 4;

/** "₦45,000" from kobo. Whole naira when there are no kobo. */
export function formatNaira(kobo: number): string {
  const naira = kobo / 100;
  return `₦${naira.toLocaleString('en-NG', {
    minimumFractionDigits: Number.isInteger(naira) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export const FoundingTierSchema = z.enum(['HALF', 'QUARTER']);

/** A firm's founding dates (SPEC "Founding firms"). */
export interface FoundingDates {
  founding: boolean;
  /** Start of the first period paid at the founding price; null until then. */
  startedAt: Date | string | null;
  /** startedAt + 12 months. */
  stepDownAt: Date | string | null;
}

/**
 * The price tier of a billing period starting at `periodStart` (SPEC "Founding firms"):
 * - not a founding firm: FULL;
 * - the first period at the founding price (nothing paid at it yet): HALF;
 * - monthly: HALF while the period starts before the step-down date, QUARTER from then on;
 * - annual: HALF only for the year chosen at that first payment; any later annual year is QUARTER,
 *   so switching to annual can't stretch the 50% past 12 months.
 * Dates are compared as Lagos calendar dates, so a renewal a few hours early on the step-down
 * day still counts as on it.
 */
export function foundingTier(
  f: FoundingDates,
  periodStart: Date | string,
  interval: BillingInterval,
): PriceTier {
  if (!f.founding) return 'FULL';
  if (!f.startedAt || !f.stepDownAt) return 'HALF';
  const start = lagosDateKey(periodStart);
  if (interval === 'ANNUAL') return start === lagosDateKey(f.startedAt) ? 'HALF' : 'QUARTER';
  return start < lagosDateKey(f.stepDownAt) ? 'HALF' : 'QUARTER';
}

/** startedAt + FOUNDING_FIRST_MONTHS, the same day of the month (the last day if shorter). */
export function foundingStepDown(startedAt: Date): Date {
  const d = new Date(startedAt);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + FOUNDING_FIRST_MONTHS);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

export const SeatPick = z.object({
  /** Members to deactivate once the new plan starts. */
  memberships: z.array(z.uuid()).max(500).default([]),
  /** Pending invites to cancel once the new plan starts. */
  invites: z.array(z.uuid()).max(500).default([]),
});
export type SeatPick = z.infer<typeof SeatPick>;

export const ChoosePlanBody = z.object({
  plan: PaidPlan,
  interval: BillingInterval,
  free: SeatPick.default({ memberships: [], invites: [] }),
});
export type ChoosePlanBody = z.input<typeof ChoosePlanBody>;

export const QuoteQuery = z.object({ plan: PaidPlan, interval: BillingInterval });

/**
 * What choosing a plan would do, shown before the Admin confirms.
 * - CHECKOUT: pay on Paystack now (trial, expired, grace, or no card on file).
 * - UPGRADE: the new plan starts now; the card on file pays the difference for the rest of this period.
 * - SCHEDULED: a downgrade or billing-interval change, from the next billing date; nothing to pay now.
 * - CURRENT: it's the plan the firm already has.
 */
export const PlanQuote = z.object({
  kind: z.enum(['CHECKOUT', 'UPGRADE', 'SCHEDULED', 'CURRENT']),
  plan: PaidPlan,
  interval: BillingInterval,
  /** Paid now, in kobo. 0 for SCHEDULED and CURRENT. */
  dueNowKobo: z.number().int().nonnegative(),
  /** What the firm pays each period after that, at `tier`. */
  priceKobo: z.number().int().positive(),
  /** The plan's list price each period. Equals priceKobo unless the firm is a founding firm. */
  fullPriceKobo: z.number().int().positive(),
  /** A founding firm: priceKobo is the founding price (SPEC "Founding firms"). */
  founding: z.boolean(),
  /** The price tier of the period this choice starts (renews on for an upgrade). */
  tier: z.enum(['FULL', 'HALF', 'QUARTER']),
  /** At HALF: the 25% price this plan steps down to, and when (null until the first payment). */
  laterPriceKobo: z.number().int().positive().nullable(),
  stepsDownOn: z.iso.datetime().nullable(),
  /** When the new plan takes effect. */
  startsOn: z.iso.datetime(),
  /** First day the payment covers (CHECKOUT): the trial's end while on trial, else today. */
  coversFrom: z.iso.datetime(),
  /** First renewal on the new plan. Paying during the trial keeps the trial days left. */
  renewsOn: z.iso.datetime(),
  seats: z.object({ used: z.number().int(), limit: z.number().int().nullable() }),
  /** How many members or invites must be picked to free up before this plan can start. */
  seatsToFree: z.number().int().nonnegative(),
  /** Documents stored now (Trash included) and the plan's storage (null: no limit). */
  /** limitBytes: the plan's storage plus storage packs still paid for when it starts. */
  storage: z.object({
    usedBytes: z.number().int(),
    limitBytes: z.number().int().nullable(),
    packBytes: z.number().int(),
  }),
  /**
   * Bytes to free before this plan can be chosen: more than 0 only when the plan's storage is
   * below what the firm stores now and below what it has now (choosing it can't make things
   * worse: paying again for the same plan is never blocked).
   */
  storageToFreeBytes: z.number().int().nonnegative(),
});
export type PlanQuote = z.infer<typeof PlanQuote>;

/** Trial firms storing more than their next plan allows are told this many days before the end. */
export const TRIAL_STORAGE_NOTICE_DAYS = [7, 1] as const;

/** The plan whose storage applies when the trial ends: the one paid for, else the cheapest. */
export function planAfterTrial(plan: Plan | null): PaidPlan | null {
  if (plan === 'ENTERPRISE') return null;
  return plan ?? PAID_PLANS[0]!;
}

/**
 * "You're using 12 GB; Chambers includes 10 GB. Free 2 GB or choose a bigger plan." With storage
 * packs: "…; Chambers with your storage packs includes 35 GB. …".
 */
export function storageToFreeText(q: Pick<PlanQuote, 'plan' | 'storage' | 'storageToFreeBytes'>) {
  const packs = q.storage.packBytes > 0 ? ' with your storage packs' : '';
  return `You’re using ${formatBytes(q.storage.usedBytes)}; ${PLANS[q.plan].label}${packs} includes ${formatBytes(q.storage.limitBytes ?? 0)}. Free ${formatBytes(q.storageToFreeBytes)} or choose a bigger plan.`;
}

/**
 * Stopping a pack would leave less storage than the firm uses: "You're using 30 GB; without this
 * pack your firm has 10 GB. Free 20 GB first, or keep the pack."
 */
export function packCancelText(usedBytes: number, limitWithoutBytes: number): string {
  return `You’re using ${formatBytes(usedBytes)}; without this pack your firm has ${formatBytes(limitWithoutBytes)}. Free ${formatBytes(usedBytes - limitWithoutBytes)} first, or keep the pack.`;
}

export const ChoosePlanResponse = z.discriminatedUnion('kind', [
  /** Go to Paystack (or the test checkout) to pay. */
  z.object({ kind: z.literal('CHECKOUT'), url: z.url(), reference: z.string() }),
  z.object({ kind: z.literal('UPGRADED') }),
  z.object({ kind: z.literal('SCHEDULED'), startsOn: z.iso.datetime() }),
]);
export type ChoosePlanResponse = z.infer<typeof ChoosePlanResponse>;

/** Settings → Billing → Payments: what the firm has paid Gaskiya, newest first. */
export const BillingPaymentKind = z.enum([
  'NEW_PLAN',
  'UPGRADE',
  'RENEWAL',
  'PACK_NEW',
  'PACK_RENEWAL',
]);
export type BillingPaymentKind = z.infer<typeof BillingPaymentKind>;
export const BILLING_PAYMENT_KIND_LABEL: Record<BillingPaymentKind, string> = {
  NEW_PLAN: 'Plan chosen',
  UPGRADE: 'Upgrade',
  RENEWAL: 'Renewal',
  PACK_NEW: 'Storage pack bought',
  PACK_RENEWAL: 'Storage pack renewal',
};
/** "Renewal · Chambers, monthly" or "Storage pack bought · +25 GB, monthly". */
export function billingPaymentTitle(p: {
  kind: BillingPaymentKind;
  plan: Plan | null;
  packSize: StoragePackSize | null;
  interval: BillingInterval;
}): string {
  const what = p.packSize ? STORAGE_PACKS[p.packSize].label : p.plan ? PLAN_LABEL[p.plan] : '';
  return `${BILLING_PAYMENT_KIND_LABEL[p.kind]} · ${what}, ${INTERVAL_LABEL[p.interval].toLowerCase()}`;
}
export const BillingPayment = z.object({
  id: z.string(),
  kind: BillingPaymentKind,
  /** The plan paid for; null for a storage pack. */
  plan: PaidPlan.nullable(),
  /** The pack paid for; null for a plan. */
  packSize: StoragePackSize.nullable(),
  interval: BillingInterval,
  amountKobo: z.number().int().nonnegative(),
  reference: z.string().nullable(),
  /** "Visa ending 4081", or null. */
  card: z.string().nullable(),
  paidByName: z.string().nullable(),
  paidAt: z.iso.datetime(),
});
export type BillingPayment = z.infer<typeof BillingPayment>;
export const BillingPaymentsResponse = z.object({ payments: z.array(BillingPayment) });
export type BillingPaymentsResponse = z.infer<typeof BillingPaymentsResponse>;

export const VerifyPaymentBody = z.object({ reference: z.string().min(6).max(100) });

export const BillingSummary = z.object({
  status: SubscriptionStatus,
  /** Founding firm: 50% off for the first 12 months, then 25% off for as long as it stays subscribed. */
  foundingMember: z.boolean(),
  /** A founding firm's discount (null otherwise). */
  founding: z
    .object({
      /** The tier of the period paid for now (of a period starting today when none is). */
      tier: FoundingTierSchema,
      /** Start of the first period paid at the founding price; null until the first payment. */
      startedAt: z.iso.datetime().nullable(),
      /** startedAt + 12 months. */
      stepDownAt: z.iso.datetime().nullable(),
      /** At HALF: the date the price actually changes to 25% off (the first renewal at it). */
      stepsDownOn: z.iso.datetime().nullable(),
    })
    .nullable(),
  plan: Plan.nullable(),
  interval: BillingInterval.nullable(),
  trialEndsAt: z.iso.datetime(),
  currentPeriodEnd: z.iso.datetime().nullable(),
  graceUntil: z.iso.datetime().nullable(),
  /** A downgrade or interval change waiting for the next billing date. */
  pending: z
    .object({
      plan: PaidPlan,
      interval: BillingInterval,
      startsOn: z.iso.datetime(),
      /** Names of members who'll be deactivated and invites cancelled when it starts. */
      freeing: z.array(z.string()),
      /** The Admin who scheduled it. */
      byName: z.string().nullable(),
    })
    .nullable(),
  card: z.object({ brand: z.string(), last4: z.string(), expires: z.string() }).nullable(),
  billingEmail: z.string().nullable(),
  seats: z.object({ used: z.number().int(), limit: z.number().int().nullable() }),
  /** Paystack test mode: no real money moves. Shown as a badge. */
  testMode: z.boolean(),
  /**
   * False while online payment isn't open (PAYMENTS_DRIVER=off: production before Paystack live
   * mode is approved, 30 Dec 2026). The page says so instead of offering a checkout.
   */
  paymentsOpen: z.boolean(),
});
export type BillingSummary = z.infer<typeof BillingSummary>;

/** Seats a paid plan gives, for picking who to free. */
export function paidSeats(plan: PaidPlan): number {
  return PLANS[plan].seats!;
}

/** The test checkout's outcome (PAYMENTS_DRIVER=fake only). */
export const TestCheckoutBody = z.object({
  reference: z.string().min(6).max(100),
  outcome: z.enum(['success', 'failed']),
});

// ───────────── Storage packs (SPEC "Storage packs") ─────────────

/**
 * PENDING: being bought. ACTIVE: renews. NON_RENEWING: stopped, counts until paid-until.
 * PAST_DUE: a renewal failed, counts until the grace ends. ENDED: no longer counts.
 */
export const StoragePackStatus = z.enum(['PENDING', 'ACTIVE', 'NON_RENEWING', 'PAST_DUE', 'ENDED']);
export type StoragePackStatus = z.infer<typeof StoragePackStatus>;

export const StoragePackItem = z.object({
  id: z.string(),
  size: StoragePackSize,
  interval: BillingInterval,
  status: StoragePackStatus,
  bytes: z.number().int(),
  priceKobo: z.number().int(),
  /** Paid up to here. Renews then unless it's stopped. */
  paidUntil: z.iso.datetime().nullable(),
  /** A failed renewal: counts until here. */
  graceUntil: z.iso.datetime().nullable(),
  /** Counts towards the firm's storage now. */
  counts: z.boolean(),
  createdByName: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type StoragePackItem = z.infer<typeof StoragePackItem>;

export const StoragePacksResponse = z.object({
  packs: z.array(StoragePackItem),
  usedBytes: z.number().int(),
  /** The plan's own storage (null: unlimited). */
  planBytes: z.number().int().nullable(),
  /** Packs counting now. */
  packBytes: z.number().int(),
  /** Plan + packs (null: unlimited). */
  limitBytes: z.number().int().nullable(),
  /** Packs a firm may hold (MAX_PACK_BYTES), and how much of it is left. */
  maxPackBytes: z.number().int(),
  packBytesLeft: z.number().int(),
  /** Why packs can't be bought now, in words; null when they can. */
  cannotBuy: z.string().nullable(),
  /** "Visa ending 4081": the plan's card, which packs are paid with. */
  card: z.string().nullable(),
});
export type StoragePacksResponse = z.infer<typeof StoragePacksResponse>;

export const BuyPackBody = z.object({ size: StoragePackSize, interval: BillingInterval });
export type BuyPackBody = z.infer<typeof BuyPackBody>;
