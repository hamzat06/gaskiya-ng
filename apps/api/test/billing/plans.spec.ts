import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { BillingService } from '../../src/billing/billing.service.js';
import { runAsFirm } from '../../src/common/context/request-context.js';
import { BillingProcessor } from '../../src/billing/billing.processor.js';
import { type FakePaymentsDriver } from '../../src/billing/fake.driver.js';
import { PaymentsService } from '../../src/billing/payments.service.js';
import { configureApp } from '../../src/configure-app.js';
import { FoundingError, markFounding, unmarkFounding } from '../../src/billing/founding.js';
import { validateEnv } from '../../src/config/env.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let fake: FakePaymentsDriver;
let jobs: BillingProcessor;
let billing: BillingService;

const DAY = 24 * 3600 * 1000;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication({ rawBody: true });
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  fake = app.get(PaymentsService).fake!;
  jobs = app.get(BillingProcessor);
  billing = app.get(BillingService);
  await resetDatabase();
});

afterAll(async () => {
  await app?.close();
});

/** Chooses a plan that needs checkout, pays on the fake checkout, and comes back. */
async function pay(
  admin: Client,
  plan: 'SOLO' | 'CHAMBERS' | 'FIRM' | 'PRO',
  interval: 'MONTHLY' | 'ANNUAL' = 'MONTHLY',
  free = { memberships: [] as string[], invites: [] as string[] },
) {
  const chosen = await admin.post('/billing/choose', { plan, interval, free });
  expect(chosen.status, JSON.stringify(chosen.body)).toBe(200);
  expect(chosen.body.kind).toBe('CHECKOUT');
  expect(
    (
      await admin.post('/billing/test-checkout', {
        reference: chosen.body.reference,
        outcome: 'success',
      })
    ).status,
  ).toBe(204);
  const verified = await admin.post('/billing/verify', { reference: chosen.body.reference });
  expect(verified.status).toBe(200);
  expect(verified.body.result).toBe('paid');
  return { reference: chosen.body.reference as string, url: chosen.body.url as string };
}

const firmRow = (id: string) =>
  unscoped.firm.findUniqueOrThrow({ where: { id }, include: { subscription: true } });
const addClient = (c: Client) =>
  c.post('/clients', { type: 'INDIVIDUAL', name: `Client ${Date.now()}` });

const pastTrial = (firmId: string) =>
  unscoped.firm.update({
    where: { id: firmId },
    data: { trialEndsAt: new Date(Date.now() - DAY) },
  });
const renewalCode = async (firmId: string) =>
  fake.subscriptions.get((await firmRow(firmId)).subscription!.paystackSubscriptionCode!)!.planCode;
/** Ends the paid period now; the next request brings the status up to date. */
const endPeriod = (firmId: string) =>
  unscoped.subscription.update({
    where: { firmId },
    data: { currentPeriodEnd: new Date(Date.now() - 1000) },
  });

