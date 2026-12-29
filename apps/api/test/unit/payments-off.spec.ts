// PAYMENTS_DRIVER=off (30 Dec 2026): production before Paystack live mode. Nothing can be bought,
// webhooks are never trusted, the daily jobs find nothing to check, and the trial emails stop
// asking Admins to choose a plan.
import { describe, expect, it } from 'vitest';
import { OffPaymentsDriver } from '../../src/billing/off.driver.js';
import {
  subscriptionEndedTemplate,
  trialExtendedTemplate,
  welcomeTipTemplate,
} from '../../src/notifications/email.templates.js';

describe('payments off', () => {
  const d = new OffPaymentsDriver();

  it('refuses every call that would take money, with PAYMENTS_UNAVAILABLE', async () => {
    const calls: [string, () => Promise<unknown>][] = [
      ['initialize', () => d.initialize()],
      ['verify', () => d.verify()],
      ['chargeCard', () => d.chargeCard()],
      ['createSubscription', () => d.createSubscription()],
      ['planCode', () => d.planCode()],
      ['packPlanCode', () => d.packPlanCode()],
    ];
    for (const [name, call] of calls) {
      await expect((async () => call())(), name).rejects.toMatchObject({
        code: 'PAYMENTS_UNAVAILABLE',
        status: 503,
      });
    }
  });

  it('trusts no webhook and gives the daily jobs nothing to check', async () => {
    expect(d.verifySignature()).toBe(false);
    expect((await d.knownPlanCodes()).size).toBe(0);
    expect((await d.knownPackCodes()).size).toBe(0);
    expect(await d.subscriptionsOf()).toEqual([]);
    expect(d.testMode).toBe(false);
  });

  it('trial emails ask for a reply instead of a plan', () => {
    const link = 'https://okafor.gaskiya.ng/settings/billing';
    const ended = subscriptionEndedTemplate({
      firmName: 'Okafor',
      trial: true,
      link,
      paymentsOpen: false,
    });
    expect(ended.text).not.toContain('Choose a plan');
    expect(ended.text).toContain('Paying online opens soon');
    expect(subscriptionEndedTemplate({ firmName: 'Okafor', trial: true, link }).text).toContain(
      'Choose a plan',
    );
    const tip = welcomeTipTemplate({
      day: 7,
      name: 'Ngozi',
      firmName: 'Okafor',
      team: true,
      daysLeft: 7,
      url: (p) => `https://okafor.gaskiya.ng${p}`,
      paymentsOpen: false,
    });
    expect(tip.text).not.toContain('Choose a plan');
    const extended = trialExtendedTemplate({
      firmName: 'Okafor',
      endsOn: 'Tue 16 Feb 2027',
      link,
      paymentsOpen: false,
    });
    expect(extended.subject).toBe("Okafor's free trial now runs to Tue 16 Feb 2027");
    expect(extended.text).not.toContain(link);
  });
});
