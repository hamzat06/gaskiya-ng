import { describe, expect, it } from 'vitest';
import { addInterval, effectiveStatus, prorate } from '../../src/billing/billing-state.js';

const DAY = 24 * 3600 * 1000;
const now = new Date('2027-03-10T12:00:00Z');
const at = (days: number) => new Date(now.getTime() + days * DAY);
const base = { trialEndsAt: at(5), currentPeriodEnd: null, graceUntil: null };

describe('effectiveStatus', () => {
  it('trial runs to its end, then expires', () => {
    expect(effectiveStatus({ ...base, subscriptionStatus: 'TRIAL' }, now).status).toBe('TRIAL');
    expect(
      effectiveStatus({ ...base, subscriptionStatus: 'TRIAL', trialEndsAt: at(0) }, now).status,
    ).toBe('EXPIRED');
  });

  it('active: a day to hear about the renewal, then grace from the period end, then expired', () => {
    const s = { ...base, subscriptionStatus: 'ACTIVE' as const };
    expect(effectiveStatus({ ...s, currentPeriodEnd: at(-0.5) }, now).status).toBe('ACTIVE');
    const grace = effectiveStatus({ ...s, currentPeriodEnd: at(-2) }, now);
    expect(grace).toEqual({ status: 'GRACE', graceUntil: at(5) });
    expect(effectiveStatus({ ...s, currentPeriodEnd: at(-8) }, now).status).toBe('EXPIRED');
  });

  it('grace ends at graceUntil; cancelled ends at the period end', () => {
    expect(
      effectiveStatus({ ...base, subscriptionStatus: 'GRACE', graceUntil: at(1) }, now).status,
    ).toBe('GRACE');
    expect(
      effectiveStatus({ ...base, subscriptionStatus: 'GRACE', graceUntil: at(-1) }, now).status,
    ).toBe('EXPIRED');
    expect(
      effectiveStatus({ ...base, subscriptionStatus: 'CANCELLED', currentPeriodEnd: at(1) }, now)
        .status,
    ).toBe('CANCELLED');
    expect(
      effectiveStatus({ ...base, subscriptionStatus: 'CANCELLED', currentPeriodEnd: at(-1) }, now)
        .status,
    ).toBe('EXPIRED');
  });
});

describe('addInterval', () => {
  it('keeps the day of the month, or the month’s last day', () => {
    expect(addInterval(new Date('2027-01-31T09:00:00Z'), 'MONTHLY').toISOString()).toBe(
      '2027-02-28T09:00:00.000Z',
    );
    expect(addInterval(new Date('2027-01-15T09:00:00Z'), 'MONTHLY').toISOString()).toBe(
      '2027-02-15T09:00:00.000Z',
    );
    expect(addInterval(new Date('2028-02-29T09:00:00Z'), 'ANNUAL').toISOString()).toBe(
      '2029-02-28T09:00:00.000Z',
    );
    expect(addInterval(new Date('2027-03-15T09:00:00Z'), 'MONTHLY', -1).toISOString()).toBe(
      '2027-02-15T09:00:00.000Z',
    );
  });
});

describe('prorate', () => {
  it('charges the share of the period left, in whole naira, nothing under ₦100', () => {
    const end = new Date('2027-04-10T12:00:00Z'); // 31-day period, half left at 2027-03-26
    expect(prorate(75_000_00, end, 'MONTHLY', end)).toBe(0);
    expect(prorate(75_000_00, end, 'MONTHLY', new Date('2027-03-10T12:00:00Z'))).toBe(75_000_00);
    const half = prorate(75_000_00, end, 'MONTHLY', new Date('2027-03-26T00:00:00Z'));
    expect(half % 100).toBe(0);
    expect(half).toBeGreaterThan(36_000_00);
    expect(half).toBeLessThan(39_000_00);
    expect(prorate(30_000_00, end, 'MONTHLY', new Date('2027-04-10T11:00:00Z'))).toBe(0);
  });
});
