import { z } from 'zod';
import type { BillingInterval, Plan, SignupType } from './enums.js';

/**
 * Every plan's numbers in one place (SPEC "Plans, trial and subscriptions"). The API and the web
 * app both read PLANS; no plan price, seat count or storage size is written anywhere else.
 */

/** CLIENT_LINKS: case update links for clients (Firm plan and above, decided 28 Dec 2026). */
export const PlanFeature = z.enum(['TEAM', 'ANALYTICS', 'CLIENT_LINKS']);
export type PlanFeature = z.infer<typeof PlanFeature>;

const GB = 1024 ** 3;

type Prices = Record<BillingInterval, number>;

interface PlanBase {
  label: string;
  /** Order for upgrade (at once) vs downgrade (at the next billing date). */
  rank: number;
  /** Kobo (₦1 = 100 kobo), as Paystack charges. null = custom price (contact sales). */
  priceKobo: Prices | null;
  /** null = unlimited. */
  seats: number | null;
  storageBytes: number | null;
  features: readonly PlanFeature[];
  /** Plan card lines after "N people" and "N GB of documents". */
  cardLines: readonly string[];
  /** Card lines for things not built yet: shown with a "Coming soon" tag. */
  soonLines?: readonly string[];
  badge?: string;
}

export interface PlanConfig extends PlanBase {
  /** Founding firms pay half, on every self-serve plan and interval. Derived, never typed. */
  foundingPriceKobo: Prices | null;
}

const BASE: Record<Plan, PlanBase> = {
  SOLO: {
    label: 'Solo',
    rank: 1,
    priceKobo: { MONTHLY: 15_000_00, ANNUAL: 150_000_00 },
    seats: 1,
    storageBytes: 5 * GB,
    features: [],
    cardLines: [
      'Clients, cases, hearings and documents',
      'Daily hearing digest and email reminders',
      'Conflict check',
      'Search inside documents',
    ],
  },
  CHAMBERS: {
    label: 'Chambers',
    rank: 2,
    priceKobo: { MONTHLY: 25_000_00, ANNUAL: 250_000_00 },
    seats: 3,
    storageBytes: 10 * GB,
    features: ['TEAM'],
    cardLines: ['Everything in Solo', 'Invite your team', 'Assign lawyers to cases'],
    badge: 'Most firms',
  },
  FIRM: {
    label: 'Firm',
    rank: 3,
    priceKobo: { MONTHLY: 45_000_00, ANNUAL: 450_000_00 },
    seats: 10,
    storageBytes: 25 * GB,
    features: ['TEAM', 'CLIENT_LINKS'],
    cardLines: ['Everything in Chambers', 'Client update links (no login)'],
  },
  PRO: {
    label: 'Pro',
    rank: 4,
    priceKobo: { MONTHLY: 120_000_00, ANNUAL: 1_200_000_00 },
    seats: 30,
    storageBytes: 100 * GB,
    features: ['TEAM', 'ANALYTICS', 'CLIENT_LINKS'],
    cardLines: ['Everything in Firm'],
    soonLines: ['Analytics dashboard'],
  },
  ENTERPRISE: {
    label: 'Enterprise',
    rank: 5,
    priceKobo: null,
    seats: null,
    storageBytes: null,
    features: ['TEAM', 'ANALYTICS', 'CLIENT_LINKS'],
    cardLines: ['Unlimited people and storage', 'Onboarding and support agreement'],
  },
};

/** SPEC "Founding firms": 50% off. */
export const FOUNDING_DISCOUNT = 0.5;
/** SPEC "Founding firms": at most this many firms are marked at once. */
export const MAX_FOUNDING_FIRMS = 10;
/** SPEC "Founding firms": expired this many days without paying ends the founding price. */
export const FOUNDING_LAPSE_DAYS = 30;

const half = (p: Prices | null): Prices | null =>
  p && {
    MONTHLY: Math.round(p.MONTHLY * (1 - FOUNDING_DISCOUNT)),
    ANNUAL: Math.round(p.ANNUAL * (1 - FOUNDING_DISCOUNT)),
  };

const withFounding = (b: PlanBase): PlanConfig => ({ ...b, foundingPriceKobo: half(b.priceKobo) });

export const PLANS: Record<Plan, PlanConfig> = {
  SOLO: withFounding(BASE.SOLO),
  CHAMBERS: withFounding(BASE.CHAMBERS),
  FIRM: withFounding(BASE.FIRM),
  PRO: withFounding(BASE.PRO),
  ENTERPRISE: withFounding(BASE.ENTERPRISE),
};

export const PLAN_LABEL = Object.fromEntries(
  Object.entries(PLANS).map(([plan, p]) => [plan, p.label]),
) as Record<Plan, string>;

/** Plans a firm can pay for in the app, in ladder order. Enterprise is contact-sales only. */
export const PaidPlan = z.enum(['SOLO', 'CHAMBERS', 'FIRM', 'PRO']);
export type PaidPlan = z.infer<typeof PaidPlan>;
export const PAID_PLANS = PaidPlan.options;

/** What a firm pays for `plan` every `interval`: half for a founding firm. */
export function planPriceKobo(
  plan: PaidPlan,
  interval: BillingInterval,
  founding: boolean,
): number {
  const p = PLANS[plan];
  return (founding ? p.foundingPriceKobo : p.priceKobo)![interval];
}

/** Trial rules: every feature, 25 GB, seats by how the firm signed up (SPEC "Trial"). */
export const TRIAL = {
  seats: { SOLO: 1, FIRM: 5 } satisfies Record<SignupType, number>,
  storageBytes: 25 * GB,
} as const;

/** Does the firm's plan include `feature`? No plan yet means the trial, which has everything. */
export function planHas(plan: Plan | null, feature: PlanFeature): boolean {
  return plan === null || PLANS[plan].features.includes(feature);
}

/** The cheapest plan with `feature`, for "needs the Chambers plan or higher". */
export function lowestPlanWith(feature: PlanFeature): Plan {
  const plans = Object.entries(PLANS) as [Plan, PlanConfig][];
  return plans
    .filter(([, p]) => p.features.includes(feature))
    .sort(([, a], [, b]) => a.rank - b.rank)[0]![0];
}

/** Seat limit for a firm: its plan's, or the trial's while no plan is picked. null = unlimited. */
export function seatLimit(plan: Plan | null, signupType: SignupType): number | null {
  return plan ? PLANS[plan].seats : TRIAL.seats[signupType];
}

/** Storage limit: the trial cap while on trial or with no plan, else the plan's. */
export function storageLimit(plan: Plan | null, subscriptionStatus: string): number | null {
  if (subscriptionStatus === 'TRIAL' || !plan) return TRIAL.storageBytes;
  return PLANS[plan].storageBytes;
}
