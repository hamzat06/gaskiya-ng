import {
  BillingInterval,
  PAID_PLANS,
  type PaidPlan,
  PLAN_LABEL,
  type PriceTier,
} from '@gaskiya/shared';

/** One Paystack recurring plan: a Gaskiya plan, billed monthly or yearly, at one price tier. */
export interface PlanKey {
  plan: PaidPlan;
  interval: BillingInterval;
  /** FULL, or a founding firm's HALF (50% off) or QUARTER (25% off). */
  tier: PriceTier;
}

export const PRICE_TIERS: readonly PriceTier[] = ['FULL', 'HALF', 'QUARTER'];

/** Every Paystack plan Gaskiya can use: 4 plans × 2 intervals × full, 50% and 25% founding. */
export const ALL_PLAN_KEYS: PlanKey[] = PAID_PLANS.flatMap((plan) =>
  BillingInterval.options.flatMap((interval) =>
    PRICE_TIERS.map((tier) => ({ plan, interval, tier })),
  ),
);

const ENV_SUFFIX: Record<PriceTier, string> = {
  FULL: '',
  HALF: '_FOUNDING',
  QUARTER: '_FOUNDING_25',
};
const NAME_SUFFIX: Record<PriceTier, string> = {
  FULL: '',
  HALF: ', founding',
  QUARTER: ', founding 25%',
};

/** e.g. PAYSTACK_PLAN_CHAMBERS_MONTHLY, …_FOUNDING (50% off), …_FOUNDING_25 (25% off). */
export const planEnvName = (k: PlanKey) =>
  `PAYSTACK_PLAN_${k.plan}_${k.interval}${ENV_SUFFIX[k.tier]}`;

/**
 * The name the plan has in Paystack, used to find it (or create it) when no code is set. Full-price
 * and 50% names are unchanged from before ("Gaskiya Firm (monthly)", "Gaskiya Firm (monthly,
 * founding)"), so existing Paystack plans still match; 25% is "(monthly, founding 25%)".
 */
export const planName = (k: PlanKey) =>
  `Gaskiya ${PLAN_LABEL[k.plan]} (${k.interval === 'MONTHLY' ? 'monthly' : 'annual'}${NAME_SUFFIX[k.tier]})`;

/** Paystack plan codes look like PLN_xxxxxxxx. */
export const PLAN_CODE = /^PLN_[A-Za-z0-9]+$/;

const LABEL_SUFFIX: Record<PriceTier, string> = {
  FULL: '',
  HALF: ' founding',
  QUARTER: ' founding 25%',
};
export const planKeyLabel = (k: PlanKey) =>
  `${PLAN_LABEL[k.plan]} ${k.interval.toLowerCase()}${LABEL_SUFFIX[k.tier]}`;
