import { foundingStepDown, foundingTier, PLANS, planPriceKobo } from '@gaskiya/shared';
import { describe, expect, it } from 'vitest';
import { ALL_PLAN_KEYS, planEnvName, planName } from '../../src/billing/plan-codes.js';

const at = (iso: string) => new Date(iso);
const started = at('2027-01-15T10:00:00Z');
const f = { founding: true, startedAt: started, stepDownAt: foundingStepDown(started) };

describe('foundingTier (SPEC "Founding firms")', () => {
  it('full price for other firms; 50% before the first payment', () => {
    expect(
      foundingTier({ founding: false, startedAt: null, stepDownAt: null }, started, 'MONTHLY'),
    ).toBe('FULL');
    expect(
      foundingTier({ founding: true, startedAt: null, stepDownAt: null }, started, 'ANNUAL'),
    ).toBe('HALF');
  });

  it('monthly: 50% before the step-down date, 25% from it (Lagos dates)', () => {
    expect(f.stepDownAt).toEqual(at('2028-01-15T10:00:00Z'));
    expect(foundingTier(f, at('2027-12-15T10:00:00Z'), 'MONTHLY')).toBe('HALF');
    expect(foundingTier(f, at('2028-01-15T07:00:00Z'), 'MONTHLY')).toBe('QUARTER'); // hours early
    expect(foundingTier(f, at('2028-01-14T22:59:00Z'), 'MONTHLY')).toBe('HALF'); // 23:59 Lagos, the day before
    expect(foundingTier(f, at('2031-06-15T10:00:00Z'), 'MONTHLY')).toBe('QUARTER');
  });

  it('annual: 50% only for the year chosen at the first payment', () => {
    expect(foundingTier(f, started, 'ANNUAL')).toBe('HALF');
    expect(foundingTier(f, at('2027-06-15T10:00:00Z'), 'ANNUAL')).toBe('QUARTER');
    expect(foundingTier(f, f.stepDownAt, 'ANNUAL')).toBe('QUARTER');
  });

  it('the step-down keeps the day of the month, or the last day of a shorter month', () => {
    expect(foundingStepDown(at('2027-02-28T09:00:00Z'))).toEqual(at('2028-02-28T09:00:00Z'));
    expect(foundingStepDown(at('2028-02-29T09:00:00Z'))).toEqual(at('2029-02-28T09:00:00Z'));
  });
});

describe('founding prices and Paystack plans', () => {
  it('50% and 25% off every self-serve plan, derived from the plan price', () => {
    expect(planPriceKobo('CHAMBERS', 'MONTHLY', 'HALF')).toBe(12_500_00);
    expect(planPriceKobo('CHAMBERS', 'MONTHLY', 'QUARTER')).toBe(18_750_00);
    expect(planPriceKobo('CHAMBERS', 'ANNUAL', 'QUARTER')).toBe(187_500_00);
    expect(PLANS.PRO.foundingPriceKobo).toEqual({
      HALF: { MONTHLY: 60_000_00, ANNUAL: 600_000_00 },
      QUARTER: { MONTHLY: 90_000_00, ANNUAL: 900_000_00 },
    });
  });

  it('24 Paystack plans; full and 50% names unchanged, 25% named "founding 25%"', () => {
    expect(ALL_PLAN_KEYS).toHaveLength(24);
    const k = { plan: 'CHAMBERS', interval: 'MONTHLY' } as const;
    expect(planName({ ...k, tier: 'FULL' })).toBe('Gaskiya Chambers (monthly)');
    expect(planName({ ...k, tier: 'HALF' })).toBe('Gaskiya Chambers (monthly, founding)');
    expect(planName({ ...k, tier: 'QUARTER' })).toBe('Gaskiya Chambers (monthly, founding 25%)');
    expect(planEnvName({ ...k, tier: 'QUARTER' })).toBe(
      'PAYSTACK_PLAN_CHAMBERS_MONTHLY_FOUNDING_25',
    );
    expect(planEnvName({ ...k, tier: 'HALF' })).toBe('PAYSTACK_PLAN_CHAMBERS_MONTHLY_FOUNDING');
  });
});
