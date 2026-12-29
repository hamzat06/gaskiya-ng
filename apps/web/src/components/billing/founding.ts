import {
  type BillingInterval,
  type BillingSummary,
  formatNaira,
  type PaidPlan,
  planPriceKobo,
  type PriceTier,
} from '@gaskiya/shared';

/**
 * The tier a plan card shows (SPEC "Founding firms"). The API's quote is exact; this is what the
 * card can tell from the summary: 25% once the firm is there; 50% until then, except that annual
 * at 50% is only for the year chosen at the first payment.
 */
export function cardTier(b: BillingSummary, interval: BillingInterval): PriceTier {
  const f = b.founding;
  if (!b.foundingMember || !f) return 'FULL';
  if (f.tier === 'QUARTER') return 'QUARTER';
  if (!f.startedAt) return 'HALF';
  if (interval === 'ANNUAL' && b.interval !== 'ANNUAL') return 'QUARTER';
  if (interval === 'MONTHLY' && b.interval === 'ANNUAL') return 'QUARTER';
  return 'HALF';
}

const DAY_MONTH_YEAR = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Africa/Lagos',
});

/**
 * The founding discount in words, without repeating the price shown above it:
 * "50% off until 9 Jan 2028, then ₦11,250 a month (25% off) for as long as you stay subscribed",
 * before the first payment "50% off for your first 12 months, then …", and at 25% "25% off for
 * as long as you stay subscribed". Amounts and the date come from the founding config. Null for a
 * firm that isn't a founding firm.
 */
export function foundingText(
  plan: PaidPlan,
  interval: BillingInterval,
  tier: PriceTier,
  stepsDownOn: string | null,
): string | null {
  if (tier === 'FULL') return null;
  if (tier === 'QUARTER') return '25% off for as long as you stay subscribed.';
  const later = `${formatNaira(planPriceKobo(plan, interval, 'QUARTER'))} ${interval === 'MONTHLY' ? 'a month' : 'a year'}`;
  const until = stepsDownOn
    ? `until ${DAY_MONTH_YEAR.format(new Date(stepsDownOn))}`
    : 'for your first 12 months';
  return `50% off ${until}, then ${later} (25% off) for as long as you stay subscribed.`;
}

export function foundingLine(
  b: BillingSummary,
  plan: PaidPlan,
  interval: BillingInterval,
  tier = cardTier(b, interval),
): string | null {
  if (!b.founding) return null;
  return foundingText(plan, interval, tier, b.founding.stepsDownOn ?? b.founding.stepDownAt);
}