describe('Chambers plan', () => {
  it('has 3 seats: a 4th person cannot be invited', async () => {
    const { admin, firm } = await h.newFirm();
    await h.join(admin, firm.slug, 'LAWYER', 'Bola Lawyer');
    await h.join(admin, firm.slug, 'STAFF', 'Chi Staff');
    await pastTrial(firm.id);
    await pay(admin, 'CHAMBERS');
    expect((await firmRow(firm.id)).plan).toBe('CHAMBERS');
    expect((await admin.get('/members')).body.seats).toEqual({ used: 3, limit: 3 });
    const fourth = await admin.post('/invites', {
      email: `x-${Date.now()}@example.ng`,
      role: 'LAWYER',
    });
    expect(fourth.status).toBe(403);
    expect(fourth.body.error.code).toBe('SEAT_LIMIT');
  });

  it('Solo blocks team features in the API; Chambers allows them', async () => {
    const solo = await h.newFirm();
    const pending = (
      await solo.admin.post('/invites', { email: `p-${Date.now()}@example.ng`, role: 'LAWYER' })
    ).body.id as string;
    await pay(solo.admin, 'SOLO', 'MONTHLY', { memberships: [], invites: [pending] });
    const blocked = [
      await solo.admin.post('/invites', { email: `n-${Date.now()}@example.ng`, role: 'LAWYER' }),
      await solo.admin.post(`/invites/${pending}/resend`),
      await solo.admin.patch(`/members/${solo.adminMembershipId}/role`, { role: 'LAWYER' }),
    ];
    for (const r of blocked) {
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('PLAN_REQUIRED');
      expect(r.body.error.message).toContain('Chambers plan or higher');
    }

    const chambers = await h.newFirm();
    const bola = await h.join(chambers.admin, chambers.slug, 'LAWYER', 'Bola Lawyer');
    await pay(chambers.admin, 'CHAMBERS');
    expect(
      (
        await chambers.admin.post('/invites', {
          email: `c-${Date.now()}@example.ng`,
          role: 'STAFF',
        })
      ).status,
    ).toBe(201);
    expect(
      (await chambers.admin.patch(`/members/${bola.membershipId}/role`, { role: 'STAFF' })).status,
    ).toBe(204);
    const client = await addClient(chambers.admin);
    const assigned = await chambers.admin.post('/cases', {
      title: 'Chambers v. Team',
      caseType: 'CIVIL',
      clientId: client.body.id,
      assigneeIds: [chambers.adminMembershipId, bola.membershipId],
    });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(201);
  });

  it('Firm → Chambers: the Admin picks who to deactivate first; they go when the change applies', async () => {
    const { admin, firm } = await h.newFirm();
    const people = [];
    for (const name of ['Bola One', 'Chi Two', 'Dayo Three'])
      people.push(await h.join(admin, firm.slug, 'LAWYER', name));
    await pastTrial(firm.id);
    await pay(admin, 'FIRM');

    const short = await admin.post('/billing/choose', {
      plan: 'CHAMBERS',
      interval: 'MONTHLY',
      free: { memberships: [], invites: [] },
    });
    expect(short.status).toBe(409);
    expect(short.body.error.code).toBe('SEATS_TO_FREE');
    expect(short.body.error.message).toContain('The Chambers plan has 3 seats. Pick 1 more');

    const down = await admin.post('/billing/choose', {
      plan: 'CHAMBERS',
      interval: 'MONTHLY',
      free: { memberships: [people[2]!.membershipId], invites: [] },
    });
    expect(down.body.kind).toBe('SCHEDULED');
    expect(await renewalCode(firm.id)).toBe('PLN_fake_CHAMBERS_MONTHLY');

    const code = (await firmRow(firm.id)).subscription!.paystackSubscriptionCode!;
    fake.subscriptions.get(code)!.nextPaymentDate = new Date(Date.now() + 30 * DAY);
    await endPeriod(firm.id);
    await jobs.daily();
    expect((await firmRow(firm.id)).plan).toBe('CHAMBERS');
    expect(
      (await unscoped.membership.findUniqueOrThrow({ where: { id: people[2]!.membershipId } }))
        .status,
    ).toBe('DEACTIVATED');
    expect((await admin.get('/members')).body.seats).toEqual({ used: 3, limit: 3 });
  });

  it('Chambers → Solo also asks who to deactivate', async () => {
    const { admin, firm } = await h.newFirm();
    const bola = await h.join(admin, firm.slug, 'LAWYER', 'Bola Lawyer');
    await pastTrial(firm.id);
    await pay(admin, 'CHAMBERS');
    const short = await admin.post('/billing/choose', {
      plan: 'SOLO',
      interval: 'MONTHLY',
      free: { memberships: [], invites: [] },
    });
    expect(short.status).toBe(409);
    expect(short.body.error.code).toBe('SEATS_TO_FREE');
    const down = await admin.post('/billing/choose', {
      plan: 'SOLO',
      interval: 'MONTHLY',
      free: { memberships: [bola.membershipId], invites: [] },
    });
    expect(down.body.kind).toBe('SCHEDULED');
  });
});

