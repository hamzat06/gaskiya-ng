import { z } from 'zod';
import { BillingInterval, Plan, SubscriptionStatus } from './enums.js';
import { PLAN_SEATS } from './plans.js';

/** Plans a firm can pay for in the app. Enterprise is "contact sales" only (SPEC "Plans"). */
export const PaidPlan = Plan.exclude(['ENTERPRISE']);
export type PaidPlan = z.infer<typeof PaidPlan>;

/** SPEC "Plans" prices, in kobo (₦1 = 100 kobo), as Paystack charges them. */
export const PLAN_PRICE_KOBO: Record<PaidPlan, Record<BillingInterval, number>> = {
  SOLO: { MONTHLY: 15_000_00, ANNUAL: 150_000_00 },
  FIRM: { MONTHLY: 45_000_00, ANNUAL: 450_000_00 },
  PRO: { MONTHLY: 120_000_00, ANNUAL: 1_200_000_00 },
};

/** Order for "upgrade" (takes effect at once) vs "downgrade" (at the next billing date). */
export const PLAN_RANK: Record<Plan, number> = { SOLO: 1, FIRM: 2, PRO: 3, ENTERPRISE: 4 };

/** What each plan adds, for the plan cards. Seats and storage come from plans.ts. */
export const PLAN_EXTRAS: Record<Plan, string[]> = {
  SOLO: ['Clients, cases, hearings and documents', 'Email reminders'],
  FIRM: ['Everything in Solo', 'Invite your team', 'Assign lawyers to cases'],
  PRO: ['Everything in Firm', 'Analytics dashboard (coming soon)'],
  ENTERPRISE: ['Unlimited people and storage', 'Onboarding and support agreement'],
};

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
  /** The full price each period after that. */
  priceKobo: z.number().int().positive(),
  /** When the new plan takes effect. */
  startsOn: z.iso.datetime(),
  /** First day the payment covers (CHECKOUT): the trial's end while on trial, else today. */
  coversFrom: z.iso.datetime(),
  /** First renewal on the new plan. Paying during the trial keeps the trial days left. */
  renewsOn: z.iso.datetime(),
  seats: z.object({ used: z.number().int(), limit: z.number().int().nullable() }),
  /** How many members or invites must be picked to free up before this plan can start. */
  seatsToFree: z.number().int().nonnegative(),
});
export type PlanQuote = z.infer<typeof PlanQuote>;

export const ChoosePlanResponse = z.discriminatedUnion('kind', [
  /** Go to Paystack (or the test checkout) to pay. */
  z.object({ kind: z.literal('CHECKOUT'), url: z.url(), reference: z.string() }),
  z.object({ kind: z.literal('UPGRADED') }),
  z.object({ kind: z.literal('SCHEDULED'), startsOn: z.iso.datetime() }),
]);
export type ChoosePlanResponse = z.infer<typeof ChoosePlanResponse>;

/** Settings → Billing → Payments: what the firm has paid Gaskiya, newest first. */
export const BillingPaymentKind = z.enum(['NEW_PLAN', 'UPGRADE', 'RENEWAL']);
export type BillingPaymentKind = z.infer<typeof BillingPaymentKind>;
export const BILLING_PAYMENT_KIND_LABEL: Record<BillingPaymentKind, string> = {
  NEW_PLAN: 'Plan chosen',
  UPGRADE: 'Upgrade',
  RENEWAL: 'Renewal',
};
export const BillingPayment = z.object({
  id: z.string(),
  kind: BillingPaymentKind,
  plan: PaidPlan,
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
  card: z
    .object({ brand: z.string(), last4: z.string(), expires: z.string() })
    .nullable(),
  billingEmail: z.string().nullable(),
  seats: z.object({ used: z.number().int(), limit: z.number().int().nullable() }),
  /** Paystack test mode: no real money moves. Shown as a badge. */
  testMode: z.boolean(),
});
export type BillingSummary = z.infer<typeof BillingSummary>;

/** Seats a paid plan gives, for picking who to free. */
export function paidSeats(plan: PaidPlan): number {
  return PLAN_SEATS[plan]!;
}

/** The test checkout's outcome (PAYMENTS_DRIVER=fake only). */
export const TestCheckoutBody = z.object({
  reference: z.string().min(6).max(100),
  outcome: z.enum(['success', 'failed']),
});
