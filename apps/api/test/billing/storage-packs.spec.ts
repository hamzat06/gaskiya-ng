import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { BillingProcessor } from '../../src/billing/billing.processor.js';
import { BillingService } from '../../src/billing/billing.service.js';
import { FAKE_WEBHOOK_KEY, type FakePaymentsDriver } from '../../src/billing/fake.driver.js';
import { PaymentsService } from '../../src/billing/payments.service.js';
import { runAsFirm } from '../../src/common/context/request-context.js';
import { configureApp } from '../../src/configure-app.js';
import { MetricsService } from '../../src/metrics/metrics.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';
import { waitForEmail } from '../helpers/mail.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let fake: FakePaymentsDriver;
let jobs: BillingProcessor;
let billing: BillingService;
let email: EmailService;

const GB = 1024 ** 3;
const DAY = 86_400_000;
const pdf = {
  name: 'Statement of claim.pdf',
  data: readFileSync(resolve(import.meta.dirname, '../fixtures', 'claim.pdf')),
};

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication({ rawBody: true });
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  fake = app.get(PaymentsService).fake!;
  jobs = app.get(BillingProcessor);
  billing = app.get(BillingService);
  email = app.get(EmailService);
  await resetDatabase();
});

afterEach(() => {
  vi.restoreAllMocks();
  fake.declineNextCharge = false;
  fake.failNext = {};
});
afterAll(async () => {
  await app?.close();
});

type Firm = Awaited<ReturnType<typeof paying>>;

/** A firm paying monthly for `plan` with the saved card (Visa 4081) packs are charged to. */
async function paying(plan: 'CHAMBERS' | 'FIRM' = 'CHAMBERS') {
  const f = await h.newFirm();
  await unscoped.firm.update({
    where: { id: f.firm.id },
    data: { trialEndsAt: new Date(Date.now() - DAY) },
  });
  const chosen = await f.admin.post('/billing/choose', { plan, interval: 'MONTHLY' });
  expect(chosen.body.kind).toBe('CHECKOUT');
  await f.admin.post('/billing/test-checkout', {
    reference: chosen.body.reference,
    outcome: 'success',
  });
  expect(
    (await f.admin.post('/billing/verify', { reference: chosen.body.reference })).body.result,
  ).toBe('paid');
  const sub = (await unscoped.subscription.findUniqueOrThrow({ where: { firmId: f.firm.id } }))!;
  const kase = await addCase(f.admin);
  return { ...f, customer: sub.paystackCustomerCode!, caseId: kase.id };
}

async function addCase(c: Client) {
  const client = await c.post('/clients', { type: 'INDIVIDUAL', name: `Client ${uniq('c')}` });
  const res = await c.post('/cases', {
    title: `${uniq('Case')} v State`,
    caseType: 'CIVIL',
    clientId: client.body.id,
  });
  expect(res.status).toBe(201);
  return res.body as { id: string };
}

/** A stored row standing for `bytes` of files (no real file). */
const filler = (f: Firm, bytes: number) =>
  unscoped.document.create({
    data: {
      firmId: f.firm.id,
      caseId: f.caseId,
      docType: 'OTHER',
      storageKey: `${f.firm.id}/${f.caseId}/filler-${uniq('f')}`,
      fileName: 'filler.pdf',
      mimeType: 'application/pdf',
      sizeBytes: BigInt(bytes),
      uploadedByName: 'x',
    },
  });

const buy = (f: Firm, size = 'PACK_25GB', interval = 'MONTHLY') =>
  f.admin.post('/billing/packs', { size, interval });
const packRow = (id: string) => unscoped.storagePack.findUniqueOrThrow({ where: { id } });
const asFirm = <T>(f: Firm, fn: () => Promise<T>) => runAsFirm({ id: f.firm.id, slug: f.slug }, fn);
const upload = (f: Firm) =>
  f.admin.upload(`/cases/${f.caseId}/documents`, { docType: 'PROCESS' }, pdf);