describe('Founding firms', () => {
  it('pay half on subscribe and upgrade, 25% on a later switch to annual; the discount ends when a cancelled period ends', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await pastTrial(firm.id);
    expect((await markFounding(unscoped, slug)).changed).toBe(true);
    expect((await admin.get('/billing')).body.foundingMember).toBe(true);

    const quote = (await admin.get('/billing/quote?plan=CHAMBERS&interval=MONTHLY')).body;
    expect(quote).toMatchObject({
      founding: true,
      priceKobo: 12_500_00,
      fullPriceKobo: 25_000_00,
      dueNowKobo: 12_500_00,
    });
    await pay(admin, 'CHAMBERS');
    expect(await renewalCode(firm.id)).toBe('PLN_fake_CHAMBERS_MONTHLY_FOUNDING');

    // Upgrade: half the difference (₦22,500 − ₦12,500 for nearly a month), founding renewals.
    const up = (await admin.get('/billing/quote?plan=FIRM&interval=MONTHLY')).body;
    expect(up.kind).toBe('UPGRADE');
    expect(up.dueNowKobo).toBeGreaterThan(9_000_00);
    expect(up.dueNowKobo).toBeLessThanOrEqual(10_000_00);
    expect(
      (await admin.post('/billing/choose', { plan: 'FIRM', interval: 'MONTHLY' })).body,
    ).toEqual({ kind: 'UPGRADED' });
    expect(await renewalCode(firm.id)).toBe('PLN_fake_FIRM_MONTHLY_FOUNDING');

    // Downgrade to annual: scheduled on the 25% founding plan (annual at 50% is only for the
    // year chosen at the first payment; SPEC "Founding firms").
    const down = await admin.post('/billing/choose', {
      plan: 'SOLO',
      interval: 'ANNUAL',
      free: { memberships: [], invites: [] },
    });
    expect(down.body.kind).toBe('SCHEDULED');
    expect(await renewalCode(firm.id)).toBe('PLN_fake_SOLO_ANNUAL_FOUNDING_25');

    // Cancelled: still founding until the paid period ends…
    expect((await admin.post('/billing/cancel')).status).toBe(204);
    expect((await firmRow(firm.id)).isFoundingMember).toBe(true);
    // …then the flag is cleared, and coming back costs full price.
    await endPeriod(firm.id);
    expect((await admin.get('/billing')).body.status).toBe('EXPIRED');
    const after = await firmRow(firm.id);
    expect(after.isFoundingMember).toBe(false);
    expect(after.foundingMarkedAt).toBeNull();
    expect(
      await unscoped.auditLog.count({
        where: { firmId: firm.id, action: 'billing.founding_ended' },
      }),
    ).toBe(1);
    expect((await admin.get('/billing/quote?plan=CHAMBERS&interval=MONTHLY')).body).toMatchObject({
      founding: false,
      priceKobo: 25_000_00,
    });
  });

  it('grace running out keeps the founding price; 30 days expired without paying ends it; paying in time keeps it', async () => {
    const lapse = async () => {
      const f = await h.newFirm();
      await pastTrial(f.firm.id);
      await markFounding(unscoped, f.slug);
      await pay(f.admin, 'CHAMBERS');
      // Renewals failed and the 7 days of grace are over.
      await unscoped.firm.update({
        where: { id: f.firm.id },
        data: { subscriptionStatus: 'GRACE' },
      });
      await unscoped.subscription.update({
        where: { firmId: f.firm.id },
        data: {
          status: 'GRACE',
          currentPeriodEnd: new Date(Date.now() - 8 * DAY),
          graceUntil: new Date(Date.now() - 1000),
        },
      });
      expect((await f.admin.get('/billing')).body.status).toBe('EXPIRED');
      const row = await firmRow(f.firm.id);
      expect(row.isFoundingMember).toBe(true);
      expect(row.expiredAt).not.toBeNull();
      return f;
    };

    // 29 days later: still founding. Day 30: gone.
    const late = await lapse();
    await jobs.daily(new Date(Date.now() + 29 * DAY));
    expect((await firmRow(late.firm.id)).isFoundingMember).toBe(true);
    await jobs.daily(new Date(Date.now() + 30 * DAY + 60_000));
    expect((await firmRow(late.firm.id)).isFoundingMember).toBe(false);
    expect(
      await unscoped.auditLog.findFirst({
        where: { firmId: late.firm.id, action: 'billing.founding_ended' },
        select: { changes: true },
      }),
    ).toMatchObject({ changes: { because: 'expired 30 days without paying' } });

    // Pays again within the 30 days: half price, and still founding after the deadline.
    const back = await lapse();
    const quote = (await back.admin.get('/billing/quote?plan=CHAMBERS&interval=MONTHLY')).body;
    expect(quote).toMatchObject({ founding: true, priceKobo: 12_500_00 });
    await pay(back.admin, 'CHAMBERS');
    expect(await renewalCode(back.firm.id)).toBe('PLN_fake_CHAMBERS_MONTHLY_FOUNDING');
    expect((await firmRow(back.firm.id)).expiredAt).toBeNull();
    await jobs.daily(new Date(Date.now() + 31 * DAY));
    expect((await firmRow(back.firm.id)).isFoundingMember).toBe(true);
  });

  it('a trial ending does not clear the flag; marking a paying firm moves its renewal to half price', async () => {
    const trial = await h.newFirm();
    await markFounding(unscoped, trial.slug);
    await pastTrial(trial.firm.id);
    expect((await trial.admin.get('/billing')).body.status).toBe('EXPIRED');
    expect((await firmRow(trial.firm.id)).isFoundingMember).toBe(true);

    const paying = await h.newFirm();
    await pastTrial(paying.firm.id);
    await pay(paying.admin, 'FIRM', 'ANNUAL');
    expect(await renewalCode(paying.firm.id)).toBe('PLN_fake_FIRM_ANNUAL');
    await markFounding(unscoped, paying.slug);
    expect(await jobs.reprice(paying.firm.id)).toEqual({ result: 'moved' });
    expect(await renewalCode(paying.firm.id)).toBe('PLN_fake_FIRM_ANNUAL_FOUNDING');
    await unmarkFounding(unscoped, paying.slug);
    expect(await jobs.reprice(paying.firm.id)).toEqual({ result: 'moved' });
    expect(await renewalCode(paying.firm.id)).toBe('PLN_fake_FIRM_ANNUAL');
    expect(
      await unscoped.auditLog.count({
        where: {
          firmId: paying.firm.id,
          action: { in: ['firm.founding_marked', 'firm.founding_unmarked'] },
        },
      }),
    ).toBe(2);
  });

  it('the script refuses an 11th founding firm', async () => {
    const marked = await unscoped.firm.count({ where: { isFoundingMember: true } });
    for (let i = marked; i < 10; i++) await markFounding(unscoped, (await h.newFirm()).slug);
    expect(await unscoped.firm.count({ where: { isFoundingMember: true } })).toBe(10);
    const eleventh = await h.newFirm();
    await expect(markFounding(unscoped, eleventh.slug)).rejects.toThrow(FoundingError);
    await expect(markFounding(unscoped, eleventh.slug)).rejects.toThrow(
      /already 10 founding firms/,
    );
    expect((await firmRow(eleventh.firm.id)).isFoundingMember).toBe(false);
    await expect(markFounding(unscoped, 'no-such-firm')).rejects.toThrow(/No firm at no-such-firm/);
    // Leave room for the tests after this one.
    for (const f of await unscoped.firm.findMany({ where: { isFoundingMember: true } }))
      await unmarkFounding(unscoped, f.slug);
  });
});

