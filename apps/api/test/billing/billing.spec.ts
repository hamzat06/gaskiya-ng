import { createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { BillingProcessor } from '../../src/billing/billing.processor.js';
import { FAKE_WEBHOOK_KEY, type FakePaymentsDriver } from '../../src/billing/fake.driver.js';
import { PaymentsService } from '../../src/billing/payments.service.js';
import { configureApp } from '../../src/configure-app.js';
import { EmailService } from '../../src/notifications/email.service.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let fake: FakePaymentsDriver;
let jobs: BillingProcessor;
let email: EmailService;

const DAY = 24 * 3600 * 1000;
const settle = () => new Promise((r) => setTimeout(r, 80));

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication({ rawBody: true });
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  fake = app.get(PaymentsService).fake!;
  jobs = app.get(BillingProcessor);
  email = app.get(EmailService);
  await resetDatabase();
});

afterAll(async () => {
  await app?.close();
});

/** Chooses a plan that needs checkout, pays on the fake checkout, and comes back. */
async function pay(
  admin: Client,
  plan: 'SOLO' | 'FIRM' | 'PRO',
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

function webhook(body: object, key = FAKE_WEBHOOK_KEY) {
  const raw = JSON.stringify(body);
  const sig = createHmac('sha512', key).update(raw).digest('hex');
  return request(app.getHttpServer())
    .post('/billing/webhook')
    .set('content-type', 'application/json')
    .set('x-paystack-signature', sig)
    .send(raw);
}

const firmRow = (id: string) =>
  unscoped.firm.findUniqueOrThrow({ where: { id }, include: { subscription: true } });
const addClient = (c: Client) =>
  c.post('/clients', { type: 'INDIVIDUAL', name: `Client ${Date.now()}` });

describe('Trial', () => {
  it('lasts 14 days, shows its end date, and the Admin can pick a plan at any time', async () => {
    const { admin, firm } = await h.newFirm();
    const days = (firm.trialEndsAt.getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThanOrEqual(14);
    const current = await admin.get('/firms/current');
    expect(current.body).toMatchObject({
      subscriptionStatus: 'TRIAL',
      plan: null,
      currentPeriodEnd: null,
    });
    const quote = await admin.get('/billing/quote?plan=FIRM&interval=MONTHLY');
    expect(quote.body).toMatchObject({ kind: 'CHECKOUT', dueNowKobo: 45_000_00 });
  });

  it('ends unpaid → EXPIRED and read-only, checked on the request itself; Admins are emailed', async () => {
    const { admin, firm, adminEmail } = await h.newFirm();
    const lawyer = await h.join(admin, firm.slug, 'LAWYER');
    expect((await addClient(admin)).status).toBe(201);
    await unscoped.firm.update({
      where: { id: firm.id },
      data: { trialEndsAt: new Date(Date.now() - 1000) },
    });

    // Reading still works; writing doesn't.
    expect((await admin.get('/clients')).status).toBe(200);
    const blocked = await addClient(admin);
    expect(blocked.status).toBe(402);
    expect(blocked.body.error.code).toBe('SUBSCRIPTION_EXPIRED');
    expect(blocked.body.error.message).toMatch(/Settings → Billing/);
    const lawyerBlocked = await addClient(lawyer.person);
    expect(lawyerBlocked.body.error.message).toMatch(/Ask an Admin/);
    expect((await firmRow(firm.id)).subscriptionStatus).toBe('EXPIRED');
    expect((await admin.get('/firms/current')).body.subscriptionStatus).toBe('EXPIRED');

    // Billing still works, so they can pay.
    expect((await admin.get('/billing')).status).toBe(200);
    await settle();
    expect(email.outbox.some((m) => m.to === adminEmail && m.template === 'billing.ended')).toBe(
      true,
    );
    expect(email.outbox.some((m) => m.to === lawyer.email && m.template === 'billing.ended')).toBe(
      false,
    );
  });

  it('read-only: editing a client is refused, whatever the web app shows, and nothing is saved', async () => {
    const { admin, firm } = await h.newFirm();
    const lawyer = await h.join(admin, firm.slug, 'LAWYER');
    const made = await admin.post('/clients', { type: 'INDIVIDUAL', name: 'Musa Bello' });
    expect(made.status).toBe(201);
    await unscoped.firm.update({
      where: { id: firm.id },
      data: { trialEndsAt: new Date(Date.now() - 1000) },
    });

    // The edit the case page's "Edit the client" link leads to, and the consent a client link needs.
    const edit = { type: 'INDIVIDUAL', name: 'Musa Bello SAN', agreedToUpdates: true };
    for (const person of [admin, lawyer.person]) {
      const refused = await person.put(`/clients/${made.body.id}`, edit);
      expect(refused.status).toBe(402);
      expect(refused.body.error.code).toBe('SUBSCRIPTION_EXPIRED');
    }
    const after = await admin.get(`/clients/${made.body.id}`);
    expect(after.status).toBe(200);
    expect(after.body).toMatchObject({ name: 'Musa Bello', updates: { agreed: false } });
  });

  it('trial welcome tips go to Admins on day 1, 3 and 7, once each, only while on the trial', async () => {
    const { admin, firm, adminEmail } = await h.newFirm();
    const lawyer = await h.join(admin, firm.slug, 'LAWYER');
    const tips = (to: string) =>
      email.outbox
        .filter((m) => m.to === to && m.template.startsWith('onboarding.welcome-'))
        .map((m) => m.template);
    const ageDays = async (d: number) => {
      await unscoped.firm.update({
        where: { id: firm.id },
        data: { createdAt: new Date(Date.now() - d * DAY) },
      });
      await jobs.daily();
      await new Promise((r) => setTimeout(r, 60));
    };

    await ageDays(0);
    expect(tips(adminEmail)).toEqual([]);
    await ageDays(1);
    await ageDays(1); // a rerun sends nothing more
    expect(tips(adminEmail)).toEqual(['onboarding.welcome-1']);
    await ageDays(2);
    expect(tips(adminEmail)).toHaveLength(1);
    await ageDays(4); // the day-3 run was missed: catches up the next day
    expect(tips(adminEmail)).toEqual(['onboarding.welcome-1', 'onboarding.welcome-3']);
    const invite = email.outbox.find(
      (m) => m.to === adminEmail && m.template === 'onboarding.welcome-3',
    )!;
    expect(invite.text).toContain('/settings/members'); // a team firm is told to invite people
    await ageDays(7);
    const last = email.outbox.find(
      (m) => m.to === adminEmail && m.template === 'onboarding.welcome-7',
    )!;
    expect(last.text).toContain('two-step login');
    expect(last.text).toMatch(/Your free trial has \d+ days? left/);
    expect(tips(lawyer.email)).toEqual([]); // Admins only

    // A firm that has paid gets no more tips.
    const paid = await h.newFirm();
    await pay(paid.admin, 'SOLO', 'MONTHLY');
    await unscoped.firm.update({
      where: { id: paid.firm.id },
      data: { createdAt: new Date(Date.now() - 1 * DAY) },
    });
    await jobs.daily();
    await new Promise((r) => setTimeout(r, 60));
    expect(tips(paid.adminEmail)).toEqual([]);
  });

  it('the daily job expires trials too, and leaves running ones alone', async () => {
    const ended = await h.newFirm();
    const running = await h.newFirm();
    await unscoped.firm.update({
      where: { id: ended.firm.id },
      data: { trialEndsAt: new Date(Date.now() - DAY) },
    });
    await jobs.daily();
    await jobs.daily(); // idempotent
    expect((await firmRow(ended.firm.id)).subscriptionStatus).toBe('EXPIRED');
    expect((await firmRow(running.firm.id)).subscriptionStatus).toBe('TRIAL');
  });
});

describe('Checkout', () => {
  it('paying during the trial activates the plan and keeps the trial days left', async () => {
    const { admin, firm } = await h.newFirm();
    const { url, reference } = await pay(admin, 'FIRM', 'MONTHLY');
    expect(url).toMatch(/\/settings\/billing\/test-checkout\?reference=gsk_co_/);
    const row = await firmRow(firm.id);
    expect(row.subscriptionStatus).toBe('ACTIVE');
    expect(row.plan).toBe('FIRM');
    const end = row.subscription!.currentPeriodEnd!;
    // A month after the trial's end, not a month from today.
    const expected = new Date(firm.trialEndsAt);
    expected.setUTCMonth(expected.getUTCMonth() + 1);
    expect(Math.abs(end.getTime() - expected.getTime())).toBeLessThan(3 * DAY);
    expect(end.getTime() - Date.now()).toBeGreaterThan(40 * DAY);
    expect(row.subscription!.paystackSubscriptionCode).toMatch(/^SUB_fake_/);
    // Paystack's first renewal charge is on the period end.
    expect(
      fake.subscriptions.get(row.subscription!.paystackSubscriptionCode!)!.nextPaymentDate,
    ).toEqual(end);

    const summary = (await admin.get('/billing')).body;
    expect(summary).toMatchObject({
      status: 'ACTIVE',
      plan: 'FIRM',
      interval: 'MONTHLY',
      card: { brand: 'Visa', last4: '4081', expires: '12/30' },
      testMode: true,
    });
    expect(JSON.stringify(summary)).not.toMatch(/AUTH_fake/); // the card token never leaves the API

    // The webhook for the same charge, and a second return, change nothing.
    expect((await webhook({ event: 'charge.success', data: { reference } })).status).toBe(200);
    expect((await admin.post('/billing/verify', { reference })).body.result).toBe('paid');
    expect((await firmRow(firm.id)).subscription!.currentPeriodEnd).toEqual(end);
    const audit = await unscoped.auditLog.count({
      where: { firmId: firm.id, action: 'billing.plan_paid' },
    });
    expect(audit).toBe(1);
  });

  it('a declined checkout changes nothing until another card pays', async () => {
    const { admin, firm } = await h.newFirm();
    const chosen = await admin.post('/billing/choose', { plan: 'FIRM', interval: 'ANNUAL' });
    await admin.post('/billing/test-checkout', {
      reference: chosen.body.reference,
      outcome: 'failed',
    });
    expect(
      (await admin.post('/billing/verify', { reference: chosen.body.reference })).body.result,
    ).toBe('failed');
    expect((await firmRow(firm.id)).subscriptionStatus).toBe('TRIAL');

    // Trying another card on the same checkout still works.
    await admin.post('/billing/test-checkout', {
      reference: chosen.body.reference,
      outcome: 'success',
    });
    expect(
      (await admin.post('/billing/verify', { reference: chosen.body.reference })).body.result,
    ).toBe('paid');
    expect((await firmRow(firm.id)).subscriptionStatus).toBe('ACTIVE');
  });

  it('a checkout not yet paid is "pending" and changes nothing', async () => {
    const { admin, firm } = await h.newFirm();
    const chosen = await admin.post('/billing/choose', { plan: 'FIRM', interval: 'MONTHLY' });
    expect(
      (await admin.post('/billing/verify', { reference: chosen.body.reference })).body.result,
    ).toBe('pending');
    expect((await firmRow(firm.id)).plan).toBeNull();
  });

  it('an expired firm pays and is writable again at once; the period starts today', async () => {
    const { admin, firm } = await h.newFirm();
    await unscoped.firm.update({
      where: { id: firm.id },
      data: { trialEndsAt: new Date(Date.now() - DAY) },
    });
    expect((await addClient(admin)).status).toBe(402);
    await pay(admin, 'SOLO', 'ANNUAL', { memberships: [], invites: [] });
    expect((await addClient(admin)).status).toBe(201);
    const end = (await firmRow(firm.id)).subscription!.currentPeriodEnd!;
    expect((end.getTime() - Date.now()) / DAY).toBeGreaterThan(364);
    expect((end.getTime() - Date.now()) / DAY).toBeLessThan(367);
  });

  it('only Admins manage billing; one firm cannot finish another firm’s checkout', async () => {
    const a = await h.newFirm();
    const lawyer = await h.join(a.admin, a.firm.slug, 'LAWYER');
    expect((await lawyer.person.get('/billing')).status).toBe(403);
    expect(
      (await lawyer.person.post('/billing/choose', { plan: 'PRO', interval: 'MONTHLY' })).status,
    ).toBe(403);

    const chosen = await a.admin.post('/billing/choose', { plan: 'FIRM', interval: 'MONTHLY' });
    const b = await h.newFirm();
    await b.admin.post('/billing/test-checkout', {
      reference: chosen.body.reference,
      outcome: 'success',
    });
    expect(
      (await b.admin.post('/billing/verify', { reference: chosen.body.reference })).status,
    ).toBe(404);
    expect((await firmRow(b.firm.id)).plan).toBeNull();
  });
});

describe('Seats when choosing a smaller plan', () => {
  it('the Admin picks who to deactivate before paying; they are deactivated once paid', async () => {
    const { admin, firm, adminMembershipId } = await h.newFirm();
    const bola = await h.join(admin, firm.slug, 'LAWYER', 'Bola Lawyer');
    const chi = await h.join(admin, firm.slug, 'STAFF', 'Chi Staff');
    const invite = await admin.post('/invites', { email: 'pending@example.ng', role: 'LAWYER' });

    const quote = (await admin.get('/billing/quote?plan=SOLO&interval=MONTHLY')).body;
    expect(quote).toMatchObject({ seats: { used: 4, limit: 1 }, seatsToFree: 3 });

    const short = await admin.post('/billing/choose', {
      plan: 'SOLO',
      interval: 'MONTHLY',
      free: { memberships: [bola.membershipId], invites: [] },
    });
    expect(short.status).toBe(409);
    expect(short.body.error.code).toBe('SEATS_TO_FREE');
    expect(short.body.error.message).toMatch(/Pick 2 more/);

    const self = await admin.post('/billing/choose', {
      plan: 'SOLO',
      interval: 'MONTHLY',
      free: { memberships: [adminMembershipId, bola.membershipId, chi.membershipId], invites: [] },
    });
    expect(self.status).toBe(400);

    // Nobody is deactivated until the payment goes through.
    const free = { memberships: [bola.membershipId, chi.membershipId], invites: [invite.body.id] };
    const chosen = await admin.post('/billing/choose', { plan: 'SOLO', interval: 'MONTHLY', free });
    expect(chosen.body.kind).toBe('CHECKOUT');
    expect(
      (await unscoped.membership.findUniqueOrThrow({ where: { id: bola.membershipId } })).status,
    ).toBe('ACTIVE');

    await admin.post('/billing/test-checkout', {
      reference: chosen.body.reference,
      outcome: 'success',
    });
    await admin.post('/billing/verify', { reference: chosen.body.reference });
    const people = await unscoped.membership.findMany({
      where: { firmId: firm.id },
      select: { id: true, status: true },
    });
    expect(Object.fromEntries(people.map((p) => [p.id, p.status]))).toEqual({
      [adminMembershipId]: 'ACTIVE',
      [bola.membershipId]: 'DEACTIVATED',
      [chi.membershipId]: 'DEACTIVATED',
    });
    expect(
      (await unscoped.invite.findUniqueOrThrow({ where: { id: invite.body.id } })).cancelledAt,
    ).not.toBeNull();
    expect((await bola.person.get('/clients')).status).toBe(403);
    expect((await admin.get('/billing')).body.seats).toEqual({ used: 1, limit: 1 });
  });
});

describe('Plan changes', () => {
  it('an upgrade takes effect at once and charges the saved card the difference for the rest of the period', async () => {
    const { admin, firm } = await h.newFirm();
    await unscoped.firm.update({
      where: { id: firm.id },
      data: { trialEndsAt: new Date(Date.now() - DAY) },
    });
    await pay(admin, 'FIRM', 'MONTHLY');
    const before = (await firmRow(firm.id)).subscription!;

    const quote = (await admin.get('/billing/quote?plan=PRO&interval=MONTHLY')).body;
    expect(quote.kind).toBe('UPGRADE');
    // Almost the whole month left: close to ₦120,000 − ₦45,000.
    expect(quote.dueNowKobo).toBeGreaterThan(70_000_00);
    expect(quote.dueNowKobo).toBeLessThanOrEqual(75_000_00);

    const charges = fake.charges.length;
    const up = await admin.post('/billing/choose', { plan: 'PRO', interval: 'MONTHLY' });
    expect(up.body).toEqual({ kind: 'UPGRADED' });
    expect(fake.charges.length).toBe(charges + 1);
    expect(fake.charges.at(-1)!.amountKobo).toBe(quote.dueNowKobo);

    const after = await firmRow(firm.id);
    expect(after.plan).toBe('PRO');
    expect(after.subscription!.currentPeriodEnd).toEqual(before.currentPeriodEnd);
    // Renewals moved to a new Pro subscription; the old one is stopped.
    expect(fake.subscriptions.get(before.paystackSubscriptionCode!)!.disabled).toBe(true);
    const next = fake.subscriptions.get(after.subscription!.paystackSubscriptionCode!)!;
    expect(next.planCode).toBe('PLN_fake_PRO_MONTHLY');
    expect(next.disabled).toBe(false);
  });

  it('Settings → Billing lists every payment once: the plan, an upgrade, a renewal', async () => {
    const { admin, firm, slug } = await h.newFirm();
    await unscoped.firm.update({
      where: { id: firm.id },
      data: { trialEndsAt: new Date(Date.now() - DAY) },
    });
    expect((await admin.get('/billing/payments')).body.payments).toEqual([]);
    const { reference } = await pay(admin, 'FIRM', 'MONTHLY');
    // The webhook for the same charge adds nothing.
    await webhook({ event: 'charge.success', data: { reference } });
    expect(
      (await admin.post('/billing/choose', { plan: 'PRO', interval: 'MONTHLY' })).body,
    ).toEqual({
      kind: 'UPGRADED',
    });
    const upgradeKobo = fake.charges.at(-1)!.amountKobo;

    const sub = (await firmRow(firm.id)).subscription!;
    const next = new Date(sub.currentPeriodEnd!.getTime() + 30 * DAY);
    fake.subscriptions.get(sub.paystackSubscriptionCode!)!.nextPaymentDate = next;
    const renewal = {
      event: 'charge.success',
      data: {
        reference: 'T987654321',
        amount: 120_000_00,
        plan: { plan_code: 'PLN_fake_PRO_MONTHLY' },
        customer: { customer_code: sub.paystackCustomerCode },
      },
    };
    expect((await webhook(renewal)).status).toBe(200);
    // A second delivery of the renewal (different bytes) and the daily check add nothing more.
    await webhook({ ...renewal, data: { ...renewal.data, id: 2 } });

    const list = (await admin.get('/billing/payments')).body.payments;
    expect(list.map((p: { kind: string }) => p.kind)).toEqual(['RENEWAL', 'UPGRADE', 'NEW_PLAN']);
    expect(list[2]).toMatchObject({
      plan: 'FIRM',
      interval: 'MONTHLY',
      reference,
      card: 'Visa ending 4081',
      paidByName: 'Ada Admin',
    });
    expect(list[1]).toMatchObject({ plan: 'PRO', amountKobo: upgradeKobo });
    expect(list[0]).toMatchObject({ plan: 'PRO', amountKobo: 120_000_00, reference: 'T987654321' });
    expect(JSON.stringify(list)).not.toMatch(/AUTH_fake/);

    // Admins only, and only their own firm's.
    const lawyer = await h.join(admin, slug, 'LAWYER');
    expect((await lawyer.person.get('/billing/payments')).status).toBe(403);
    const other = await h.newFirm();
    expect((await other.admin.get('/billing/payments')).body.payments).toEqual([]);
  });

  it('a declined upgrade changes nothing', async () => {
    const { admin, firm } = await h.newFirm();
    await unscoped.firm.update({
      where: { id: firm.id },
      data: { trialEndsAt: new Date(Date.now() - DAY) },
    });
    await pay(admin, 'SOLO', 'MONTHLY');
    const code = (await firmRow(firm.id)).subscription!.paystackSubscriptionCode;
    fake.declineNextCharge = true;
    const up = await admin.post('/billing/choose', { plan: 'FIRM', interval: 'MONTHLY' });
    expect(up.status).toBe(402);
    expect(up.body.error.code).toBe('PAYMENT_FAILED');
    expect(up.body.error.message).toMatch(/Visa ending 4081 was declined/);
    const row = await firmRow(firm.id);
    expect(row.plan).toBe('SOLO');
    expect(row.subscription!.paystackSubscriptionCode).toBe(code);
  });

  it('a downgrade waits for the next billing date; it can be undone; then it applies with its seat picks', async () => {
    const { admin, firm } = await h.newFirm();
    const bola = await h.join(admin, firm.slug, 'LAWYER', 'Bola Lawyer');
    await unscoped.firm.update({
      where: { id: firm.id },
      data: { trialEndsAt: new Date(Date.now() - DAY) },
    });
    await pay(admin, 'PRO', 'MONTHLY');
    const end = (await firmRow(firm.id)).subscription!.currentPeriodEnd!;

    const down = await admin.post('/billing/choose', {
      plan: 'SOLO',
      interval: 'ANNUAL',
      free: { memberships: [bola.membershipId], invites: [] },
    });
    expect(down.body).toEqual({ kind: 'SCHEDULED', startsOn: end.toISOString() });
    let row = await firmRow(firm.id);
    expect(row.plan).toBe('PRO'); // still Pro until the period ends
    expect((await admin.get('/billing')).body.pending).toEqual({
      plan: 'SOLO',
      interval: 'ANNUAL',
      startsOn: end.toISOString(),
      freeing: ['Bola Lawyer'],
      byName: 'Ada Admin',
    });
    expect(fake.subscriptions.get(row.subscription!.paystackSubscriptionCode!)!.planCode).toBe(
      'PLN_fake_SOLO_ANNUAL',
    );

    // Changed their mind.
    expect((await admin.post('/billing/keep-current')).status).toBe(204);
    row = await firmRow(firm.id);
    expect(row.subscription!.pendingPlan).toBeNull();
    expect(fake.subscriptions.get(row.subscription!.paystackSubscriptionCode!)!.planCode).toBe(
      'PLN_fake_PRO_MONTHLY',
    );

    // Downgrade again, then the date comes.
    await admin.post('/billing/choose', {
      plan: 'SOLO',
      interval: 'ANNUAL',
      free: { memberships: [bola.membershipId], invites: [] },
    });
    const code = (await firmRow(firm.id)).subscription!.paystackSubscriptionCode!;
    const renewed = new Date(Date.now() + 365 * DAY);
    await unscoped.subscription.update({
      where: { firmId: firm.id },
      data: { currentPeriodEnd: new Date(Date.now() - 1000) },
    });
    fake.subscriptions.get(code)!.nextPaymentDate = renewed;
    await jobs.daily();
    row = await firmRow(firm.id);
    expect(row.plan).toBe('SOLO');
    expect(row.subscription!.interval).toBe('ANNUAL');
    expect(row.subscriptionStatus).toBe('ACTIVE');
    expect(row.subscription!.currentPeriodEnd).toEqual(renewed);
    const gone = await unscoped.membership.findUniqueOrThrow({ where: { id: bola.membershipId } });
    expect(gone.status).toBe('DEACTIVATED');
    // Recorded as deactivated by the Admin who scheduled it, not by Bola.
    const adminUser = await unscoped.user.findFirstOrThrow({
      where: { fullName: 'Ada Admin', memberships: { some: { firmId: firm.id } } },
    });
    expect(gone.deactivatedById).toBe(adminUser.id);
    expect((await firmRow(firm.id)).subscription!.pendingById).toBeNull();
  });

  it('someone added between choosing a smaller plan and paying: newest invites are cancelled, Admins told', async () => {
    const { admin, adminEmail } = await h.newFirm();
    // Solo has 1 seat; the Admin alone fits when choosing.
    const chosen = await admin.post('/billing/choose', {
      plan: 'SOLO',
      interval: 'MONTHLY',
      free: { memberships: [], invites: [] },
    });
    expect(chosen.body.kind).toBe('CHECKOUT');
    // Meanwhile (still on the trial's seats) an invite goes out.
    const late = `late-${Date.now()}@example.ng`;
    expect((await admin.post('/invites', { email: late, role: 'LAWYER' })).status).toBe(201);
    await admin.post('/billing/test-checkout', {
      reference: chosen.body.reference,
      outcome: 'success',
    });
    expect(
      (await admin.post('/billing/verify', { reference: chosen.body.reference })).body.result,
    ).toBe('paid');

    expect((await admin.get('/invites')).body.invites).toEqual([]);
    expect((await admin.get('/members')).body.seats).toEqual({ used: 1, limit: 1 });
    await new Promise((r) => setTimeout(r, 80));
    const told = email.outbox.find(
      (m) => m.to === adminEmail && m.template === 'billing.seats-over',
    );
    expect(told?.text).toContain(late);
    expect(told?.text).not.toContain('still');
  });

  it('cancelling keeps access to the end of the paid period, can be resumed, then expires', async () => {
    const { admin, firm } = await h.newFirm();
    await unscoped.firm.update({
      where: { id: firm.id },
      data: { trialEndsAt: new Date(Date.now() - DAY) },
    });
    await pay(admin, 'FIRM', 'MONTHLY');
    const code = (await firmRow(firm.id)).subscription!.paystackSubscriptionCode!;

    expect((await admin.post('/billing/cancel')).status).toBe(204);
    expect(fake.subscriptions.get(code)!.disabled).toBe(true);
    expect((await firmRow(firm.id)).subscriptionStatus).toBe('CANCELLED');
    expect((await addClient(admin)).status).toBe(201); // still full access

    expect((await admin.post('/billing/resume')).status).toBe(204);
    const resumed = await firmRow(firm.id);
    expect(resumed.subscriptionStatus).toBe('ACTIVE');
    expect(fake.subscriptions.get(resumed.subscription!.paystackSubscriptionCode!)!.disabled).toBe(
      false,
    );

    await admin.post('/billing/cancel');
    await unscoped.subscription.update({
      where: { firmId: firm.id },
      data: { currentPeriodEnd: new Date(Date.now() - 1000) },
    });
    expect((await addClient(admin)).status).toBe(402);
    expect((await firmRow(firm.id)).subscriptionStatus).toBe('EXPIRED');
  });
});

describe('Webhooks', () => {
  it('refuse a missing or wrong signature', async () => {
    const body = { event: 'charge.success', data: { reference: 'gsk_co_x' } };
    expect((await webhook(body, 'wrong-key')).status).toBe(401);
    const unsigned = await request(app.getHttpServer())
      .post('/billing/webhook')
      .set('content-type', 'application/json')
      .send(JSON.stringify(body));
    expect(unsigned.status).toBe(401);
  });

  it('a failed renewal gives 7 days of grace and emails Admins, then read-only; a repeat delivery counts once', async () => {
    const { admin, firm, adminEmail } = await h.newFirm();
    await unscoped.firm.update({
      where: { id: firm.id },
      data: { trialEndsAt: new Date(Date.now() - DAY) },
    });
    await pay(admin, 'FIRM', 'MONTHLY');
    const code = (await firmRow(firm.id)).subscription!.paystackSubscriptionCode!;

    const failed = {
      event: 'invoice.payment_failed',
      data: { subscription: { subscription_code: code } },
    };
    expect((await webhook(failed)).status).toBe(200);
    expect((await webhook(failed)).status).toBe(200);
    const row = await firmRow(firm.id);
    expect(row.subscriptionStatus).toBe('GRACE');
    const days = (row.subscription!.graceUntil!.getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);
    await settle();
    expect(
      email.outbox.filter((m) => m.to === adminEmail && m.template === 'billing.payment-failed'),
    ).toHaveLength(1);
    expect((await admin.get('/firms/current')).body).toMatchObject({ subscriptionStatus: 'GRACE' });
    expect((await addClient(admin)).status).toBe(201); // grace: still working

    // Paying now from grace starts a fresh period.
    expect((await admin.get('/billing/quote?plan=FIRM&interval=MONTHLY')).body.kind).toBe(
      'CHECKOUT',
    );

    await unscoped.subscription.update({
      where: { firmId: firm.id },
      data: { graceUntil: new Date(Date.now() - 1000) },
    });
    expect((await addClient(admin)).status).toBe(402);
  });

  it('a renewal charge moves the period on; a disabled subscription becomes cancelled', async () => {
    const { admin, firm } = await h.newFirm();
    await unscoped.firm.update({
      where: { id: firm.id },
      data: { trialEndsAt: new Date(Date.now() - DAY) },
    });
    await pay(admin, 'PRO', 'ANNUAL');
    const sub = (await firmRow(firm.id)).subscription!;
    const next = new Date(sub.currentPeriodEnd!.getTime() + 365 * DAY);
    fake.subscriptions.get(sub.paystackSubscriptionCode!)!.nextPaymentDate = next;

    const renewal = {
      event: 'charge.success',
      data: {
        reference: 'T123456789',
        plan: { plan_code: 'PLN_fake_PRO_ANNUAL' },
        customer: { customer_code: sub.paystackCustomerCode },
      },
    };
    expect((await webhook(renewal)).status).toBe(200);
    expect((await firmRow(firm.id)).subscription!.currentPeriodEnd).toEqual(next);

    const disabled = {
      event: 'subscription.disable',
      data: { subscription_code: sub.paystackSubscriptionCode },
    };
    expect((await webhook(disabled)).status).toBe(200);
    expect((await firmRow(firm.id)).subscriptionStatus).toBe('CANCELLED');
  });

  it('events for nobody are accepted and ignored', async () => {
    const r = await webhook({
      event: 'invoice.payment_failed',
      data: { subscription: { subscription_code: 'SUB_nobody' } },
    });
    expect(r.status).toBe(200);
    expect((await webhook({ event: 'transfer.success', data: {} })).status).toBe(200);
  });
});

describe('Plan limits in the API', () => {
  it('Solo: no team invites and no assigning colleagues, whatever the web app shows', async () => {
    const { admin, firm, adminMembershipId } = await h.newFirm();
    const bola = await h.join(admin, firm.slug, 'LAWYER');
    await pay(admin, 'SOLO', 'MONTHLY', { memberships: [bola.membershipId], invites: [] });
    const invite = await admin.post('/invites', { email: 'new@example.ng', role: 'LAWYER' });
    expect(invite.status).toBe(403);
    expect(invite.body.error.code).toBe('PLAN_REQUIRED');

    const client = await addClient(admin);
    const body = { title: 'Solo v. Self', caseType: 'CIVIL', clientId: client.body.id };
    const others = await admin.post('/cases', {
      ...body,
      assigneeIds: [adminMembershipId, bola.membershipId],
    });
    expect(others.status).toBe(403);
    expect(others.body.error.code).toBe('PLAN_REQUIRED');
    const mine = await admin.post('/cases', { ...body, assigneeIds: [adminMembershipId] });
    expect(mine.status, JSON.stringify(mine.body)).toBe(201);
  });

  it('the trial has everything', async () => {
    const { admin } = await h.newFirm();
    expect((await admin.post('/invites', { email: 'x@example.ng', role: 'LAWYER' })).status).toBe(
      201,
    );
  });
});
