import { BillingInterval, PAID_PLANS, type PaidPlan, PLAN_LABEL } from '@gaskiya/shared';

/** One Paystack recurring plan: a Gaskiya plan, billed monthly or yearly, at full or founding price. */
export interface PlanKey {
  plan: PaidPlan;
  interval: BillingInterval;
  founding: boolean;
}

/** Every Paystack plan Gaskiya can use: 4 plans × 2 intervals × full and founding price. */
export const ALL_PLAN_KEYS: PlanKey[] = PAID_PLANS.flatMap((plan) =>
  BillingInterval.options.flatMap((interval) =>
    [false, true].map((founding) => ({ plan, interval, founding })),
  ),
);

/** e.g. PAYSTACK_PLAN_CHAMBERS_MONTHLY, PAYSTACK_PLAN_CHAMBERS_MONTHLY_FOUNDING. */
export const planEnvName = (k: PlanKey) =>
  `PAYSTACK_PLAN_${k.plan}_${k.interval}${k.founding ? '_FOUNDING' : ''}`;

/**
 * The name the plan has in Paystack, used to find it (or create it) when no code is set. Full-price
 * names are unchanged from before ("Gaskiya Firm (monthly)"), so existing Paystack plans still match.
 */
export const planName = (k: PlanKey) =>
  `Gaskiya ${PLAN_LABEL[k.plan]} (${k.interval === 'MONTHLY' ? 'monthly' : 'annual'}${k.founding ? ', founding' : ''})`;

/** Paystack plan codes look like PLN_xxxxxxxx. */
export const PLAN_CODE = /^PLN_[A-Za-z0-9]+$/;

export const planKeyLabel = (k: PlanKey) =>
  `${PLAN_LABEL[k.plan]} ${k.interval.toLowerCase()}${k.founding ? ' founding' : ''}`;
