import { createHmac } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { CONTACTS } from '@gaskiya/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// The operator console's module only exists with OPS_ENABLED (src/app.module.ts): this file reads
// its alerts, so it switches it on itself, before AppModule is imported.
vi.hoisted(() => {
  process.env.OPS_ENABLED = 'true';
  process.env.OPS_JWT_SECRET = 'ops-jwt-secret-for-tests-0123456789abcdef';
  process.env.OPS_PROXY_SECRET = 'ops-proxy-secret-for-tests-0123456789abcd';
});
import { AppModule } from '../../src/app.module.js';
import { BillingProcessor } from '../../src/billing/billing.processor.js';
import { BillingService, RenewalBusyError } from '../../src/billing/billing.service.js';
import { FAKE_WEBHOOK_KEY, type FakePaymentsDriver } from '../../src/billing/fake.driver.js';
import { markFounding } from '../../src/billing/founding.js';
import { PaymentsService } from '../../src/billing/payments.service.js';
import { runAsFirm } from '../../src/common/context/request-context.js';
import { configureApp } from '../../src/configure-app.js';
import {
  BILLING_SCHEDULES,
  GUARD_BACKOFF,
  GUARD_JOB_OPTIONS,
  guardBackoffMs,
  GuardRunFailedError,
} from '../../src/billing/guard-schedule.js';
import { QUEUES } from '../../src/jobs/queues.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { OpsReadService } from '../../src/ops/ops-read.service.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers } from '../helpers/firms.js';
import { waitForEmail } from '../helpers/mail.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let fake: FakePaymentsDriver;
let jobs: BillingProcessor;
let billing: BillingService;
let payments: PaymentsService;
let queue: Queue;

const DAY = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication({ rawBody: true });
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  payments = app.get(PaymentsService);
  fake = payments.fake!;
  jobs = app.get(BillingProcessor);
  billing = app.get(BillingService);
  queue = app.get<Queue>(getQueueToken(QUEUES.billing));
  await resetDatabase();
});

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await app?.close();
});

async function pay(admin: Client, plan: 'CHAMBERS' | 'FIRM') {
  const chosen = await admin.post('/billing/choose', { plan, interval: 'MONTHLY' });
  expect(chosen.body.kind).toBe('CHECKOUT');
  await admin.post('/billing/test-checkout', {
    reference: chosen.body.reference,
    outcome: 'success',
  });
  expect(
    (await admin.post('/billing/verify', { reference: chosen.body.reference })).body.result,
  ).toBe('paid');
  await idle();
}

/**
 * Waits until the worker has nothing waiting or running. A payment can queue a reprice job for
 * the firm; left running, it holds the firm's renewal lock while the test calls the guard.
 */