/** A pack written straight to the database (for states a purchase takes weeks to reach). */
const seedPack = (
  f: Firm,
  data: Partial<Parameters<typeof unscoped.storagePack.create>[0]['data']>,
) =>
  unscoped.storagePack.create({
    data: {
      firmId: f.firm.id,
      size: 'PACK_25GB',
      interval: 'MONTHLY',
      status: 'ACTIVE',
      reference: `gsk_pk_seed_${uniq('p')}`,
      paidUntil: new Date(Date.now() + 20 * DAY),
      ...data,
    } as Parameters<typeof unscoped.storagePack.create>[0]['data'],
  });

function webhook(body: object) {
  const raw = JSON.stringify(body);
  return request(app.getHttpServer())
    .post('/billing/webhook')
    .set('content-type', 'application/json')
    .set('x-paystack-signature', createHmac('sha512', FAKE_WEBHOOK_KEY).update(raw).digest('hex'))
    .send(raw);
}

describe('Storage packs: buying', () => {
  it('a pack is charged now on the plan card, renews on its own subscription and raises the limit', async () => {
    const f = await paying('CHAMBERS'); // 10 GB
    await filler(f, 10 * GB);
    // Full: the upload is refused, and the message names packs.
    const blocked = await upload(f);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.message).toMatch(/add storage: a bigger plan or a storage pack/);

    const before = (await f.admin.get('/billing/packs')).body;
    expect(before).toMatchObject({ packs: [], planBytes: 10 * GB, packBytes: 0, cannotBuy: null });
    expect(before.card).toBe('Visa ending 4081');

    const charges = fake.charges.length;
    const res = await buy(f);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ size: 'PACK_25GB', status: 'ACTIVE', counts: true });
    // Charged ₦5,000 now; renews from the paid-until date, a month on.
    expect(fake.charges.slice(charges)).toEqual([
      { reference: expect.stringMatching(/^gsk_pk_/), amountKobo: 500_000 },
    ]);
    const row = await packRow(res.body.id);
    const paidUntil = row.paidUntil!.getTime();
    expect(paidUntil - Date.now()).toBeGreaterThan(27 * DAY);
    const renewal = fake.subscriptions.get(row.paystackSubscriptionCode!)!;
    expect(renewal).toMatchObject({
      planCode: 'PLN_fake_PACK_25GB_MONTHLY',
      customerCode: f.customer,
      disabled: false,
    });
    expect(renewal.nextPaymentDate.getTime()).toBe(paidUntil);

    const after = (await f.admin.get('/billing/packs')).body;
    expect(after).toMatchObject({ packBytes: 25 * GB, limitBytes: 35 * GB, usedBytes: 10 * GB });
    expect((await upload(f)).status).toBe(201);

    // In the payment history, by the Admin; the Admins are emailed.
    const history = (await f.admin.get('/billing/payments')).body.payments;
    expect(history[0]).toMatchObject({
      kind: 'PACK_NEW',
      packSize: 'PACK_25GB',
      plan: null,
      amountKobo: 500_000,
    });
    const mail = await waitForEmail(email, f.adminEmail, 'storage.pack-bought');
    expect(mail?.text).toMatch(/\+25 GB/);
    expect(mail?.text).toMatch(/₦5,000 a month/);
  });

  it('two uploads at once are checked against plan + pack together', async () => {
    const f = await paying('CHAMBERS');
    expect((await buy(f)).status).toBe(200);
    // 35 GB in all; one file's room left.
    await filler(f, 35 * GB - pdf.data.length - 10);
    const both = await Promise.all([upload(f), upload(f)]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 403]);
  });

  it('refused in words: on trial, on Enterprise; a declined card adds nothing', async () => {
    const trial = await h.newFirm();
    const t = await trial.admin.post('/billing/packs', { size: 'PACK_25GB', interval: 'MONTHLY' });
    expect(t.status).toBe(409);
    expect(t.body.error.code).toBe('PACK_UNAVAILABLE');
    expect(t.body.error.message).toMatch(/once you pay for a plan/);

    const f = await paying();
    fake.declineNextCharge = true;
    const charges = fake.charges.length;
    const declined = await buy(f);
    expect(declined.status).toBe(402);
    expect(declined.body.error.message).toMatch(/declined, so nothing was added/);
    expect(fake.charges.length).toBe(charges);
    expect((await f.admin.get('/billing/packs')).body).toMatchObject({ packBytes: 0 });

    await unscoped.firm.update({ where: { id: f.firm.id }, data: { plan: 'ENTERPRISE' } });
    const e = await buy(f);
    expect(e.status).toBe(409);
    expect(e.body.error.message).toBe('Enterprise has unlimited storage.');
  });

  it('only Admins buy or stop packs', async () => {
    const f = await paying();
    const { person } = await h.join(f.admin, f.slug, 'LAWYER');
    expect(
      (await person.post('/billing/packs', { size: 'PACK_25GB', interval: 'MONTHLY' })).status,
    ).toBe(403);
    expect((await person.get('/billing/packs')).status).toBe(403);
  });

  it('when Paystack won’t start the renewal, the pack is still paid for: it counts and won’t renew', async () => {
    const f = await paying();
    fake.failNext.create = true;
    const res = await buy(f, 'PACK_100GB', 'ANNUAL');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'NON_RENEWING', counts: true, priceKobo: 15_000_000 });
    expect((await packRow(res.body.id)).paystackSubscriptionCode).toBeNull();
  });

  it('packs add up to 1 TB per firm, then point to Enterprise', async () => {
    const f = await paying();
    for (let i = 0; i < 9; i++) await seedPack(f, { size: 'PACK_100GB' });
    await seedPack(f, { size: 'PACK_25GB' });
    await seedPack(f, { size: 'PACK_25GB', status: 'NON_RENEWING' }); // still held: 950 GB
    await seedPack(f, { size: 'PACK_100GB', status: 'ENDED' }); // gone: not counted
    const big = await buy(f, 'PACK_100GB');
    expect(big.status).toBe(409);
    expect(big.body.error.code).toBe('PACK_LIMIT');
    expect(big.body.error.message).toMatch(/up to 1 TB per firm.*Enterprise/);
    expect((await f.admin.get('/billing/packs')).body.packBytesLeft).toBe(50 * GB);
    expect((await buy(f, 'PACK_25GB')).status).toBe(200);
    expect((await buy(f, 'PACK_25GB')).status).toBe(200);
    expect((await buy(f, 'PACK_25GB')).status).toBe(409);
  });

  it('firm isolation: another firm can’t see or stop a pack', async () => {
    const a = await paying();
    const b = await paying();
    const pack = (await buy(a)).body;
    expect((await b.admin.get('/billing/packs')).body.packs).toEqual([]);
    expect((await b.admin.post(`/billing/packs/${pack.id}/cancel`)).status).toBe(404);
    expect((await packRow(pack.id)).status).toBe('ACTIVE');
  });
});

