import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { foundingStepDown, lagosDateKey, lagosInstant } from '@gaskiya/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { addInterval } from '../../src/billing/billing-state.js';
import { BillingProcessor } from '../../src/billing/billing.processor.js';
import { BillingService } from '../../src/billing/billing.service.js';
import { type FakePaymentsDriver } from '../../src/billing/fake.driver.js';
import { FoundingError, markFounding, unmarkFounding } from '../../src/billing/founding.js';
import { PaymentsService } from '../../src/billing/payments.service.js';
import { runAsFirm } from '../../src/common/context/request-context.js';
import { configureApp } from '../../src/configure-app.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers } from '../helpers/firms.js';

/**
 * SPEC "Founding firms": 50% off for the first 12 months (from the first period paid at the
 * founding price), then 25% off for as long as it stays subscribed. Renewals are simulated by moving the fake Paystack
 * subscription's next payment date and calling renewed() at the renewal's time.
 */

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let fake: FakePaymentsDriver;
let jobs: BillingProcessor;
let billing: BillingService;

const DAY = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication({ rawBody: true });
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  fake = app.get(PaymentsService).fake!;
  jobs = app.get(BillingProcessor);
  billing = app.get(BillingService);
  // The tests run billing-reprice themselves, at the simulated time; a live worker would race them.
  await jobs.worker.close();
  await resetDatabase();
});

afterAll(async () => {
  await app?.close();
});

// Each test marks its own firms; the cap of 10 counts every marked firm.
beforeEach(async () => {
  await unscoped.firm.updateMany({
    where: { isFoundingMember: true },
    data: { isFoundingMember: false },
  });
});

const firmRow = (id: string) =>
  unscoped.firm.findUniqueOrThrow({ where: { id }, include: { subscription: true } });

const pastTrial = (firmId: string) =>
  unscoped.firm.update({
    where: { id: firmId },
    data: { trialEndsAt: new Date(Date.now() - DAY) },
  });

async function pay(admin: Client, plan: string, interval: 'MONTHLY' | 'ANNUAL' = 'MONTHLY') {
  const chosen = await admin.post('/billing/choose', { plan, interval });
  expect(chosen.status, JSON.stringify(chosen.body)).toBe(200);
  expect(chosen.body.kind).toBe('CHECKOUT');
  await admin.post('/billing/test-checkout', {
    reference: chosen.body.reference,
    outcome: 'success',
  });
  expect(
    (await admin.post('/billing/verify', { reference: chosen.body.reference })).body.result,
  ).toBe('paid');
  return fake.checkouts.get(chosen.body.reference)!.amountKobo;
}

/** The Paystack plan the firm's renewal is on now. */
const renewalPlan = async (firmId: string) => {
  const sub = (await firmRow(firmId)).subscription!;
  return fake.subscriptions.get(sub.paystackSubscriptionCode!)!.planCode;
};

/**
 * One renewal, as Paystack charges it on the period end: the live subscription's plan is what
 * gets charged. Then billing-reprice (queued by renewed()) moves the next renewal if its tier
 * changes. Returns the plan charged and the amount recorded.
 */
async function renew(firmId: string, opts: { early?: number; next?: Date } = {}) {
  const row = await firmRow(firmId);
  const sub = row.subscription!;
  const start = sub.currentPeriodEnd!;
  const charged = fake.subscriptions.get(sub.paystackSubscriptionCode!)!;
  const next = opts.next ?? addInterval(start, sub.pendingInterval ?? sub.interval);
  charged.nextPaymentDate = next;
  const at = new Date(start.getTime() - (opts.early ?? 0));
  await unscoped.subscription.update({ where: { firmId }, data: { currentPeriodEnd: at } });
  await runAsFirm(row, () => billing.renewed(at));
  await jobs.reprice(firmId);
  const payment = await unscoped.subscriptionPayment.findFirstOrThrow({
    where: { firmId, kind: 'RENEWAL' },
    orderBy: { paidAt: 'desc' },
  });
  return { planCode: charged.planCode, amountKobo: Number(payment.amountKobo), at };
}