async function idle() {
  for (let i = 0; i < 100; i++) {
    const c = await queue.getJobCounts('waiting', 'active', 'prioritized');
    if (!c.waiting && !c.active && !c.prioritized) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('the billing queue never went idle');
}

function webhook(body: object) {
  const raw = JSON.stringify(body);
  return request(app.getHttpServer())
    .post('/billing/webhook')
    .set('content-type', 'application/json')
    .set('x-paystack-signature', createHmac('sha512', FAKE_WEBHOOK_KEY).update(raw).digest('hex'))
    .send(raw);
}

const firmRow = (id: string) =>
  unscoped.firm.findUniqueOrThrow({ where: { id }, include: { subscription: true } });

/** A paying Firm-plan firm. */
async function paying() {
  const f = await h.newFirm();
  await unscoped.firm.update({
    where: { id: f.firm.id },
    data: { trialEndsAt: new Date(Date.now() - DAY) },
  });
  await pay(f.admin, 'FIRM');
  const sub = (await firmRow(f.firm.id)).subscription!;
  return { ...f, customer: sub.paystackCustomerCode!, oldCode: sub.paystackSubscriptionCode! };
}

/**
 * A switch stuck halfway: the founding switch created its new subscription, then disabling the
 * old one failed and the retries ran out. Both would charge on the same date.
 */
async function stuck() {
  const f = await paying();
  await markFounding(unscoped, f.slug);
  fake.failNext.disable = true;
  await expect(jobs.reprice(f.firm.id)).rejects.toThrow(/unavailable/);
  const newCode = (await firmRow(f.firm.id)).subscription!.renewalSwitchCode!;
  expect(
    fake
      .liveFor(f.customer)
      .map((x) => x.code)
      .sort(),
  ).toEqual([f.oldCode, newCode].sort());
  const payDate = fake.subscriptions.get(f.oldCode)!.nextPaymentDate;
  return { ...f, newCode, payDate };
}

/** Moves both renewals' dates to `ms` from now, as if the payment date had come close. */
function dueIn(f: { oldCode: string; newCode: string }, ms: number) {
  const at = new Date(Date.now() + ms);
  fake.subscriptions.get(f.oldCode)!.nextPaymentDate = at;
  fake.subscriptions.get(f.newCode)!.nextPaymentDate = at;
}

const guard = (f: { firm: { id: string }; slug: string }, now = new Date()) =>
  runAsFirm({ id: f.firm.id, slug: f.slug }, () => billing.guardRenewals(now));

describe('Renewal guard: never two Paystack subscriptions on one payment date', () => {
  it('a stuck switch is resolved by the daily job before the payment date', async () => {
    const f = await stuck();
    const alerted = vi.spyOn(billing, 'doubleStopped');
    const inspector = vi.spyOn(payments, 'record');
    const charges = fake.charges.length;

    // 47 hours before the payment date, the daily job runs.
    await jobs.daily(new Date(f.payDate.getTime() - 47 * HOUR));

    // One renewal left: the new founding one, on the original date. The old one is stopped.
    expect(fake.liveFor(f.customer)).toEqual([
      expect.objectContaining({
        code: f.newCode,
        planCode: 'PLN_fake_FIRM_MONTHLY_FOUNDING',
        nextPaymentDate: f.payDate,
      }),
    ]);
    expect(fake.subscriptions.get(f.oldCode)!.disabled).toBe(true);
    expect(fake.charges.length).toBe(charges);
    // Our record follows: the keeper is the firm's renewal, the switch is cleared.
    const row = await firmRow(f.firm.id);
    expect(row.subscription).toMatchObject({
      paystackSubscriptionCode: f.newCode,
      paystackPlanCode: 'PLN_fake_FIRM_MONTHLY_FOUNDING',
      renewalSwitchCode: null,
    });
    // Access untouched.
    expect(row.subscriptionStatus).toBe('ACTIVE');
    expect((await f.admin.post('/clients', { type: 'INDIVIDUAL', name: 'Ada' })).status).toBe(201);
    // You are told: Sentry + inspector (doubleStopped), and an audit entry.
    expect(alerted).toHaveBeenCalledWith(
      f.firm.id,
      [expect.objectContaining({ code: f.oldCode })],
      f.payDate,
    );
    expect(inspector).toHaveBeenCalledWith(
      'renewal guard: double subscription stopped',
      'RESOLVED',
      expect.objectContaining({ firmId: f.firm.id, stopped: [f.oldCode] }),
      f.firm.id,
    );
    expect(
      await unscoped.auditLog.count({
        where: { firmId: f.firm.id, action: 'billing.double_renewal_stopped' },
      }),
    ).toBe(1);

    // Running it again changes nothing.
    expect(await guard(f, new Date(f.payDate.getTime() - 46 * HOUR))).toEqual({
      result: 'one renewal',
    });
  });

  it('more than 48 hours out: warns and queues the switch, stops nothing yet', async () => {
    const f = await stuck();
    const queued = vi.spyOn(queue, 'add');
    const inspector = vi.spyOn(payments, 'record');
    const g = await guard(f, new Date(f.payDate.getTime() - 72 * HOUR));
    expect(g).toMatchObject({ result: 'warned', live: 2 });
    expect(fake.liveFor(f.customer)).toHaveLength(2);
    expect(queued).toHaveBeenCalledWith(
      'billing-reprice',
      { firmId: f.firm.id },
      expect.anything(),
    );
    expect(inspector).toHaveBeenCalledWith(
      'renewal guard: double subscription',
      'WARNING',
      expect.objectContaining({ firmId: f.firm.id, live: 2 }),
      f.firm.id,
    );
  });

  it('the billing-reprice retry resolves a double close to its date first', async () => {
    const f = await stuck();
    dueIn(f, 24 * HOUR);
    expect(await jobs.reprice(f.firm.id)).toEqual({ result: 'resolved', stopped: 1 });
    expect(fake.liveFor(f.customer)).toEqual([expect.objectContaining({ code: f.newCode })]);
    // Then the normal switch sees nothing left to do.
    expect(await jobs.reprice(f.firm.id)).toEqual({ result: 'up to date' });
  });

  it('finds a subscription we never recorded, and backfills the numeric customer id', async () => {
    const f = await paying();
    const sub = (await firmRow(f.firm.id)).subscription!;
    // Created on Paystack, then our write failed: we have no record of it.
    const orphan = await fake.createSubscription({
      customerCode: f.customer,
      planCode: 'PLN_fake_FIRM_MONTHLY',
      authorizationCode: sub.authorizationCode!,
      startDate: sub.currentPeriodEnd!,
    });
    // A record from before we kept the numeric id.
    await unscoped.subscription.update({
      where: { id: sub.id },
      data: { paystackCustomerId: null },
    });
    const g = await guard(f, new Date(sub.currentPeriodEnd!.getTime() - 12 * HOUR));
    expect(g).toEqual({ result: 'resolved', stopped: 1 });
    expect(fake.liveFor(f.customer)).toEqual([expect.objectContaining({ code: orphan.code })]);
    const after = (await firmRow(f.firm.id)).subscription!;
    expect(after.paystackSubscriptionCode).toBe(orphan.code);
    expect(after.paystackCustomerId).not.toBeNull();
  });

  it('a keeper with status "attention" counts as live and is never disabled', async () => {
    const f = await stuck();
    fake.subscriptions.get(f.newCode)!.status = 'attention';
    dueIn(f, 10 * HOUR);
    expect(await guard(f)).toEqual({ result: 'resolved', stopped: 1 });
    expect(fake.subscriptions.get(f.newCode)!.disabled).toBe(false);
    expect(fake.subscriptions.get(f.oldCode)!.disabled).toBe(true);
  });

  it('"non-renewing", "complete" and "cancelled" do not count as live', async () => {
    const f = await stuck();
    dueIn(f, 10 * HOUR);
    for (const status of ['non-renewing', 'complete', 'cancelled']) {
      fake.subscriptions.get(f.oldCode)!.status = status;
      expect(await guard(f)).toEqual({ result: 'one renewal' });
    }
    expect(fake.subscriptions.get(f.oldCode)!.disabled).toBe(false); // nothing was stopped
  });

  it('the disable webhook for the stopped old subscription leaves the firm active', async () => {
    const f = await stuck();
    dueIn(f, 10 * HOUR);
    await guard(f);
    const r = await webhook({
      event: 'subscription.disable',
      data: { subscription_code: f.oldCode },
    });
    expect(r.status).toBe(200);
    const row = await firmRow(f.firm.id);
    expect(row.subscriptionStatus).toBe('ACTIVE');
    expect(row.subscription!.paystackSubscriptionCode).toBe(f.newCode);
  });

  it('two renewal moves at once for one firm create one new subscription, not two', async () => {
    const f = await paying();
    await markFounding(unscoped, f.slug);
    const created = fake.subscriptions.size;
    const as = { id: f.firm.id, slug: f.slug };
    const runs = await Promise.allSettled([
      runAsFirm(as, () => billing.syncRenewal()),
      runAsFirm(as, () => billing.syncRenewal()),
    ]);
    expect(runs.filter((r) => r.status === 'fulfilled').map((r) => r.value)).toEqual(['moved']);
    const busy = runs.find((r) => r.status === 'rejected');
    expect(busy?.reason).toBeInstanceOf(RenewalBusyError);
    expect(fake.subscriptions.size).toBe(created + 1);
    expect(fake.liveFor(f.customer)).toHaveLength(1);
    // The lease is released: the next move runs.
    expect(await runAsFirm(as, () => billing.syncRenewal())).toBe('up to date');
  });
});

describe('Renewal guard runs: retries, a second run at 12:15, an alert when a run fails', () => {
  /** Waits for a queued job to reach one of `states`. */
  async function until(id: string, states: string[]) {
    for (let i = 0; i < 100; i++) {
      // State first, then the job: read the other way round, a job fetched just before it
      // failed comes back "delayed" with the attempt count from before (a flaky 0).
      const state = await queue.getJobState(id);
      if (states.includes(state)) return (await queue.getJob(id))!;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`job ${id} never reached ${states.join('/')}`);
  }

  it('retries after 1, 5, 15, 30 and 60 minutes; scheduled at 00:15 and 12:15 Lagos', async () => {
    expect([1, 2, 3, 4, 5].map((n) => guardBackoffMs(n) / 60_000)).toEqual([1, 5, 15, 30, 60]);
    expect(GUARD_JOB_OPTIONS).toEqual({ attempts: 6, backoff: { type: GUARD_BACKOFF } });
    expect(BILLING_SCHEDULES).toEqual([
      { name: 'billing-daily', pattern: '15 0 * * *' },
      { name: 'billing-guard', pattern: '15 12 * * *' },
    ]);

    // The worker uses the schedule: a guard run that fails waits 1 minute for its first retry.
    await paying();
    fake.failListing = true;
    try {
      const job = await queue.add(
        'billing-guard',
        {},
        { ...GUARD_JOB_OPTIONS, jobId: `g-${Date.now()}` },
      );
      const before = Date.now();
      const delayed = await until(job.id!, ['delayed']);
      expect(delayed.attemptsMade).toBe(1);
      expect(delayed.failedReason).toMatch(/^Renewal guard: \d+ firm\(s\) failed; retrying$/);
      const runsAt = delayed.timestamp + delayed.delay;
      expect(runsAt - before).toBeGreaterThan(55_000);
      expect(runsAt - before).toBeLessThan(65_000);
      await delayed.remove();
    } finally {
      fake.failListing = false;
    }
  });

  it('billing-guard (12:15) is the same guard: it resolves a double close to its date', async () => {
    const f = await stuck();
    dueIn(f, 20 * HOUR);
    expect(await jobs.process({ name: 'billing-guard', data: {} } as never)).toEqual({
      result: 'guarded',
    });
    expect(fake.liveFor(f.customer)).toEqual([expect.objectContaining({ code: f.newCode })]);
    // Idempotent: running it again changes nothing.
    expect(await jobs.guardRun()).toEqual({ result: 'guarded' });
    expect(fake.liveFor(f.customer)).toHaveLength(1);
  });

  it('a run that fails after its retries alerts Sentry and is Urgent in Needs attention until a guard run finishes', async () => {
    const ops = app.get(OpsReadService, { strict: false });
    const alert = vi.spyOn(jobs, 'guardDidntRun');
    await paying();
    fake.failListing = true;
    let id: string;
    try {
      // The last try (attempts: 1 here, 6 when scheduled).
      const job = await queue.add(
        'billing-guard',
        {},
        { attempts: 1, backoff: { type: GUARD_BACKOFF }, jobId: `g-last-${Date.now()}` },
      );
      id = job.id!;
      await until(id, ['failed']);
    } finally {
      fake.failListing = false;
    }
    for (let i = 0; i < 50 && !alert.mock.calls.length; i++)
      await new Promise((r) => setTimeout(r, 100));
    expect(alert).toHaveBeenCalledWith(expect.objectContaining({ id, name: 'billing-guard' }));
    // …and emails admin@ (decided 30 Dec 2026), with no firm in it.
    const mail = await waitForEmail(app.get(EmailService), CONTACTS.admin, 'ops.alert');
    expect(mail?.subject).toBe("[Gaskiya alert] Renewal guard didn't run");

    const items = await ops.attention();
    const down = items.find((i) => i.kind === 'GUARD_DOWN');
    expect(down).toMatchObject({ level: 'URGENT', href: '/operations' });
    expect(down!.title).toMatch(/^Renewal guard didn't run: /);
    expect(items.indexOf(down!)).toBeLessThan(
      items.findIndex((i) => i.level === 'CHECK') === -1
        ? Infinity
        : items.findIndex((i) => i.level === 'CHECK'),
    );

    // Any other failure of a job doesn't count as the guard not running.
    expect(new GuardRunFailedError(2).message).toBe('Renewal guard: 2 firm(s) failed; retrying');

    // A guard run that finishes clears it.
    const ok = await queue.add('billing-guard', {}, { attempts: 1, jobId: `g-ok-${Date.now()}` });
    await until(ok.id!, ['completed']);
    expect((await ops.attention()).some((i) => i.kind === 'GUARD_DOWN')).toBe(false);
  });
});

describe('Renewal guard: one billing email paying for more than one firm', () => {
  /** Firm B now pays through firm A's Paystack customer (the same billing email). */
  async function share<B extends { firm: { id: string }; customer: string; oldCode: string }>(
    a: { customer: string },
    b: B,
  ): Promise<B> {
    const aSub = await unscoped.subscription.findFirstOrThrow({
      where: { paystackCustomerCode: a.customer },
      select: { paystackCustomerId: true },
    });
    await unscoped.subscription.update({
      where: { firmId: b.firm.id },
      data: { paystackCustomerCode: a.customer, paystackCustomerId: aSub.paystackCustomerId },
    });
    fake.subscriptions.get(b.oldCode)!.customerCode = a.customer;
    return { ...b, customer: a.customer };
  }
  const dueSoon = (code: string, ms = 12 * HOUR) =>
    (fake.subscriptions.get(code)!.nextPaymentDate = new Date(Date.now() + ms));

  it('two firms on one billing email: each keeps its renewal, nothing is cancelled', async () => {
    const a = await paying();
    const b = await share(a, await paying());
    dueSoon(a.oldCode);
    dueSoon(b.oldCode);
    expect(fake.liveFor(a.customer)).toHaveLength(2);
    const stopped = vi.spyOn(billing, 'doubleStopped');
    expect(await guard(a)).toEqual({ result: 'one renewal' });
    expect(await guard(b)).toEqual({ result: 'one renewal' });
    // The scheduled runs too.
    await jobs.daily(new Date());
    expect(stopped).not.toHaveBeenCalled();
    expect(fake.subscriptions.get(a.oldCode)!.disabled).toBe(false);
    expect(fake.subscriptions.get(b.oldCode)!.disabled).toBe(false);
  });

  it('a real double on one of them is still stopped; the other firm’s renewal is left alone', async () => {
    const a = await stuck();
    const b = await share(a, await paying());
    dueIn(a, 10 * HOUR);
    dueSoon(b.oldCode, 10 * HOUR);
    expect(await guard(a)).toEqual({ result: 'resolved', stopped: 1 });
    expect(fake.subscriptions.get(a.oldCode)!.disabled).toBe(true);
    expect(fake.subscriptions.get(a.newCode)!.disabled).toBe(false);
    expect(fake.subscriptions.get(b.oldCode)!.disabled).toBe(false);
    expect(await guard(b)).toEqual({ result: 'one renewal' });
  });

  it('an unrecorded plan subscription on a shared email: Urgent alert and Sentry, never stopped', async () => {
    const ops = app.get(OpsReadService, { strict: false });
    const a = await paying();
    const b = await share(a, await paying());
    const sub = (await firmRow(a.firm.id)).subscription!;
    // Created on Paystack, then the write failed: whose is it? A's or B's, nobody can tell.
    const stray = await fake.createSubscription({
      customerCode: a.customer,
      planCode: 'PLN_fake_FIRM_MONTHLY',
      authorizationCode: sub.authorizationCode!,
      startDate: new Date(Date.now() + 6 * HOUR),
    });
    dueSoon(a.oldCode, 6 * HOUR);
    const found = vi.spyOn(billing, 'unclearOwnerFound');
    const stopped = vi.spyOn(billing, 'doubleStopped');

    expect(await guard(a)).toEqual({ result: 'one renewal', unclear: 1 });
    expect(await guard(b)).toEqual({ result: 'one renewal', unclear: 1 });
    expect(stopped).not.toHaveBeenCalled();
    expect(fake.subscriptions.get(stray.code)!.disabled).toBe(false);
    expect(found).toHaveBeenCalledTimes(2); // once per firm
    expect(found).toHaveBeenCalledWith(a.firm.id, [expect.objectContaining({ code: stray.code })]);

    // Raised once: the next runs don't alert again.
    await guard(a);
    await jobs.daily(new Date());
    expect(found).toHaveBeenCalledTimes(2);
    expect(fake.subscriptions.get(stray.code)!.disabled).toBe(false);

    const items = await ops.attention();
    const urgent = items.filter((i) => i.kind === 'UNCLEAR_OWNER');
    expect(urgent.map((i) => i.firm?.id).sort()).toEqual([a.firm.id, b.firm.id].sort());
    expect(urgent[0]).toMatchObject({ level: 'URGENT' });
    expect(urgent.find((i) => i.firm?.id === a.firm.id)!.title).toMatch(
      /^Unclear subscription owner · /,
    );
    expect(
      await unscoped.auditLog.count({
        where: { firmId: a.firm.id, action: 'billing.unclear_subscription_owner' },
      }),
    ).toBe(1);

    // The operator stops it in Paystack: the next guard run clears the alert.
    await fake.disableSubscription({ code: stray.code });
    expect(await guard(a)).toEqual({ result: 'one renewal' });
    await guard(b);
    expect((await ops.attention()).some((i) => i.kind === 'UNCLEAR_OWNER')).toBe(false);
    expect((await firmRow(a.firm.id)).subscription!.unclearOwnerSince).toBeNull();
    expect(
      await unscoped.auditLog.count({
        where: { firmId: a.firm.id, action: 'billing.unclear_subscription_owner_cleared' },
      }),
    ).toBe(1);
  });

  it('only plan subscriptions count: a storage pack on the customer is never a plan double', async () => {
    const a = await paying();
    const sub = (await firmRow(a.firm.id)).subscription!;
    const pack = await fake.createSubscription({
      customerCode: a.customer,
      planCode: 'PLN_fake_PACK_25GB_MONTHLY',
      authorizationCode: sub.authorizationCode!,
      startDate: new Date(Date.now() + 6 * HOUR),
    });
    // The firm's pack, on record as a purchase leaves it (the pack rule is in storage-packs.spec).
    await unscoped.storagePack.create({
      data: {
        firmId: a.firm.id,
        size: 'PACK_25GB',
        interval: 'MONTHLY',
        status: 'ACTIVE',
        reference: `gsk_pk_guard_${a.firm.id}`,
        paidUntil: new Date(Date.now() + 6 * HOUR),
        paystackSubscriptionCode: pack.code,
        paystackEmailToken: pack.emailToken,
        paystackPlanCode: 'PLN_fake_PACK_25GB_MONTHLY',
      },
    });
    dueSoon(a.oldCode, 6 * HOUR);
    expect(await guard(a)).toEqual({ result: 'one renewal' });
    expect(fake.subscriptions.get(pack.code)!.disabled).toBe(false);
    expect(fake.subscriptions.get(a.oldCode)!.disabled).toBe(false);
  });
});