describe('Storage packs: stopping, and the "would be over the limit" check (c)', () => {
  it('stop renewing is refused while the firm would be over its limit; allowed once it fits, then ends on its date', async () => {
    const f = await paying('CHAMBERS'); // 10 GB
    const pack = (await buy(f)).body;
    const doc = await filler(f, 20 * GB);
    const refused = await f.admin.post(`/billing/packs/${pack.id}/cancel`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('STORAGE_LIMIT');
    expect(refused.body.error.message).toMatch(/20 GB/);
    expect((await packRow(pack.id)).status).toBe('ACTIVE');

    await unscoped.document.delete({ where: { id: doc.id } });
    const ok = await f.admin.post(`/billing/packs/${pack.id}/cancel`);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'NON_RENEWING', counts: true });
    const row = await packRow(pack.id);
    expect(row.paystackSubscriptionCode).toBeNull();
    expect(fake.liveFor(f.customer).some((x) => x.planCode.includes('PACK'))).toBe(false);

    // The day after its paid-until date the daily job ends it, and the Admins are told.
    await jobs.daily(new Date(row.paidUntil!.getTime() + DAY));
    expect((await packRow(pack.id)).status).toBe('ENDED');
    expect((await f.admin.get('/billing/packs')).body).toMatchObject({
      packBytes: 0,
      limitBytes: 10 * GB,
    });
    expect(await waitForEmail(email, f.adminEmail, 'storage.pack-ended')).toBeTruthy();
  });

  it('a smaller plan counts the packs still paid for when it starts, not ones that end before', async () => {
    const f = await paying('FIRM'); // 25 GB
    const pack = (await buy(f)).body; // +25 GB, paid past the plan's period end
    await filler(f, 20 * GB);
    // Chambers (10 GB) + the pack (25 GB) = 35 GB ≥ 20 GB: allowed.
    const q = (await f.admin.get('/billing/quote?plan=CHAMBERS&interval=MONTHLY')).body;
    expect(q).toMatchObject({ kind: 'SCHEDULED', storageToFreeBytes: 0 });
    expect(q.storage).toMatchObject({ limitBytes: 35 * GB, packBytes: 25 * GB });

    // The same pack stopped and ending before the plan changes: 10 GB < 20 GB, blocked.
    const sub = await unscoped.subscription.findUniqueOrThrow({ where: { firmId: f.firm.id } });
    await unscoped.storagePack.update({
      where: { id: pack.id },
      data: { status: 'NON_RENEWING', paidUntil: new Date(sub.currentPeriodEnd!.getTime() - DAY) },
    });
    const q2 = (await f.admin.get('/billing/quote?plan=CHAMBERS&interval=MONTHLY')).body;
    expect(q2.storageToFreeBytes).toBe(10 * GB);
    const chose = await f.admin.post('/billing/choose', { plan: 'CHAMBERS', interval: 'MONTHLY' });
    expect(chose.status).toBe(409);
    expect(chose.body.error.code).toBe('STORAGE_LIMIT');
  });

  it('stopping a pack checks against a smaller plan already scheduled', async () => {
    const f = await paying('FIRM'); // 25 GB
    const pack = (await buy(f)).body;
    await filler(f, 20 * GB);
    // Without the downgrade: 25 GB plan alone fits 20 GB, so stopping is fine…
    const sub = await unscoped.subscription.findUniqueOrThrow({ where: { firmId: f.firm.id } });
    expect(sub.currentPeriodEnd! < (await packRow(pack.id)).paidUntil!).toBe(true);
    expect(
      (await f.admin.post('/billing/choose', { plan: 'CHAMBERS', interval: 'MONTHLY' })).body.kind,
    ).toBe('SCHEDULED');
    // …but Chambers starts before the pack's date: 10 GB < 20 GB.
    const refused = await f.admin.post(`/billing/packs/${pack.id}/cancel`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('STORAGE_LIMIT');
  });
});