describe('Founding firms: when the 12 months start', () => {
  it('a firm paying during its trial starts when the trial ends; not when marked', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await markFounding(unscoped, slug);
    expect((await firmRow(firm.id)).foundingDiscountStartedAt).toBeNull();
    expect((await admin.get('/billing')).body.founding).toMatchObject({
      tier: 'HALF',
      startedAt: null,
      stepsDownOn: null,
    });

    expect(await pay(admin, 'CHAMBERS')).toBe(12_500_00);
    const row = await firmRow(firm.id);
    expect(row.foundingDiscountStartedAt).toEqual(row.trialEndsAt);
    expect(row.foundingStepDownAt).toEqual(foundingStepDown(row.trialEndsAt));
    expect(row.subscription!.currentPeriodStart).toEqual(row.trialEndsAt);
    expect(
      await unscoped.auditLog.count({
        where: { firmId: firm.id, action: 'billing.founding_discount_started' },
      }),
    ).toBe(1);
  });

  it('a firm paying after its trial starts on the day it pays', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    await markFounding(unscoped, slug);
    const before = Date.now();
    await pay(admin, 'CHAMBERS');
    const row = await firmRow(firm.id);
    expect(row.foundingDiscountStartedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(row.foundingDiscountStartedAt!.getTime()).toBeLessThanOrEqual(Date.now());
    expect(lagosDateKey(row.foundingStepDownAt!)).toBe(
      lagosDateKey(addInterval(row.foundingDiscountStartedAt!, 'ANNUAL')),
    );
  });

  it('a paying firm that gets marked starts at its next renewal, the first at the founding price', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    await pay(admin, 'CHAMBERS');
    await markFounding(unscoped, slug);
    await jobs.reprice(firm.id);
    expect(await renewalPlan(firm.id)).toBe('PLN_fake_CHAMBERS_MONTHLY_FOUNDING');
    expect((await firmRow(firm.id)).foundingDiscountStartedAt).toBeNull();

    const periodEnd = (await firmRow(firm.id)).subscription!.currentPeriodEnd!;
    const r = await renew(firm.id);
    expect(r).toMatchObject({
      planCode: 'PLN_fake_CHAMBERS_MONTHLY_FOUNDING',
      amountKobo: 12_500_00,
    });
    const row = await firmRow(firm.id);
    expect(row.foundingDiscountStartedAt).toEqual(periodEnd);
    expect(row.foundingStepDownAt).toEqual(foundingStepDown(periodEnd));
  });

  it('unmarking clears the dates, so a firm marked again starts a new 12 months', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    await markFounding(unscoped, slug);
    await pay(admin, 'SOLO');
    expect((await firmRow(firm.id)).foundingDiscountStartedAt).not.toBeNull();
    await unmarkFounding(unscoped, slug);
    const row = await firmRow(firm.id);
    expect(row.foundingDiscountStartedAt).toBeNull();
    expect(row.foundingStepDownAt).toBeNull();
  });
});

