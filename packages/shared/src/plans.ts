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

/**
 * What a firm is charged for a period (SPEC "Founding firms"): FULL, or a founding firm's HALF
 * (50% off, the first 12 months) or QUARTER (25% off after that, for as long as it stays subscribed).
 */
export type PriceTier = 'FULL' | 'HALF' | 'QUARTER';
export type FoundingTier = Exclude<PriceTier, 'FULL'>;

export interface PlanConfig extends PlanBase {
  /** A founding firm's prices, at 50% and at 25% off, every interval. Derived, never typed. */
  foundingPriceKobo: Record<FoundingTier, Prices> | null;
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
      'Search inside PDFs and Word documents (not scans)',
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
    badge: 'Recommended',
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
    cardLines: ['Everything in Firm', 'Analytics dashboard'],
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

/** SPEC "Founding firms": 50% off for the first 12 months, then 25% off for as long as it stays subscribed. */
export const FOUNDING_DISCOUNT: Record<FoundingTier, number> = { HALF: 0.5, QUARTER: 0.25 };
/** SPEC "Founding firms": months at 50% off, from the first period paid at the founding price. */
export const FOUNDING_FIRST_MONTHS = 12;
/** SPEC "Founding firms": the Admins are told this many days before the price steps down. */
export const FOUNDING_NOTICE_DAYS = [30, 7] as const;
/** SPEC "Founding firms": at most this many firms are marked at once. */
export const MAX_FOUNDING_FIRMS = 10;

/**
 * GET /public/founding-places (decided 29 Dec 2026): places left in the founding offer, for the
 * pricing band. null while the offer isn't public (FOUNDING_OFFER_PUBLIC, off by default).
 */
export const FoundingPlacesResponse = z.object({ placesLeft: z.number().int().nullable() });
export type FoundingPlacesResponse = z.infer<typeof FoundingPlacesResponse>;
/** SPEC "Founding firms": expired this many days without paying ends the founding price. */
export const FOUNDING_LAPSE_DAYS = 30;

const off = (p: Prices, tier: FoundingTier): Prices => ({
  MONTHLY: Math.round(p.MONTHLY * (1 - FOUNDING_DISCOUNT[tier])),
  ANNUAL: Math.round(p.ANNUAL * (1 - FOUNDING_DISCOUNT[tier])),
});

const withFounding = (b: PlanBase): PlanConfig => ({
  ...b,
  foundingPriceKobo: b.priceKobo && {
    HALF: off(b.priceKobo, 'HALF'),
    QUARTER: off(b.priceKobo, 'QUARTER'),
  },
});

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

/** What a firm pays for `plan` every `interval` at `tier` (see foundingTier in billing.ts). */
export function planPriceKobo(plan: PaidPlan, interval: BillingInterval, tier: PriceTier): number {
  const p = PLANS[plan];
  return (tier === 'FULL' ? p.priceKobo : p.foundingPriceKobo![tier])![interval];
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

/**
 * Storage packs (SPEC "Storage packs", decided 29 Dec 2026): extra document space a paying firm
 * adds on top of its plan. Each pack bills on its own cycle from the day it's bought, with no
 * proration, and is never discounted (founding prices are for plans only).
 */
export const StoragePackSize = z.enum(['PACK_25GB', 'PACK_100GB']);
export type StoragePackSize = z.infer<typeof StoragePackSize>;

export const STORAGE_PACKS: Record<
  StoragePackSize,
  { label: string; bytes: number; priceKobo: Prices }
> = {
  PACK_25GB: {
    label: '+25 GB',
    bytes: 25 * GB,
    priceKobo: { MONTHLY: 5_000_00, ANNUAL: 50_000_00 },
  },
  PACK_100GB: {
    label: '+100 GB',
    bytes: 100 * GB,
    priceKobo: { MONTHLY: 15_000_00, ANNUAL: 150_000_00 },
  },
};

/** At most this much storage in packs per firm ("1 TB"); beyond it, Enterprise. */
export const MAX_PACK_BYTES = 1000 * GB;

/** What a pack costs every `interval`. Always the full price. */
export function packPriceKobo(size: StoragePackSize, interval: BillingInterval): number {
  return STORAGE_PACKS[size].priceKobo[interval];
}