describe('Storage packs: plan changes (a) and (b)', () => {
  it('(a) a firm moving to Enterprise: its packs stop renewing and end on their date', async () => {
    const f = await paying();
    const pack = (await buy(f)).body;
    const code = (await packRow(pack.id)).paystackSubscriptionCode!;
    await unscoped.firm.update({ where: { id: f.firm.id }, data: { plan: 'ENTERPRISE' } });
    await jobs.daily();
    const row = await packRow(pack.id);
    expect(row).toMatchObject({ status: 'NON_RENEWING', paystackSubscriptionCode: null });
    expect(fake.subscriptions.get(code)!.disabled).toBe(true);
    // Unlimited anyway.
    expect((await f.admin.get('/billing/packs')).body).toMatchObject({
      limitBytes: null,
      cannotBuy: 'Enterprise has unlimited storage.',
    });
  });

  it('(b) a pack paid past the plan’s end still counts until its date, but the firm is read-only', async () => {
    const f = await paying('CHAMBERS');
    const pack = (await buy(f)).body;
    await filler(f, 15 * GB);
    // The plan ended (as the daily job leaves an unpaid firm).
    await unscoped.firm.update({
      where: { id: f.firm.id },
      data: { subscriptionStatus: 'EXPIRED' },
    });
    await jobs.daily();
    const row = await packRow(pack.id);
    // Stops renewing (an expired firm pays for nothing) but is paid until its date.
    expect(row.status).toBe('NON_RENEWING');
    const list = (await f.admin.get('/billing/packs')).body;
    expect(list.packs[0]).toMatchObject({ id: pack.id, counts: true });
    expect(list.packBytes).toBe(25 * GB);
    expect(list.cannotBuy).toBe('Choose a plan in Billing first.');
    // Read-only, whatever the room.
    const up = await upload(f);
    expect(up.status).toBe(402);
    expect(up.body.error.code).toBe('SUBSCRIPTION_EXPIRED');
    // After its date it ends.
    await jobs.daily(new Date(row.paidUntil!.getTime() + DAY));
    expect((await packRow(pack.id)).status).toBe('ENDED');
  });
});