describe('Founding firms: stepping down from 50% to 25%', () => {
  it('monthly: 11 renewals at 50%, the one on the step-down date at 25%; one renewal at a time, nothing charged at the switch', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    await markFounding(unscoped, slug);
    await pay(admin, 'CHAMBERS');
    const start = (await firmRow(firm.id)).foundingDiscountStartedAt!;
    const stepDown = (await firmRow(firm.id)).foundingStepDownAt!;
    const customer = (await firmRow(firm.id)).subscription!.paystackCustomerCode!;
    const chargesBefore = fake.charges.length;

    for (let n = 1; n <= 11; n++) {
      // Paystack keeps the day of the month it started on.
      const r = await renew(firm.id, { next: addInterval(start, 'MONTHLY', n + 1) });
      expect(r, `renewal ${n}`).toMatchObject({
        planCode: 'PLN_fake_CHAMBERS_MONTHLY_FOUNDING',
        amountKobo: 12_500_00,
      });
    }
    // After the 11th renewal the next one is on the step-down date: the renewal has already moved
    // to the 25% plan, starting on that date. One live subscription, nothing charged to move it.
    const live = fake.liveFor(customer);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({
      planCode: 'PLN_fake_CHAMBERS_MONTHLY_FOUNDING_25',
      nextPaymentDate: stepDown,
    });
    expect(fake.charges.length).toBe(chargesBefore);
    expect((await admin.get('/billing')).body.founding).toMatchObject({
      tier: 'HALF',
      stepsDownOn: stepDown.toISOString(),
    });

    const twelfth = await renew(firm.id, { next: addInterval(start, 'MONTHLY', 13) });
    expect(twelfth).toMatchObject({
      planCode: 'PLN_fake_CHAMBERS_MONTHLY_FOUNDING_25',
      amountKobo: 18_750_00,
    });
    expect(twelfth.at).toEqual(stepDown);
    // And from then on, for as long as it stays subscribed.
    const after = await renew(firm.id, { next: addInterval(start, 'MONTHLY', 14) });
    expect(after).toMatchObject({
      planCode: 'PLN_fake_CHAMBERS_MONTHLY_FOUNDING_25',
      amountKobo: 18_750_00,
    });
    expect((await admin.get('/billing')).body.founding).toMatchObject({
      tier: 'QUARTER',
      stepsDownOn: null,
    });
    expect(fake.liveFor(customer)).toHaveLength(1);
  });

  it('a renewal a few hours early on the step-down day is already at 25%', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    await markFounding(unscoped, slug);
    await pay(admin, 'SOLO');
    // The step-down at 15:00 Lagos that day, so "3 hours early" is still the same Lagos day
    // whatever time the suite runs (it failed between 00:00 and 03:00 Lagos).
    const due = (await firmRow(firm.id)).foundingStepDownAt!;
    const stepDown = lagosInstant(lagosDateKey(due), '15:00');
    await unscoped.firm.update({ where: { id: firm.id }, data: { foundingStepDownAt: stepDown } });
    // Jump to the period that ends on the step-down date.
    await unscoped.subscription.update({
      where: { firmId: firm.id },
      data: {
        currentPeriodStart: addInterval(stepDown, 'MONTHLY', -1),
        currentPeriodEnd: stepDown,
      },
    });
    await jobs.reprice(firm.id);
    expect(await renewalPlan(firm.id)).toBe('PLN_fake_SOLO_MONTHLY_FOUNDING_25');
    const r = await renew(firm.id, { early: 3 * HOUR });
    expect(lagosDateKey(r.at)).toBe(lagosDateKey(stepDown));
    expect(r.amountKobo).toBe(11_250_00);
  });

  it('annual: the year chosen at the first payment is at 50%, the next annual renewal at 25%', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    await markFounding(unscoped, slug);
    expect(await pay(admin, 'CHAMBERS', 'ANNUAL')).toBe(125_000_00);
    const row = await firmRow(firm.id);
    // The year ends on the step-down date, so the renewal is set up at 25% straight away.
    expect(row.subscription!.currentPeriodEnd).toEqual(row.foundingStepDownAt);
    expect(await renewalPlan(firm.id)).toBe('PLN_fake_CHAMBERS_ANNUAL_FOUNDING_25');
    expect((await admin.get('/billing')).body.founding).toMatchObject({
      tier: 'HALF',
      stepsDownOn: row.foundingStepDownAt!.toISOString(),
    });
    const r = await renew(firm.id);
    expect(r).toMatchObject({
      planCode: 'PLN_fake_CHAMBERS_ANNUAL_FOUNDING_25',
      amountKobo: 187_500_00,
    });
  });

  it('switching to annual later in the 50% period is charged at 25%, with a warning first', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    await markFounding(unscoped, slug);
    await pay(admin, 'CHAMBERS');
    await renew(firm.id);
    await renew(firm.id);

    const quote = (await admin.get('/billing/quote?plan=CHAMBERS&interval=ANNUAL')).body;
    expect(quote).toMatchObject({
      kind: 'SCHEDULED',
      tier: 'QUARTER',
      priceKobo: 187_500_00,
      dueNowKobo: 0,
      laterPriceKobo: null,
    });
    // The monthly price for the rest of the 50% period is unchanged meanwhile.
    expect((await admin.get('/billing')).body.founding.tier).toBe('HALF');
    expect(
      (await admin.post('/billing/choose', { plan: 'CHAMBERS', interval: 'ANNUAL' })).body.kind,
    ).toBe('SCHEDULED');
    expect(await renewalPlan(firm.id)).toBe('PLN_fake_CHAMBERS_ANNUAL_FOUNDING_25');
    // The price changes when the annual year starts, not at the step-down date.
    const end = (await firmRow(firm.id)).subscription!.currentPeriodEnd!;
    expect((await admin.get('/billing')).body.founding.stepsDownOn).toBe(end.toISOString());
    const r = await renew(firm.id);
    expect(r).toMatchObject({
      planCode: 'PLN_fake_CHAMBERS_ANNUAL_FOUNDING_25',
      amountKobo: 187_500_00,
    });
  });
});

