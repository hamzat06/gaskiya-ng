import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { CONTACTS } from '@gaskiya/shared';
import type { Job } from 'bullmq';
import { runAsFirm } from '../common/context/request-context.js';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { EmailService } from '../notifications/email.service.js';
import { operatorAlertTemplate } from '../notifications/email.templates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BillingService, RenewalBusyError } from './billing.service.js';
import { FAKE_CUSTOMER_PREFIX } from './fake.driver.js';
import {
  GUARD_BACKOFF,
  GUARD_JOBS,
  guardBackoffMs,
  guardDueAt,
  GuardRunFailedError,
} from './guard-schedule.js';
import { firmsWithPacks, StoragePacksService } from './storage-packs.service.js';
import { WelcomeEmailsService } from './welcome-emails.service.js';

/** Between firms in the renewal guard sweep (none in tests, which call the job directly). */
const GUARD_PAUSE_MS = env().NODE_ENV === 'test' ? 0 : 250;

/**
 * Daily (SPEC "A daily job expires trials"): every firm that isn't already EXPIRED gets its status
 * brought up to date, asking Paystack about renewals we haven't heard of. Then the trial welcome
 * tips (day 1, 3 and 7). Idempotent.
 */
@Processor(QUEUES.billing, {
  settings: {
    // The guard runs retry after 1, 5, 15, 30 and 60 minutes; other jobs keep the default backoff.
    backoffStrategy: (attemptsMade: number, type?: string) =>
      type === GUARD_BACKOFF ? guardBackoffMs(attemptsMade) : 0,
  },
})
export class BillingProcessor extends WorkerHost {
  private readonly logger = new Logger(BillingProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly welcome: WelcomeEmailsService,
    private readonly packs: StoragePacksService,
    private readonly email: EmailService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name === 'billing-daily') return this.daily();
    if (job.name === 'billing-guard') return this.guardRun();
    if (job.name === 'billing-reprice')
      return this.reprice((job.data as { firmId: string }).firmId);
    throw new Error(`Unknown job ${job.name}`);
  }

  /**
   * billing-reprice: after founding:mark / unmark, a founding firm's renewal (50% → 25%), or a
   * renewal move that failed in a request. Moves
   * the renewal to the right Paystack plan, finishing a half-done switch. Retried with backoff.
   */
  async reprice(firmId: string) {
    // Unscoped on purpose: the job names the firm, then acts as it.
    const f = await this.prisma.unscoped.firm.findUnique({
      where: { id: firmId },
      select: { id: true, slug: true, plan: true, subscriptionStatus: true },
    });
    if (!f) return { result: 'no firm' };
    try {
      return await runAsFirm(f, async () => {
        // A double close to its payment date is stopped first; otherwise the switch carries on.
        const guard = await this.billing.guardRenewals(new Date(), { retry: true });
        if (guard.result === 'resolved') return guard;
        return { result: await this.billing.syncRenewal() };
      });
    } catch (e) {
      if (!(e instanceof RenewalBusyError)) this.billing.renewalMoveFailed(firmId, 'job', e);
      throw e; // BullMQ retries with backoff
    }
  }

  async daily(now = new Date(), pauseMs = GUARD_PAUSE_MS) {
    // Unscoped on purpose: the job walks every firm, then acts as each one.
    const firms = await this.prisma.unscoped.firm.findMany({
      where: { subscriptionStatus: { not: 'EXPIRED' } },
      select: { id: true, slug: true, plan: true, subscriptionStatus: true },
    });
    const changed: Record<string, number> = {};
    let failed = 0;
    for (const f of firms) {
      try {
        const status = await runAsFirm(f, () => this.billing.refresh({ poll: true }, now));
        if (status !== f.subscriptionStatus) changed[status] = (changed[status] ?? 0) + 1;
      } catch (e) {
        failed++;
        this.logger.error(`billing refresh failed for ${f.id}: ${(e as Error).message}`);
      }
    }
    // Founding firms expired 30 days without paying lose the founding price.
    // Unscoped on purpose: finds the firms, then acts as each.
    const lapsed = await this.prisma.unscoped.firm.findMany({
      where: { isFoundingMember: true, subscriptionStatus: 'EXPIRED' },
      select: { id: true, slug: true, plan: true, subscriptionStatus: true },
    });
    for (const f of lapsed) {
      try {
        await runAsFirm(f, () => this.billing.endLapsedFounding(now));
      } catch (e) {
        failed++;
        this.logger.error(`founding check failed for ${f.id}: ${(e as Error).message}`);
      }
    }
    const guardFailed = await this.guardAll(now, pauseMs);
    // SPEC "Founding firms": step-down notices, and the renewal on the right tier. After the
    // guard, so a reprice it queues never finds the guard holding the firm's lease.
    // Unscoped on purpose: finds the firms, then acts as each.
    const founding = await this.prisma.unscoped.firm.findMany({
      where: { isFoundingMember: true, subscriptionStatus: 'ACTIVE' },
      select: { id: true, slug: true, plan: true, subscriptionStatus: true },
    });
    for (const f of founding) {
      try {
        await runAsFirm(f, () => this.billing.foundingDaily(now));
      } catch (e) {
        failed++;
        this.logger.error(`founding step-down check failed for ${f.id}: ${(e as Error).message}`);
      }
    }
    // Storage packs (any status: a pack paid past the plan's end still counts, then ends).
    // After the guard, which may have adopted a pack's renewal; under the firm's renewal lease, so
    // finishing a half-done purchase never races the guard. Unscoped lookup in firmsWithPacks.
    let packsEnded = 0;
    for (const f of await firmsWithPacks(this.prisma)) {
      try {
        packsEnded += (
          await runAsFirm(f, () => this.billing.withRenewalLock(() => this.packs.daily(now)))
        ).ended;
      } catch (e) {
        failed++;
        this.logger.error(`storage pack check failed for ${f.id}: ${(e as Error).message}`);
      }
    }
    // Trial tips after statuses are current, so a trial that just ended gets none.
    const welcome = await this.welcome.sendDue(now);
    // The guard's own failures come first: they decide the alert when retries run out.
    if (guardFailed)
      throw new GuardRunFailedError(guardFailed, failed ? ` (and ${failed} other)` : '');
    if (failed) throw new Error(`${failed} firm(s) failed; retrying`);
    return { checked: firms.length, changed, packsEnded, welcomeSent: welcome.sent };
  }

  /** billing-guard: the second guard run of the day, at 12:15 Lagos. Same rules; idempotent. */
  async guardRun(now = new Date(), pauseMs = GUARD_PAUSE_MS) {
    const failed = await this.guardAll(now, pauseMs);
    if (failed) throw new GuardRunFailedError(failed);
    return { result: 'guarded' };
  }

  /**
   * Renewal guard over every firm with a Paystack customer, one at a time with a pause between
   * them (the driver also backs off on 429), so a long run stays inside Paystack's rate limits.
   * Daily, so a double is always seen at least once inside the guard's 48 hours.
   */
  async guardAll(now = new Date(), pauseMs = GUARD_PAUSE_MS): Promise<number> {
    // Unscoped on purpose: finds the firms, then acts as each.
    // Codes the local fake driver made (dev data from before Paystack's test key was set) mean
    // nothing to Paystack: asking about them only fails. Never seen on staging or production,
    // which run only on Paystack (config/env.ts).
    const onPaystack = env().PAYMENTS_DRIVER === 'paystack';
    const firms = await this.prisma.unscoped.firm.findMany({
      where: {
        subscription: {
          paystackCustomerCode: { not: null },
          ...(onPaystack
            ? { NOT: { paystackCustomerCode: { startsWith: FAKE_CUSTOMER_PREFIX } } }
            : {}),
        },
      },
      select: { id: true, slug: true, plan: true, subscriptionStatus: true },
      orderBy: { createdAt: 'asc' },
    });
    const n = { checked: 0, doubles: 0, resolved: 0, warnings: 0, failed: 0 };
    for (const [i, f] of firms.entries()) {
      if (i && pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
      try {
        const g = await runAsFirm(f, () => this.billing.guardRenewals(now));
        n.checked++;
        if (g.result === 'resolved' || g.result === 'warned') n.doubles++;
        if (g.result === 'resolved') n.resolved++;
        if (g.result === 'warned') n.warnings++;
      } catch (e) {
        // Busy: a renewal move for this firm is running now. Guard it through billing-reprice,
        // whose first step is this guard and which retries with backoff.
        if (e instanceof RenewalBusyError) {
          await this.billing.queueReprice(f.id);
          continue;
        }
        n.failed++;
        this.logger.error(`renewal guard failed for ${f.id}: ${(e as Error).message}`);
      }
    }
    this.logger.log(
      `renewal guard: ${n.checked} firms checked, ${n.doubles} doubles found, ${n.resolved} resolved, ${n.warnings} warnings, ${n.failed} failed`,
    );
    return n.failed;
  }

  /** Out of retries: logged and sent to Sentry so it gets looked at before the renewal date. */
  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error) {
    if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
    this.logger.error(`${job.name} failed after ${job.attemptsMade} attempts: ${error.message}`);
    Sentry.captureException(error, { tags: { area: 'billing', job: job.name } });
    if (GUARD_JOBS.includes(job.name) && error instanceof GuardRunFailedError)
      this.guardDidntRun(job);
  }

  /**
   * A whole guard run failed after its retries: an urgent Sentry alert (the console's Needs
   * attention shows it too, read from the failed job).
   */
  guardDidntRun(job: Pick<Job, 'id' | 'name' | 'timestamp' | 'failedReason'>) {
    const due = guardDueAt(job).toISOString();
    Sentry.captureMessage(`Renewal guard didn't run: ${due}`, {
      level: 'fatal',
      tags: { area: 'billing', step: 'renewal-guard', job: job.name },
      extra: { due, reason: job.failedReason },
    });
    this.email.sendInBackground({
      to: CONTACTS.admin,
      firmId: null,
      email: operatorAlertTemplate({
        subject: "Renewal guard didn't run",
        lines: [
          `The renewal guard due at ${due} failed after all its retries. A firm could be charged twice until it runs.`,
          'Check Paystack for double subscriptions before the next renewal (RUNBOOK, console Needs attention).',
        ],
      }),
    });
  }
}