describe('Storage packs: Paystack events', () => {
  it('a renewal charge moves the paid-until date and is recorded once', async () => {
    const f = await paying();
    const pack = (await buy(f)).body;
    const row = await packRow(pack.id);
    const next = new Date(row.paidUntil!.getTime() + 30 * DAY);
    fake.subscriptions.get(row.paystackSubscriptionCode!)!.nextPaymentDate = next;
    const event = {
      event: 'charge.success',
      data: {
        reference: `renew_${uniq('r')}`,
        amount: 500_000,
        plan: { plan_code: 'PLN_fake_PACK_25GB_MONTHLY' },
        customer: { customer_code: f.customer },
      },
    };
    expect((await webhook(event)).status).toBe(200);
    expect((await packRow(pack.id)).paidUntil).toEqual(next);
    // The daily check finds the same renewal: not counted twice.
    await jobs.daily(new Date(row.paidUntil!.getTime() + 2 * 3600_000));
    const renewals = await unscoped.subscriptionPayment.findMany({
      where: { firmId: f.firm.id, kind: 'PACK_RENEWAL' },
    });
    expect(renewals).toHaveLength(1);
    // The plan is untouched.
    expect(
      (await unscoped.firm.findUniqueOrThrow({ where: { id: f.firm.id } })).subscriptionStatus,
    ).toBe('ACTIVE');
  });

  it('a failed pack renewal puts the pack in grace, never the firm', async () => {
    const f = await paying();
    const pack = (await buy(f)).body;
    const code = (await packRow(pack.id)).paystackSubscriptionCode!;
    expect(
      (
        await webhook({
          event: 'invoice.payment_failed',
          data: { subscription: { subscription_code: code } },
        })
      ).status,
    ).toBe(200);
    const row = await packRow(pack.id);
    expect(row.status).toBe('PAST_DUE');
    expect(row.graceUntil!.getTime() - Date.now()).toBeGreaterThan(6 * DAY);
    expect(
      (await unscoped.firm.findUniqueOrThrow({ where: { id: f.firm.id } })).subscriptionStatus,
    ).toBe('ACTIVE');
    expect(await waitForEmail(email, f.adminEmail, 'storage.pack-payment-failed')).toBeTruthy();
    // Still counts in grace; ends after it.
    expect((await f.admin.get('/billing/packs')).body.packBytes).toBe(25 * GB);
    await jobs.daily(new Date(row.graceUntil!.getTime() + 1000));
    expect((await packRow(pack.id)).status).toBe('ENDED');
    expect(fake.subscriptions.get(code)!.disabled).toBe(true);
  });

  it('Paystack disabling a pack’s subscription stops renewals only', async () => {
    const f = await paying();
    const pack = (await buy(f)).body;
    const code = (await packRow(pack.id)).paystackSubscriptionCode!;
    expect(
      (await webhook({ event: 'subscription.disable', data: { subscription_code: code } })).status,
    ).toBe(200);
    expect(await packRow(pack.id)).toMatchObject({
      status: 'NON_RENEWING',
      paystackSubscriptionCode: null,
    });
    const sub = await unscoped.subscription.findUniqueOrThrow({ where: { firmId: f.firm.id } });
    expect(sub.paystackSubscriptionCode).not.toBeNull();
  });
});