describe('Founding firms: plan changes keep the tier', () => {
  it('at 25%: an upgrade charges 25% of the difference; a downgrade renews at 25%', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    await markFounding(unscoped, slug);
    await pay(admin, 'CHAMBERS');
    const stepDown = (await firmRow(firm.id)).foundingStepDownAt!;
    // The period that starts on the step-down date, at 25%.
    await unscoped.subscription.update({
      where: { firmId: firm.id },
      data: { currentPeriodStart: stepDown, currentPeriodEnd: addInterval(stepDown, 'MONTHLY') },
    });
    await jobs.reprice(firm.id);

    const up = (await admin.get('/billing/quote?plan=FIRM&interval=MONTHLY')).body;
    // ₦33,750 − ₦18,750 for the whole period (it hasn't started yet in real time).
    expect(up).toMatchObject({ kind: 'UPGRADE', tier: 'QUARTER', dueNowKobo: 15_000_00 });
    const charges = fake.charges.length;
    expect(
      (await admin.post('/billing/choose', { plan: 'FIRM', interval: 'MONTHLY' })).body,
    ).toEqual({
      kind: 'UPGRADED',
    });
    expect(fake.charges.slice(charges).map((c) => c.amountKobo)).toEqual([15_000_00]);
    expect(await renewalPlan(firm.id)).toBe('PLN_fake_FIRM_MONTHLY_FOUNDING_25');

    const down = (await admin.get('/billing/quote?plan=CHAMBERS&interval=MONTHLY')).body;
    expect(down).toMatchObject({ kind: 'SCHEDULED', tier: 'QUARTER', priceKobo: 18_750_00 });
    await admin.post('/billing/choose', { plan: 'CHAMBERS', interval: 'MONTHLY' });
    expect(await renewalPlan(firm.id)).toBe('PLN_fake_CHAMBERS_MONTHLY_FOUNDING_25');
  });

  it('at 50%: an upgrade charges 50% of the difference and renews at 50% until the step-down', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    await markFounding(unscoped, slug);
    await pay(admin, 'CHAMBERS');
    const up = (await admin.get('/billing/quote?plan=FIRM&interval=MONTHLY')).body;
    expect(up).toMatchObject({
      kind: 'UPGRADE',
      tier: 'HALF',
      priceKobo: 22_500_00,
      laterPriceKobo: 33_750_00,
    });
    expect(up.dueNowKobo).toBeGreaterThan(9_000_00);
    expect(up.dueNowKobo).toBeLessThanOrEqual(10_000_00);
    await admin.post('/billing/choose', { plan: 'FIRM', interval: 'MONTHLY' });
    expect(await renewalPlan(firm.id)).toBe('PLN_fake_FIRM_MONTHLY_FOUNDING');
  });
});

