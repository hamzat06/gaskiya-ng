import {
  type BillingInterval,
  type BillingSummary,
  formatDate,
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

/**
 * "Founding price ₦12,500 until Tue 14 Dec 2027, then ₦18,750 (25% off for life)", or before
 * the first payment "… for your first 12 months, then …", or at 25% "Founding price ₦18,750
 * (25% off for life)". Null for a firm that isn't a founding firm.
 */
export function foundingLine(
  b: BillingSummary,
  plan: PaidPlan,
  interval: BillingInterval,
  tier = cardTier(b, interval),
): string | null {
  if (tier === 'FULL' || !b.founding) return null;
  const later = formatNaira(planPriceKobo(plan, interval, 'QUARTER'));
  if (tier === 'QUARTER') return `Founding price ${later} (25% off for life)`;
  const now = formatNaira(planPriceKobo(plan, interval, 'HALF'));
  const on = b.founding.stepsDownOn ?? b.founding.stepDownAt;
  return on
    ? `Founding price ${now} until ${formatDate(on)}, then ${later} (25% off for life)`
    : `Founding price ${now} for your first 12 months, then ${later} (25% off for life)`;
}