describe('Moving a renewal to another Paystack plan', () => {
  /** A paying Firm-plan firm; returns what the switch tests need. */
  async function paying(plan: 'FIRM' | 'CHAMBERS' = 'FIRM') {
    const f = await h.newFirm();
    await pastTrial(f.firm.id);
    await pay(f.admin, plan);
    const sub = (await firmRow(f.firm.id)).subscription!;
    return { ...f, customer: sub.paystackCustomerCode!, oldCode: sub.paystackSubscriptionCode! };
  }

  it('no charge now, one renewal on the old date, no moment without a renewal', async () => {
    const f = await paying();
    const oldDate = fake.subscriptions.get(f.oldCode)!.nextPaymentDate;
    const charges = fake.charges.length;
    const created = fake.subscriptions.size;

    await markFounding(unscoped, f.slug);
    expect(await jobs.reprice(f.firm.id)).toEqual({ result: 'moved' });

    expect(fake.charges.length).toBe(charges); // nothing charged by the switch
    expect(fake.subscriptions.size).toBe(created + 1); // exactly one new subscription
    const live = fake.liveFor(f.customer);
    expect(live).toHaveLength(1); // one renewal will charge on the date, not two
    expect(live[0]).toMatchObject({
      planCode: 'PLN_fake_FIRM_MONTHLY_FOUNDING',
      nextPaymentDate: oldDate, // the old subscription's next payment date
    });
    expect(fake.subscriptions.get(f.oldCode)!.disabled).toBe(true);
    // Running it again changes nothing.
    expect(await jobs.reprice(f.firm.id)).toEqual({ result: 'up to date' });
    expect(fake.subscriptions.size).toBe(created + 1);
  });

  it('disabling the old one fails: the old keeps renewing, the retry finishes the same switch', async () => {
    const f = await paying();
    await markFounding(unscoped, f.slug);
    const created = fake.subscriptions.size;

    fake.failNext.disable = true;
    await expect(jobs.reprice(f.firm.id)).rejects.toThrow(/unavailable/);
    // Half done: the new one exists and is recorded; the old is still on. Never zero renewals.
    let sub = (await firmRow(f.firm.id)).subscription!;
    expect(sub.paystackSubscriptionCode).toBe(f.oldCode);
    expect(sub.renewalSwitchCode).toBeTruthy();
    expect(fake.subscriptions.get(f.oldCode)!.disabled).toBe(false);
    expect(fake.liveFor(f.customer).length).toBeGreaterThanOrEqual(1);
    // The firm keeps full access meanwhile.
    expect((await addClient(f.admin)).status).toBe(201);

    // The retry: no third subscription, the recorded one is used, the old is stopped.
    expect(await jobs.reprice(f.firm.id)).toEqual({ result: 'moved' });
    expect(fake.subscriptions.size).toBe(created + 1);
    sub = (await firmRow(f.firm.id)).subscription!;
    expect(sub.renewalSwitchCode).toBeNull();
    expect(fake.liveFor(f.customer)).toEqual([
      expect.objectContaining({
        code: sub.paystackSubscriptionCode,
        planCode: 'PLN_fake_FIRM_MONTHLY_FOUNDING',
      }),
    ]);
  });

  it('creating the new one fails during an upgrade: the upgrade stands, the old renewal stays, a retry moves it', async () => {
    const f = await paying('CHAMBERS');
    const reported = vi.spyOn(billing, 'renewalMoveFailed');
    fake.failNext.create = true;
    const up = await f.admin.post('/billing/choose', { plan: 'FIRM', interval: 'MONTHLY' });
    expect(up.body).toEqual({ kind: 'UPGRADED' }); // paid for, so it applies now
    expect((await firmRow(f.firm.id)).plan).toBe('FIRM');
    expect(fake.liveFor(f.customer)).toEqual([
      expect.objectContaining({ code: f.oldCode, planCode: 'PLN_fake_CHAMBERS_MONTHLY' }),
    ]);
    // Reported (log, Sentry, inspector Payments tab) and queued for retry.
    expect(reported).toHaveBeenCalledWith(f.firm.id, 'upgrade', expect.any(Error));
    reported.mockRestore();
    expect(await jobs.reprice(f.firm.id)).toEqual({ result: 'moved' });
    expect(fake.liveFor(f.customer)).toEqual([
      expect.objectContaining({ planCode: 'PLN_fake_FIRM_MONTHLY' }),
    ]);
  });

  it('a half-done switch to a plan no longer wanted is stopped before the new one starts', async () => {
    const f = await paying();
    await markFounding(unscoped, f.slug);
    fake.failNext.disable = true;
    await expect(jobs.reprice(f.firm.id)).rejects.toThrow();
    const stale = (await firmRow(f.firm.id)).subscription!.renewalSwitchCode!;
    // Before the retry, the firm is unmarked again: the target is the full-price plan.
    await unmarkFounding(unscoped, f.slug);
    expect(await runAsFirm({ id: f.firm.id, slug: f.slug }, () => billing.syncRenewal())).toBe(
      'moved',
    );
    expect(fake.subscriptions.get(stale)!.disabled).toBe(true);
    expect(fake.liveFor(f.customer)).toEqual([
      expect.objectContaining({ planCode: 'PLN_fake_FIRM_MONTHLY' }),
    ]);
  });
});

describe('Paystack plan codes from the environment', () => {
  it('accepts PAYSTACK_PLAN_<PLAN>_<INTERVAL>[_FOUNDING] codes and refuses anything else', () => {
    const ok = validateEnv({
      ...process.env,
      PAYSTACK_PLAN_CHAMBERS_MONTHLY: 'PLN_abc123',
      PAYSTACK_PLAN_CHAMBERS_ANNUAL_FOUNDING: 'PLN_def456',
    }) as Record<string, unknown>;
    expect(ok.PAYSTACK_PLAN_CHAMBERS_MONTHLY).toBe('PLN_abc123');
    expect(ok.PAYSTACK_PLAN_CHAMBERS_ANNUAL_FOUNDING).toBe('PLN_def456');
    expect(() => validateEnv({ ...process.env, PAYSTACK_PLAN_FIRM_MONTHLY: 'not-a-code' })).toThrow(
      /PAYSTACK_PLAN_FIRM_MONTHLY/,
    );
  });
});