describe('Founding firms: step-down emails', () => {
  it('Admins are emailed 30 and 7 days before, once each; counts only in the audit', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    await markFounding(unscoped, slug);
    await pay(admin, 'CHAMBERS');
    const stepDown = (await firmRow(firm.id)).foundingStepDownAt!;
    const row = await firmRow(firm.id);
    const daily = (daysBefore: number) =>
      runAsFirm(row, () => billing.foundingDaily(new Date(stepDown.getTime() - daysBefore * DAY)));

    expect(await daily(31)).toMatchObject({ notice: null, sent: 0 });
    expect(await daily(30)).toMatchObject({ notice: 30, sent: 1 });
    expect(await daily(29)).toMatchObject({ notice: 30, sent: 0 }); // already sent
    expect(await daily(8)).toMatchObject({ notice: 30, sent: 0 });
    expect(await daily(7)).toMatchObject({ notice: 7, sent: 1 });
    expect(await daily(3)).toMatchObject({ notice: 7, sent: 0 });

    const logs = await unscoped.notificationLog.findMany({
      where: { firmId: firm.id, template: 'billing.founding-step-down' },
    });
    expect(logs).toHaveLength(2);
    const audit = await unscoped.auditLog.findMany({
      where: { firmId: firm.id, action: 'billing.founding_step_down_notice' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => a.changes)).toEqual([
      { days: 30, on: stepDown.toISOString(), sent: 1 },
      { days: 7, on: stepDown.toISOString(), sent: 1 },
    ]);
    // Counts only: no addresses in the audit.
    expect(JSON.stringify(audit)).not.toContain('@');
  });

  it('the email says what changes and when', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    await markFounding(unscoped, slug);
    await pay(admin, 'CHAMBERS');
    const row = await firmRow(firm.id);
    const sent: string[] = [];
    const email = (
      billing as unknown as {
        email: { send: (m: { email: { text: string } }) => Promise<boolean> };
      }
    ).email;
    const original = email.send.bind(email);
    email.send = (m) => {
      sent.push(m.email.text);
      return original(m as never);
    };
    try {
      await runAsFirm(row, () =>
        billing.foundingDaily(new Date(row.foundingStepDownAt!.getTime() - 7 * DAY)),
      );
    } finally {
      email.send = original;
    }
    expect(sent[0]).toContain('Your founding price changes from ₦12,500 to ₦18,750 a month on ');
    expect(sent[0]).toContain('You keep 25% off for as long as you stay subscribed.');
  });

  it('no email once the firm has cancelled', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    await markFounding(unscoped, slug);
    await pay(admin, 'CHAMBERS');
    expect((await admin.post('/billing/cancel')).status).toBe(204);
    const row = await firmRow(firm.id);
    expect(
      await runAsFirm(row, () =>
        billing.foundingDaily(new Date(row.foundingStepDownAt!.getTime() - 7 * DAY)),
      ),
    ).toMatchObject({ notice: null, sent: 0 });
  });
});

describe('Founding firms: the cap', () => {
  it('stays 10 firms, at 50% and 25% alike', async () => {
    const firms = [];
    for (let i = 0; i < 10; i++) {
      const f = await h.newFirm();
      await markFounding(unscoped, f.slug);
      firms.push(f);
    }
    // One of them already at 25% still counts.
    await unscoped.firm.update({
      where: { id: firms[0]!.firm.id },
      data: {
        foundingDiscountStartedAt: new Date(Date.now() - 400 * DAY),
        foundingStepDownAt: new Date(Date.now() - 35 * DAY),
      },
    });
    await expect(markFounding(unscoped, (await h.newFirm()).slug)).rejects.toThrow(FoundingError);
    expect(await unscoped.firm.count({ where: { isFoundingMember: true } })).toBe(10);
  });
});