describe('Storage packs: renewal guard and half-done purchases', () => {
  const guard = (f: Firm) => asFirm(f, () => billing.guardRenewals());

  /** A pack renewal on Paystack that no pack has on record (created, then never saved). */
  const lostRenewal = async (f: Firm, planCode: string) => {
    const sub = await unscoped.subscription.findUniqueOrThrow({ where: { firmId: f.firm.id } });
    return fake.createSubscription({
      customerCode: f.customer,
      planCode,
      authorizationCode: sub.authorizationCode!,
      startDate: new Date(Date.now() + 10 * DAY),
    });
  };
  const unclearSince = async (f: Firm) =>
    (await unscoped.subscription.findUniqueOrThrow({ where: { firmId: f.firm.id } }))
      .unclearOwnerSince;

  it('an unrecorded pack subscription is stopped when no pack is waiting for its renewal', async () => {
    const f = await paying();
    // A paid pack with no renewal saved is not a candidate: only PENDING ones are.
    const active = await seedPack(f, {});
    const extra = await lostRenewal(f, 'PLN_fake_PACK_25GB_MONTHLY');
    expect(await guard(f)).toMatchObject({ result: 'one renewal', packsStopped: 1 });
    expect(fake.subscriptions.get(extra.code)!.disabled).toBe(true);
    expect((await packRow(active.id)).paystackSubscriptionCode).toBeNull();
    expect(await unclearSince(f)).toBeNull();
  });

  it('linked only to the one PENDING pack of the same size and interval; the purchase then finishes on it', async () => {
    const f = await paying();
    const sub = await unscoped.subscription.findUniqueOrThrow({ where: { firmId: f.firm.id } });
    // A purchase charged, its renewal created at Paystack, then a crash before saving it.
    const old = new Date(Date.now() - 2 * 3600_000);
    const pending = await seedPack(f, { status: 'PENDING', paidUntil: null, createdAt: old });
    await fake.chargeCard({
      email: sub.billingEmail!,
      authorizationCode: sub.authorizationCode!,
      amountKobo: 500_000,
      reference: pending.reference,
      metadata: {},
    });
    const lost = await lostRenewal(f, 'PLN_fake_PACK_25GB_MONTHLY');
    expect(await guard(f)).toMatchObject({ result: 'one renewal', packsAdopted: 1 });
    expect(fake.subscriptions.get(lost.code)!.disabled).toBe(false);
    expect(await packRow(pending.id)).toMatchObject({
      status: 'PENDING',
      paystackSubscriptionCode: lost.code,
    });
    // The daily check finishes the purchase on that renewal: no second one is made.
    await jobs.daily();
    expect(await packRow(pending.id)).toMatchObject({
      status: 'ACTIVE',
      paystackSubscriptionCode: lost.code,
    });
    expect(fake.liveFor(f.customer).filter((x) => x.planCode.includes('PACK'))).toHaveLength(1);
  });

  it('two PENDING packs that could match: alerted in the console, nothing linked or stopped', async () => {
    const f = await paying();
    const a = await seedPack(f, { status: 'PENDING', paidUntil: null });
    const b = await seedPack(f, { status: 'PENDING', paidUntil: null });
    const lost = await lostRenewal(f, 'PLN_fake_PACK_25GB_MONTHLY');
    expect(await guard(f)).toMatchObject({ result: 'one renewal', unclear: 1 });
    expect(fake.subscriptions.get(lost.code)!.disabled).toBe(false);
    expect((await packRow(a.id)).paystackSubscriptionCode).toBeNull();
    expect((await packRow(b.id)).paystackSubscriptionCode).toBeNull();
    expect(await unclearSince(f)).not.toBeNull();
  });

  it('a PENDING pack of another size or interval: alerted, not linked', async () => {
    const f = await paying();
    const size = await seedPack(f, { status: 'PENDING', paidUntil: null, size: 'PACK_100GB' });
    const period = await seedPack(f, { status: 'PENDING', paidUntil: null, interval: 'ANNUAL' });
    const lost = await lostRenewal(f, 'PLN_fake_PACK_25GB_MONTHLY');
    expect(await guard(f)).toMatchObject({ unclear: 1 });
    expect(fake.subscriptions.get(lost.code)!.disabled).toBe(false);
    expect((await packRow(size.id)).paystackSubscriptionCode).toBeNull();
    expect((await packRow(period.id)).paystackSubscriptionCode).toBeNull();
    expect(await unclearSince(f)).not.toBeNull();
  });

  it('two renewals for one PENDING pack: alerted, neither linked', async () => {
    const f = await paying();
    const p = await seedPack(f, { status: 'PENDING', paidUntil: null });
    const x = await lostRenewal(f, 'PLN_fake_PACK_25GB_MONTHLY');
    const y = await lostRenewal(f, 'PLN_fake_PACK_25GB_MONTHLY');
    expect(await guard(f)).toMatchObject({ unclear: 2 });
    expect((await packRow(p.id)).paystackSubscriptionCode).toBeNull();
    expect(fake.subscriptions.get(x.code)!.disabled).toBe(false);
    expect(fake.subscriptions.get(y.code)!.disabled).toBe(false);
  });

  it('on a customer paying for two firms, an unrecorded pack subscription is alerted, not stopped', async () => {
    const a = await paying();
    const b = await paying();
    await unscoped.subscription.update({
      where: { firmId: b.firm.id },
      data: { paystackCustomerCode: a.customer },
    });
    const sub = await unscoped.subscription.findUniqueOrThrow({ where: { firmId: a.firm.id } });
    const x = await fake.createSubscription({
      customerCode: a.customer,
      planCode: 'PLN_fake_PACK_25GB_ANNUAL',
      authorizationCode: sub.authorizationCode!,
      startDate: new Date(Date.now() + 10 * DAY),
    });
    expect(await guard(a)).toMatchObject({ unclear: 1 });
    expect(fake.subscriptions.get(x.code)!.disabled).toBe(false);
    expect(
      (await unscoped.subscription.findUniqueOrThrow({ where: { firmId: a.firm.id } }))
        .unclearOwnerSince,
    ).not.toBeNull();
  });

  it('a purchase left half done is finished if it was charged, else dropped', async () => {
    const f = await paying();
    const sub = await unscoped.subscription.findUniqueOrThrow({ where: { firmId: f.firm.id } });
    const old = new Date(Date.now() - 2 * 3600_000);
    const charged = await seedPack(f, { status: 'PENDING', paidUntil: null, createdAt: old });
    await fake.chargeCard({
      email: sub.billingEmail!,
      authorizationCode: sub.authorizationCode!,
      amountKobo: 500_000,
      reference: charged.reference,
      metadata: {},
    });
    const never = await seedPack(f, { status: 'PENDING', paidUntil: null, createdAt: old });
    const fresh = await seedPack(f, { status: 'PENDING', paidUntil: null });
    await jobs.daily();
    const done = await packRow(charged.id);
    expect(done.status).toBe('ACTIVE');
    expect(done.paystackSubscriptionCode).not.toBeNull();
    // Paid at the purchase, so a month from then, not from the day it was finished.
    const month = new Date(old);
    month.setUTCMonth(month.getUTCMonth() + 1);
    expect(done.paidUntil!.getTime()).toBeCloseTo(month.getTime(), -4);
    expect((await packRow(never.id)).status).toBe('ENDED');
    expect((await packRow(fresh.id)).status).toBe('PENDING'); // may still be paying
    expect(
      await unscoped.subscriptionPayment.count({ where: { firmId: f.firm.id, kind: 'PACK_NEW' } }),
    ).toBe(1);
  });

  it('a purchase Paystack can’t confirm waits; after 2 days it is dropped and a linked renewal stopped', async () => {
    const f = await paying();
    const lost = await lostRenewal(f, 'PLN_fake_PACK_25GB_MONTHLY');
    const p = await seedPack(f, {
      status: 'PENDING',
      paidUntil: null,
      createdAt: new Date(Date.now() - 3600_000),
      paystackSubscriptionCode: lost.code,
      paystackEmailToken: lost.emailToken,
    });
    vi.spyOn(fake, 'verify').mockRejectedValue(new Error('Transaction reference not found'));
    await jobs.daily();
    expect((await packRow(p.id)).status).toBe('PENDING');
    expect(fake.subscriptions.get(lost.code)!.disabled).toBe(false);
    await jobs.daily(new Date(Date.now() + 2 * DAY));
    expect((await packRow(p.id)).status).toBe('ENDED');
    expect(fake.subscriptions.get(lost.code)!.disabled).toBe(true);
  });
});

describe('Storage packs: platform numbers', () => {
  it('renewing packs are in MRR and shown apart', async () => {
    const metrics = app.get(MetricsService);
    const before = await metrics.current();
    const f = await paying();
    const planMrr = (await metrics.current()).mrrKobo - before.mrrKobo;
    expect((await buy(f)).status).toBe(200);
    const after = await metrics.current();
    expect(after.packMrrKobo - before.packMrrKobo).toBe(500_000);
    expect(after.mrrKobo - before.mrrKobo).toBe(planMrr + 500_000);
  });
});
