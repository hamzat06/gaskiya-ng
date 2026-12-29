import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  addDays,
  daysBetween,
  lagosDateKey,
  lagosInstant,
  OPS_ATTENTION_MAX,
  type OpsAttentionItem,
  type OpsAuditPage,
  type OpsDashboard,
  type OpsEnquiriesPage,
  type OpsFirmDetail,
  type OpsFirmHealth,
  type OpsFirmRow,
  type OpsFirmsPage,
  type OpsFirmStatus,
  type OpsFunnel,
  type OpsFunnelStep,
  type OpsMetric,
  type OpsMetricKey,
  type OpsMetrics,
  type OpsOperations,
  formatDate,
  formatDateTime,
  OPS_ENQUIRY_SORT_DIR,
  OPS_FIRM_SORT_DIR,
  OPS_SIGN_IN_ACTIONS,
  seatLimit,
} from '@gaskiya/shared';
import { Queue, type Job } from 'bullmq';
import type { z } from 'zod';
import type { OpsAuditQuery, OpsEnquiriesQuery, OpsFirmsQuery } from '@gaskiya/shared';
import { Errors } from '../common/http/app-error.js';
import { redisPrefix } from '../config/env.js';
import { redisConnection } from '../jobs/jobs.module.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { SIGN_IN_ACTION, WORK_ACTIONS, workWhere } from '../metrics/work-actions.js';
import { GUARD_FAILED, GUARD_JOBS, guardDueAt } from '../billing/guard-schedule.js';
import { limitWithPacks, packBytesByFirm, packCounts } from '../documents/storage-limits.js';
import { storageUsedByFirm } from '../documents/storage-usage.js';
import { QUEUES } from '../jobs/queues.js';
import {
  COUNTED_EMAIL,
  COUNTED_EMAIL_DRIVER,
  EmailUsageService,
} from '../notifications/email-usage.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { monthlyKobo, tierNow } from '../metrics/metrics.service.js';
import { redactError } from './redact.js';

const DAY = 86400_000;
const naira = (kobo: number) =>
  `₦${(kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 0 })}`;

/** Within a level, Needs attention groups by kind in this order. */
const KIND_ORDER: OpsAttentionItem['kind'][] = [
  'UNCLEAR_OWNER',
  'BACKUP',
  'GRACE',
  'EMAIL',
  'PAYMENT_FAILED',
  'RENEWAL_GUARD',
  'STORAGE_CHECK',
  'NO_WORK',
  'QUIET_TRIAL',
  'FAILED_JOBS',
];

/** Renewal-guard alerts in the firm's audit log (action names only are shown). */
const GUARD_ACTIONS = ['billing.double_renewal_stopped'];
/** The firm page also lists the guard's unclear-owner alerts (raised and cleared). */
const FIRM_GUARD_ACTIONS = [
  ...GUARD_ACTIONS,
  'billing.unclear_subscription_owner',
  'billing.unclear_subscription_owner_cleared',
];

/**
 * What the console may read about a firm. Every query below names its fields: counts, statuses,
 * plans, dates and money. Nothing here selects a client, case, note, document or invoice, or a
 * member's name or email (SPEC "Operator console").
 */
const firmSelect = {
  id: true,
  name: true,
  slug: true,
  plan: true,
  subscriptionStatus: true,
  trialEndsAt: true,
  signupType: true,
  isFoundingMember: true,
  closedAt: true,
  createdAt: true,
  subscription: { select: { interval: true } },
} satisfies Prisma.FirmSelect;

type FirmLite = Prisma.FirmGetPayload<{ select: typeof firmSelect }>;

/** Weekly counts on the firm page and the Firms list. */
const HEARING_RECORDED = 'hearing.outcome_recorded';
const CASE_ADDED = 'case.created';
const OPEN_STATUSES = new Set(['TRIAL', 'ACTIVE', 'GRACE']);

type FirmHealth = Omit<OpsFirmHealth, 'lastWorkAt'> & { lastWorkAt: Date | null };

const statusOf = (f: { closedAt: Date | null; subscriptionStatus: string }): OpsFirmStatus =>
  f.closedAt ? 'CLOSED' : (f.subscriptionStatus as OpsFirmStatus);

@Injectable()
export class OpsReadService implements OnModuleDestroy {
  /**
   * Read-only handles on every queue, opened here rather than through `BullModule.registerQueue`:
   * registering a queue a second time would give Nest two providers for one queue token. These are
   * only used to count and list failed jobs; nothing is added from the console.
   */
  private readonly queues: Queue[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailUsage: EmailUsageService,
    private readonly metricsService: MetricsService,
  ) {
    const prefix = redisPrefix();
    this.queues = Object.values(QUEUES).map(
      (name) => new Queue(name, { connection: redisConnection(), prefix }),
    );
  }

  async onModuleDestroy() {
    await Promise.all(this.queues.map((q) => q.close()));
  }

  private get db() {
    return this.prisma.unscoped;
  }

  // ───────────── Dashboard ─────────────

  async dashboard(now = new Date()): Promise<OpsDashboard> {
    const open = { purgedAt: null, closedAt: null };
    const [
      byStatus,
      total,
      closed,
      state,
      trials,
      inGrace,
      failedCheckouts,
      signups,
      email,
      attention,
      openFirms,
      founding,
    ] = await Promise.all([
      this.db.firm.groupBy({ by: ['subscriptionStatus'], where: open, _count: { _all: true } }),
      this.db.firm.count({ where: { purgedAt: null } }),
      this.db.firm.count({ where: { purgedAt: null, closedAt: { not: null } } }),
      this.metricsService.current(),
      this.db.firm.findMany({
        where: {
          ...open,
          subscriptionStatus: 'TRIAL',
          trialEndsAt: { gte: now, lte: new Date(now.getTime() + 7 * DAY) },
        },
        select: { id: true, name: true, slug: true, trialEndsAt: true },
        orderBy: { trialEndsAt: 'asc' },
        take: 50,
      }),
      this.db.firm.count({ where: { ...open, subscriptionStatus: 'GRACE' } }),
      this.db.billingCheckout.count({
        where: { status: 'FAILED', createdAt: { gte: new Date(now.getTime() - 30 * DAY) } },
      }),
      this.db.firm.count({
        where: { purgedAt: null, createdAt: { gte: new Date(now.getTime() - 30 * DAY) } },
      }),
      this.emailUsage.today(now),
      this.attention(now),
      this.db.firm.findMany({
        where: { ...open, subscriptionStatus: { in: ['TRIAL', 'ACTIVE', 'GRACE'] } },
        select: { id: true, subscriptionStatus: true, closedAt: true },
      }),
      // Counted as the founding limit counts it (billing/founding.ts), each at its tier now.
      this.db.firm.findMany({
        where: { isFoundingMember: true },
        select: {
          isFoundingMember: true,
          foundingDiscountStartedAt: true,
          foundingStepDownAt: true,
          subscription: {
            select: { currentPeriodStart: true, currentPeriodEnd: true, interval: true },
          },
        },
      }),
    ]);
    const health = await this.health(openFirms, now);
    const tally = (h: string) => [...health.values()].filter((x) => x.status === h).length;
    const count = (s: string) => byStatus.find((b) => b.subscriptionStatus === s)?._count._all ?? 0;
    return {
      firms: {
        total,
        trial: count('TRIAL'),
        paying: count('ACTIVE'),
        grace: count('GRACE'),
        expired: count('EXPIRED'),
        cancelled: count('CANCELLED'),
        closed,
      },
      mrrKobo: state.mrrKobo,
      packMrrKobo: state.packMrrKobo,
      atRiskKobo: state.atRiskKobo,
      enterprise: state.enterprise,
      trialsEnding: trials.map((t) => ({
        ...t,
        trialEndsAt: t.trialEndsAt.toISOString(),
        health: health.get(t.id)?.status ?? null,
        signIns7: health.get(t.id)?.signIns7 ?? 0,
      })),
      foundingUsed: founding.length,
      foundingAtHalf: founding.filter((f) => tierNow(f, f.subscription, now) === 'HALF').length,
      foundingAtQuarter: founding.filter((f) => tierNow(f, f.subscription, now) === 'QUARTER')
        .length,
      health: { healthy: tally('HEALTHY'), quiet: tally('QUIET'), atRisk: tally('AT_RISK') },
      failedPayments: { inGrace, failedCheckouts30d: failedCheckouts },
      signups30d: signups,
      email,
      attention: { items: attention.slice(0, OPS_ATTENTION_MAX), total: attention.length },
    };
  }

  /**
   * Needs attention (decided 29 Dec 2026), most urgent first, then newest. Firms by name and
   * address only; job and backup errors aren't repeated here (Operations shows them redacted).
   */
  async attention(now = new Date()): Promise<OpsAttentionItem[]> {
    const open = { purgedAt: null, closedAt: null };
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    const firmRef = { select: { id: true, name: true, slug: true } } as const;
    const [grace, failed, guard, endingTrials, paying, email, lastOk, latestBackup, jobs] =
      await Promise.all([
        this.db.firm.findMany({
          where: { ...open, subscriptionStatus: 'GRACE' },
          select: {
            id: true,
            name: true,
            slug: true,
            plan: true,
            isFoundingMember: true,
            foundingDiscountStartedAt: true,
            foundingStepDownAt: true,
            subscription: {
              select: {
                interval: true,
                graceUntil: true,
                updatedAt: true,
                currentPeriodStart: true,
                currentPeriodEnd: true,
              },
            },
          },
        }),
        this.db.auditLog.findMany({
          where: { action: 'billing.payment_failed', createdAt: { gte: ago(2) }, firm: open },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true, firm: firmRef },
        }),
        this.db.auditLog.findMany({
          where: { action: { in: GUARD_ACTIONS }, createdAt: { gte: ago(7) }, firm: open },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true, firm: firmRef },
        }),
        this.db.firm.findMany({
          where: {
            ...open,
            subscriptionStatus: 'TRIAL',
            trialEndsAt: { gte: now, lte: new Date(now.getTime() + 3 * DAY) },
          },
          select: { id: true, name: true, slug: true, trialEndsAt: true },
        }),
        this.db.firm.findMany({
          where: { ...open, subscriptionStatus: 'ACTIVE' },
          select: { id: true, name: true, slug: true },
        }),
        this.emailUsage.today(now),
        this.db.backupRun.findFirst({ where: { status: 'ok' }, orderBy: { startedAt: 'desc' } }),
        this.db.backupRun.findFirst({ orderBy: { startedAt: 'desc' } }),
        Promise.all(
          this.queues.map(async (q) => ({
            queue: q.name,
            jobs: (await q.getFailed(0, 499)) as Job[],
          })),
        ),
      ]);
    const items: OpsAttentionItem[] = [];
    const ref = (f: { id: string; name: string; slug: string }) => ({
      id: f.id,
      name: f.name,
      slug: f.slug,
    });

    // The latest real storage check: rows missing their file, or the check failed.
    const check = await this.db.storageCheck.findFirst({
      where: { dryRun: false, status: { in: ['ok', 'failed'] } },
      orderBy: { startedAt: 'desc' },
    });
    if (check?.status === 'failed' || check?.missingTotal)
      items.push({
        kind: 'STORAGE_CHECK',
        level: 'CHECK',
        title:
          check.status === 'failed'
            ? 'Storage check failed'
            : `Stored files missing: ${check.missingTotal}`,
        detail:
          check.status === 'failed'
            ? `${formatDateTime(check.startedAt)} · see Operations`
            : `${formatDateTime(check.startedAt)} · rows whose file isn't in storage; see Operations`,
        firm: null,
        href: '/operations',
        at: check.startedAt.toISOString(),
      });

    // Backups: none good in 26 hours, or the latest one failed.
    const okAt = lastOk ? (lastOk.finishedAt ?? lastOk.startedAt) : null;
    if (!okAt || okAt < new Date(now.getTime() - 26 * 3600_000)) {
      items.push({
        kind: 'BACKUP',
        level: 'URGENT',
        title: 'Backup missing',
        detail: okAt
          ? `No successful backup in the last 26 hours · last good one ${formatDateTime(okAt)}`
          : 'No successful backup yet',
        firm: null,
        href: '/operations',
        at: okAt?.toISOString() ?? null,
      });
    } else if (latestBackup?.status === 'failed') {
      items.push({
        kind: 'BACKUP',
        level: 'URGENT',
        title: 'Latest backup failed',
        detail: `Failed ${formatDateTime(latestBackup.startedAt)} · last good one ${formatDateTime(okAt)}`,
        firm: null,
        href: '/operations',
        at: latestBackup.startedAt.toISOString(),
      });
    }

    // Firms in grace: a renewal failed.
    const inGrace = new Set<string>();
    for (const f of grace) {
      inGrace.add(f.id);
      const risk = f.subscription
        ? monthlyKobo(f.plan, f.subscription.interval, tierNow(f, f.subscription, now))
        : 0;
      const until = f.subscription?.graceUntil;
      items.push({
        kind: 'GRACE',
        level: 'URGENT',
        title: `Payment failed · ${f.name}`,
        detail: [
          until ? `In grace until ${formatDate(until)}` : 'In grace',
          risk ? `${naira(risk)} a month at risk` : null,
        ]
          .filter(Boolean)
          .join(' · '),
        firm: ref(f),
        href: `/firms/${f.id}`,
        at: f.subscription?.updatedAt.toISOString() ?? null,
      });
    }

    // A failed payment in 48 hours for a firm not (yet) in grace.
    const seenFailed = new Set<string>();
    for (const e of failed) {
      if (!e.firm || inGrace.has(e.firm.id) || seenFailed.has(e.firm.id)) continue;
      seenFailed.add(e.firm.id);
      items.push({
        kind: 'PAYMENT_FAILED',
        level: 'CHECK',
        title: `Payment failed · ${e.firm.name}`,
        detail: `${formatDateTime(e.createdAt)} · not in grace yet`,
        firm: ref(e.firm),
        href: `/firms/${e.firm.id}`,
        at: e.createdAt.toISOString(),
      });
    }

    // The renewal guard stopped a double charge (7 days), once per firm.
    const seenGuard = new Set<string>();
    for (const e of guard) {
      if (!e.firm || seenGuard.has(e.firm.id)) continue;
      seenGuard.add(e.firm.id);
      items.push({
        kind: 'RENEWAL_GUARD',
        level: 'CHECK',
        title: `Renewal guard stopped a double charge · ${e.firm.name}`,
        detail: `${formatDateTime(e.createdAt)} · no money taken twice`,
        firm: ref(e.firm),
        href: `/firms/${e.firm.id}`,
        at: e.createdAt.toISOString(),
      });
    }

    // Trials ending in 3 days with no work in 5 days.
    if (endingTrials.length) {
      const busy = await this.firmsWith(
        endingTrials.map((f) => f.id),
        workWhere,
        ago(5),
      );
      for (const f of endingTrials) {
        if (busy.has(f.id)) continue;
        const days = daysBetween(lagosDateKey(now), lagosDateKey(f.trialEndsAt));
        const when = days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
        items.push({
          kind: 'QUIET_TRIAL',
          level: 'CHECK',
          title: `Trial ends ${when}, no work for 5 days · ${f.name}`,
          detail: `Trial ends ${formatDate(f.trialEndsAt)}`,
          firm: ref(f),
          href: `/firms/${f.id}`,
          at: f.trialEndsAt.toISOString(),
        });
      }
    }

    // Paying firms signing in with no work for 14 days.
    if (paying.length) {
      const ids = paying.map((f) => f.id);
      const [worked, signedIn] = await Promise.all([
        this.firmsWith(ids, workWhere, ago(14)),
        this.firmsWith(ids, { action: SIGN_IN_ACTION, userId: { not: null } }, ago(14)),
      ]);
      for (const f of paying) {
        if (worked.has(f.id) || !signedIn.has(f.id)) continue;
        items.push({
          kind: 'NO_WORK',
          level: 'CHECK',
          title: `Signing in, no work · ${f.name}`,
          detail: 'Paying; members signed in during the last 14 days but recorded no work',
          firm: ref(f),
          href: `/firms/${f.id}`,
          at: signedIn.get(f.id)!.toISOString(),
        });
      }
    }

    // The renewal guard found a plan subscription on a shared Paystack customer that no firm has
    // on record. It stopped nothing: an operator decides whose it is (in Paystack).
    const unclear = await this.db.subscription.findMany({
      where: { unclearOwnerSince: { not: null }, firm: open },
      orderBy: { unclearOwnerSince: 'asc' },
      select: { unclearOwnerSince: true, firm: firmRef },
    });
    for (const u of unclear)
      items.push({
        kind: 'UNCLEAR_OWNER',
        level: 'URGENT',
        title: `Unclear subscription owner · ${u.firm.name}`,
        detail: `Since ${formatDateTime(u.unclearOwnerSince!)} · a Paystack plan subscription on a billing email shared with another firm, on no firm’s record. Nothing was stopped: check it in Paystack.`,
        firm: ref(u.firm),
        href: `/firms/${u.firm.id}`,
        at: u.unclearOwnerSince!.toISOString(),
      });

    // A renewal guard run that failed after all its retries, with no guard run finished since.
    const guardDown = await this.guardDidntRun(jobs);
    if (guardDown) items.push(guardDown);

    // Failed jobs in 24 hours, one line for all queues.
    const since = now.getTime() - DAY;
    const perQueue = jobs
      .map((q) => ({
        queue: q.queue,
        n: q.jobs.filter((j) => (j.finishedOn ?? 0) >= since).length,
      }))
      .filter((q) => q.n);
    const failedJobs = perQueue.reduce((a, q) => a + q.n, 0);
    if (failedJobs) {
      items.push({
        kind: 'FAILED_JOBS',
        level: 'CHECK',
        title: `${failedJobs} failed ${failedJobs === 1 ? 'job' : 'jobs'} in the last 24 hours`,
        detail: perQueue.map((q) => `${q.queue} ${q.n}`).join(' · '),
        firm: null,
        href: '/operations',
        at: null,
      });
    }

    // Emails today at 70% of the daily limit or more.
    if (email.level !== 'ok') {
      const pct = Math.round((email.sent / Math.max(1, email.limit)) * 100);
      items.push({
        kind: 'EMAIL',
        level: email.level === 'high' ? 'URGENT' : 'CHECK',
        title: `Emails today: ${email.sent} of ${email.limit} (${pct}%)`,
        detail:
          email.sent >= email.limit
            ? 'At the limit: Resend refuses emails until tomorrow (Lagos time), including sign-in codes'
            : `Past ${email.limit}, Resend refuses emails until tomorrow (Lagos time), including sign-in codes`,
        firm: null,
        href: '/operations',
        at: null,
      });
    }

    // Urgent first; then by kind; trials ending soonest first, everything else newest first.
    const rank = (i: OpsAttentionItem) => (i.level === 'URGENT' ? 0 : 1);
    const t = (i: OpsAttentionItem) => (i.at ? Date.parse(i.at) : 0);
    return items.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        (a.kind === 'QUIET_TRIAL' ? t(a) - t(b) : t(b) - t(a)),
    );
  }

  /** Firms (of `ids`) with a matching audit entry since `since`, and the newest one's time. */
  private async firmsWith(
    ids: string[],
    where: Prisma.AuditLogWhereInput,
    since: Date,
  ): Promise<Map<string, Date>> {
    const rows = await this.db.auditLog.groupBy({
      by: ['firmId'],
      where: { ...where, firmId: { in: ids }, createdAt: { gte: since } },
      _max: { createdAt: true },
    });
    return new Map(rows.map((r) => [r.firmId!, r._max.createdAt!]));
  }

  // ───────────── KPI history ─────────────

  /**
   * KPI tiles: today's value (live), the value 30 days ago, and 90 days of history from the
   * nightly snapshots (window metrics are 30-day sums of the daily counts).
   */
  async metrics(now = new Date()): Promise<OpsMetrics> {
    const today = lagosDateKey(now);
    const first = addDays(today, -89);
    const [state, rows, win, prevWin] = await Promise.all([
      this.metricsService.current(),
      this.db.metricSnapshot.findMany({
        where: { date: { gte: addDays(first, -29), lt: today } },
        orderBy: { date: 'asc' },
      }),
      this.metricsService.counts(addDays(today, -29), addDays(today, 1)),
      this.metricsService.counts(addDays(today, -59), addDays(today, -29)),
    ]);
    const byDate = new Map(rows.map((r) => [r.date, r]));
    const dates = Array.from({ length: 90 }, (_, i) => addDays(first, i));
    const stateOf = (r: (typeof rows)[number], k: OpsMetricKey): number | null => {
      switch (k) {
        case 'firms':
          return r.totalFirms;
        case 'trials':
          return r.trials;
        case 'paying':
          return r.paying;
        case 'mrr':
          return Number(r.mrrKobo);
        case 'atRisk':
          return r.atRiskKobo === null ? null : Number(r.atRiskKobo);
        default:
          return null;
      }
    };
    const windowOf = (end: string, k: 'signups' | 'conversions' | 'cancellations') => {
      let sum = 0;
      let estimated = false;
      for (let i = 0; i < 30; i++) {
        const r = byDate.get(addDays(end, -i));
        if (!r) return { value: null, estimated: false };
        sum += r[k];
        estimated ||= r.estimated;
      }
      return { value: sum, estimated };
    };
    const live: Record<OpsMetricKey, number> = {
      firms: state.totalFirms,
      trials: state.trials,
      paying: state.paying,
      mrr: state.mrrKobo,
      atRisk: state.atRiskKobo,
      signups: win.signups,
      conversions: win.conversions,
      cancellations: win.cancellations,
    };
    const prevWindow: Record<'signups' | 'conversions' | 'cancellations', number> = prevWin;
    const keys: OpsMetricKey[] = [
      'firms',
      'trials',
      'paying',
      'mrr',
      'atRisk',
      'signups',
      'conversions',
      'cancellations',
    ];
    const metrics: OpsMetric[] = keys.map((key) => {
      const isWindow = key === 'signups' || key === 'conversions' || key === 'cancellations';
      const series = dates.map((date) => {
        if (date === today) return { date, value: live[key], estimated: false };
        if (isWindow) return { date, ...windowOf(date, key) };
        const r = byDate.get(date);
        return { date, value: r ? stateOf(r, key) : null, estimated: r?.estimated ?? false };
      });
      const then = byDate.get(addDays(today, -30));
      const previous = isWindow ? prevWindow[key] : then ? stateOf(then, key) : null;
      return { key, value: live[key], previous, series };
    });
    return { asOf: now.toISOString(), metrics };
  }

  // ───────────── Activation ─────────────

  /**
   * Firms that signed up in the last `days` days and reached each step, in any order (decided
   * 29 Dec 2026). From the audit log (insert-only, so trashed records still count), the founding
   * Admin's verified email, and subscription payments. Counts only.
   */
  async funnel(now = new Date(), days = 90): Promise<OpsFunnel> {
    const from = lagosInstant(addDays(lagosDateKey(now), -(days - 1)), '00:00');
    const firms = await this.db.firm.findMany({
      where: { purgedAt: null, createdAt: { gte: from } },
      select: { id: true },
    });
    const ids = firms.map((f) => f.id);
    const STEP_ACTION: Partial<Record<OpsFunnelStep, string>> = {
      FIRST_CLIENT: 'client.created',
      FIRST_CASE: 'case.created',
      FIRST_HEARING: 'hearing.created',
      INVITED: 'invite.created',
    };
    const [verified, actions, paid] = ids.length
      ? await Promise.all([
          this.db.membership.groupBy({
            by: ['firmId'],
            where: { firmId: { in: ids }, role: 'ADMIN', user: { emailVerifiedAt: { not: null } } },
          }),
          this.db.auditLog.groupBy({
            by: ['firmId', 'action'],
            where: {
              firmId: { in: ids },
              action: { in: Object.values(STEP_ACTION) },
              userId: { not: null },
            },
          }),
          this.db.subscriptionPayment.groupBy({ by: ['firmId'], where: { firmId: { in: ids } } }),
        ])
      : [[], [], []];
    const reached = (action: string) => actions.filter((a) => a.action === action).length;
    const steps: OpsFunnel['steps'] = [
      { step: 'SIGNED_UP', count: ids.length },
      { step: 'VERIFIED', count: verified.length },
      { step: 'FIRST_CLIENT', count: reached(STEP_ACTION.FIRST_CLIENT!) },
      { step: 'FIRST_CASE', count: reached(STEP_ACTION.FIRST_CASE!) },
      { step: 'FIRST_HEARING', count: reached(STEP_ACTION.FIRST_HEARING!) },
      { step: 'INVITED', count: reached(STEP_ACTION.INVITED!) },
      { step: 'PAID', count: paid.length },
    ];
    return { days, from: lagosDateKey(from), steps };
  }

  // ───────────── Firms ─────────────

  /**
   * The Firms list. Health is worked out for every matching firm so the list can be filtered and
   * sorted by it; the rest of each row (seats, invites) only for the page shown.
   */
  async firms(query: z.output<typeof OpsFirmsQuery>, now = new Date()): Promise<OpsFirmsPage> {
    const where: Prisma.FirmWhereInput = { purgedAt: null };
    if (query.q) {
      where.OR = [
        { name: { contains: query.q, mode: 'insensitive' } },
        { slug: { contains: query.q.toLowerCase() } },
        { email: { contains: query.q, mode: 'insensitive' } },
      ];
    }
    if (query.status === 'CLOSED') where.closedAt = { not: null };
    else if (query.status)
      Object.assign(where, { closedAt: null, subscriptionStatus: query.status });
    if (query.founding !== undefined) where.isFoundingMember = query.founding;
    if (query.trialEnds) {
      // "Trials ending this week": on trial, ending in the next 7 days.
      if (query.status && query.status !== 'TRIAL') where.id = { in: [] };
      Object.assign(where, {
        closedAt: null,
        subscriptionStatus: 'TRIAL',
        trialEndsAt: { gte: now, lte: new Date(now.getTime() + 7 * DAY) },
      });
    }
    const all = await this.db.firm.findMany({ where, select: firmSelect });
    const health = await this.health(all, now);
    let list = query.health ? all.filter((f) => health.get(f.id)!.status === query.health) : all;
    // Sorting by storage needs every matching firm's use; otherwise only the page's (in rows).
    const used =
      query.sort === 'storage'
        ? await storageUsedByFirm(
            this.db,
            list.map((f) => f.id),
          )
        : undefined;

    const dir = (query.dir ?? OPS_FIRM_SORT_DIR[query.sort]) === 'asc' ? 1 : -1;
    const key = (f: FirmLite): number | string | null => {
      switch (query.sort) {
        case 'name':
          return f.name.toLowerCase();
        case 'trialEnds':
          return f.trialEndsAt.getTime();
        case 'lastWork':
          return health.get(f.id)!.lastWorkAt?.getTime() ?? null;
        case 'storage':
          return used!.get(f.id) ?? 0;
        default:
          return f.createdAt.getTime();
      }
    };
    list = [...list].sort((a, b) => {
      const x = key(a);
      const y = key(b);
      // Firms with no value (never worked) go last whichever way.
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      const c = x < y ? -1 : x > y ? 1 : 0;
      return c * dir || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    });
    const { pageSize } = query;
    const page = list.slice((query.page - 1) * pageSize, query.page * pageSize);
    return {
      firms: await this.rows(page, health, used),
      total: list.length,
      page: query.page,
      pageSize,
    };
  }

  /**
   * Firm health (decided 29 Dec 2026) from the audit log: work actions by members only, sign-ins
   * counted apart. Counts and times; no entry's detail is read.
   */
  private async health(
    firms: { id: string; subscriptionStatus: string; closedAt: Date | null }[],
    now: Date,
  ): Promise<Map<string, FirmHealth>> {
    const ids = firms.map((f) => f.id);
    if (!ids.length) return new Map();
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    const [lastWork, week, signIn14] = await Promise.all([
      this.db.auditLog.groupBy({
        by: ['firmId'],
        where: { ...workWhere, firmId: { in: ids }, createdAt: { lte: now } },
        _max: { createdAt: true },
      }),
      this.db.auditLog.groupBy({
        by: ['firmId', 'action'],
        where: {
          firmId: { in: ids },
          userId: { not: null },
          action: { in: [...WORK_ACTIONS, SIGN_IN_ACTION] },
          // The last 7 Lagos days, today included: the same as the firm page's first week.
          createdAt: { gte: lagosInstant(addDays(lagosDateKey(now), -6), '00:00'), lte: now },
        },
        _count: { _all: true },
      }),
      this.firmsWith(ids, { action: SIGN_IN_ACTION, userId: { not: null } }, ago(14)),
    ]);
    const last = new Map(lastWork.map((r) => [r.firmId!, r._max.createdAt!]));
    const out = new Map<string, FirmHealth>();
    for (const f of firms) {
      const mine = week.filter((r) => r.firmId === f.id);
      const n = (pred: (a: string) => boolean) =>
        mine.filter((r) => pred(r.action)).reduce((a, r) => a + r._count._all, 0);
      const lw = last.get(f.id) ?? null;
      const quietFor = (days: number) => !lw || lw < ago(days);
      const open = !f.closedAt && OPEN_STATUSES.has(f.subscriptionStatus);
      const paying = f.subscriptionStatus === 'ACTIVE';
      const status: OpsFirmHealth['status'] = !open
        ? null
        : f.subscriptionStatus === 'GRACE' || (paying && quietFor(14))
          ? 'AT_RISK'
          : quietFor(7)
            ? 'QUIET'
            : 'HEALTHY';
      out.set(f.id, {
        status,
        work7: n((a) => a !== SIGN_IN_ACTION),
        hearings7: n((a) => a === HEARING_RECORDED),
        cases7: n((a) => a === CASE_ADDED),
        signIns7: n((a) => a === SIGN_IN_ACTION),
        lastWorkAt: lw,
        signingInNoWork: open && paying && signIn14.has(f.id) && quietFor(14),
      });
    }
    return out;
  }

  /** The firm page's last 8 weeks: 7 Lagos days each, today in the first; no overlap, no gap. */
  private async weeks(id: string, now: Date): Promise<OpsFirmDetail['weeks']> {
    const today = lagosDateKey(now);
    const end = lagosInstant(addDays(today, 1), '00:00');
    const since = lagosInstant(addDays(today, -55), '00:00');
    // Lagos has no daylight saving, so each week is exactly 604,800 seconds.
    const rows = await this.db.$queryRaw<{ w: number; action: string; n: bigint }[]>`
      select floor(extract(epoch from (${end}::timestamptz - created_at)) / 604800)::int as w,
             action, count(*) as n
        from audit_logs
       where firm_id = ${id}::uuid and user_id is not null
         and action = any(${[...WORK_ACTIONS, SIGN_IN_ACTION]}::text[])
         and created_at >= ${since} and created_at < ${end}
       group by 1, 2`;
    return Array.from({ length: 8 }, (_, w) => {
      const mine = rows.filter((r) => r.w === w);
      const n = (pred: (a: string) => boolean) =>
        mine.filter((r) => pred(r.action)).reduce((a, r) => a + Number(r.n), 0);
      return {
        from: addDays(today, -6 - 7 * w),
        to: addDays(today, -7 * w),
        hearings: n((a) => a === HEARING_RECORDED),
        cases: n((a) => a === CASE_ADDED),
        work: n((a) => a !== SIGN_IN_ACTION),
        signIns: n((a) => a === SIGN_IN_ACTION),
      };
    });
  }

  private async rows(
    firms: FirmLite[],
    health: Awaited<ReturnType<OpsReadService['health']>>,
    storage?: Map<string, number>,
  ): Promise<OpsFirmRow[]> {
    const ids = firms.map((f) => f.id);
    if (!ids.length) return [];
    const now = new Date();
    const [members, invites, activity, used, packs] = await Promise.all([
      this.db.membership.groupBy({
        by: ['firmId'],
        where: { firmId: { in: ids }, status: 'ACTIVE', user: { status: 'ACTIVE' } },
        _count: { _all: true },
      }),
      this.db.invite.groupBy({
        by: ['firmId'],
        where: {
          firmId: { in: ids },
          acceptedAt: null,
          cancelledAt: null,
          expiresAt: { gt: now },
        },
        _count: { _all: true },
      }),
      this.db.auditLog.groupBy({
        by: ['firmId'],
        where: { firmId: { in: ids } },
        _max: { createdAt: true },
      }),
      storage ?? storageUsedByFirm(this.db, ids),
      packBytesByFirm(this.db, ids, now),
    ]);
    const n = (rows: { firmId: string | null; _count: { _all: number } }[], id: string) =>
      rows.find((r) => r.firmId === id)?._count._all ?? 0;
    return firms.map((f) => ({
      id: f.id,
      name: f.name,
      slug: f.slug,
      plan: f.plan,
      interval: f.subscription?.interval ?? null,
      status: statusOf(f),
      trialEndsAt: f.trialEndsAt.toISOString(),
      seats: { used: n(members, f.id) + n(invites, f.id), limit: seatLimit(f.plan, f.signupType) },
      storage: {
        usedBytes: used.get(f.id) ?? 0,
        limitBytes: limitWithPacks(f.plan, f.subscriptionStatus, packs.get(f.id) ?? 0),
      },
      founding: f.isFoundingMember,
      createdAt: f.createdAt.toISOString(),
      lastActivityAt:
        activity.find((a) => a.firmId === f.id)?._max.createdAt?.toISOString() ?? null,
      health: (({ lastWorkAt, ...h }) => ({
        ...h,
        lastWorkAt: lastWorkAt?.toISOString() ?? null,
      }))(health.get(f.id)!),
    }));
  }

  async firm(id: string, now = new Date()): Promise<OpsFirmDetail> {
    const f = await this.db.firm.findFirst({
      where: { id, purgedAt: null },
      select: {
        ...firmSelect,
        email: true,
        foundingMarkedAt: true,
        foundingDiscountStartedAt: true,
        foundingStepDownAt: true,
        subscription: {
          select: {
            plan: true,
            interval: true,
            status: true,
            currentPeriodStart: true,
            currentPeriodEnd: true,
            graceUntil: true,
            cancelAtPeriodEnd: true,
            pendingPlan: true,
            renewalSwitchCode: true,
          },
        },
      },
    });
    if (!f) throw Errors.notFound();
    const [row] = await this.rows([f], await this.health([f], now));
    const [members, pendingInvites, payments, failed, alerts, everPaid, weeks, packs] =
      await Promise.all([
        this.db.membership.groupBy({
          by: ['role', 'status'],
          where: { firmId: id },
          _count: { _all: true },
        }),
        this.db.invite.count({
          where: { firmId: id, acceptedAt: null, cancelledAt: null, expiresAt: { gt: new Date() } },
        }),
        this.db.subscriptionPayment.findMany({
          where: { firmId: id },
          select: {
            paidAt: true,
            kind: true,
            plan: true,
            packSize: true,
            interval: true,
            amountKobo: true,
            reference: true,
          },
          orderBy: { paidAt: 'desc' },
          take: 50,
        }),
        this.db.billingCheckout.findMany({
          where: { firmId: id, status: 'FAILED' },
          select: { createdAt: true, plan: true, amountKobo: true },
          orderBy: { createdAt: 'desc' },
          take: 10,
        }),
        this.db.auditLog.findMany({
          where: { firmId: id, action: { in: FIRM_GUARD_ACTIONS } },
          select: { action: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
        this.db.subscriptionPayment.count({ where: { firmId: id } }),
        this.weeks(id, now),
        this.db.storagePack.findMany({
          where: { firmId: id, status: { not: 'PENDING' } },
          select: { size: true, interval: true, status: true, paidUntil: true, graceUntil: true },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
      ]);
    const roles = ['ADMIN', 'LAWYER', 'STAFF'] as const;
    const s = f.subscription;
    return {
      ...row!,
      firmEmail: f.email,
      signupType: f.signupType,
      foundingMarkedAt: f.foundingMarkedAt?.toISOString() ?? null,
      foundingTier: f.isFoundingMember ? (tierNow(f, s, now) as 'HALF' | 'QUARTER') : null,
      foundingDiscountStartedAt: f.foundingDiscountStartedAt?.toISOString() ?? null,
      foundingStepDownAt: f.foundingStepDownAt?.toISOString() ?? null,
      closedAt: f.closedAt?.toISOString() ?? null,
      members: roles.map((role) => ({
        role,
        active: members.find((m) => m.role === role && m.status === 'ACTIVE')?._count._all ?? 0,
        deactivated:
          members.find((m) => m.role === role && m.status !== 'ACTIVE')?._count._all ?? 0,
      })),
      pendingInvites,
      subscription: s
        ? {
            plan: s.plan,
            interval: s.interval,
            status: s.status,
            currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
            graceUntil: s.graceUntil?.toISOString() ?? null,
            cancelAtPeriodEnd: s.cancelAtPeriodEnd,
            pendingPlan: s.pendingPlan,
            renewalSwitchInProgress: !!s.renewalSwitchCode,
          }
        : null,
      storagePacks: packs.map((p) => ({
        size: p.size,
        interval: p.interval,
        status: p.status,
        paidUntil: p.paidUntil?.toISOString() ?? null,
        graceUntil: p.status === 'PAST_DUE' ? (p.graceUntil?.toISOString() ?? null) : null,
        counts: packCounts(p, now),
      })),
      payments: payments.map((p) => ({
        ...p,
        paidAt: p.paidAt.toISOString(),
        amountKobo: Number(p.amountKobo),
      })),
      failedCheckouts: failed.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
      guardAlerts: alerts.map((a) => ({ action: a.action, at: a.createdAt.toISOString() })),
      canExtendTrial: canExtendTrial(f, everPaid > 0),
      weeks,
    };
  }

  /**
   * "Renewal guard didn't run: {time}" (Urgent): the newest guard run (billing-daily at 00:15 or
   * billing-guard at 12:15 Lagos) that failed after its retries, in the last 48 hours, unless a
   * later guard run finished. Read from the failed and finished jobs in Redis.
   */
  async guardDidntRun(
    failedByQueue: { queue: string; jobs: Job[] }[],
    now = new Date(),
  ): Promise<OpsAttentionItem | null> {
    const since = now.getTime() - 2 * DAY;
    const failed = (failedByQueue.find((q) => q.queue === QUEUES.billing)?.jobs ?? [])
      .filter(
        (j) =>
          GUARD_JOBS.includes(j.name) &&
          (j.failedReason ?? '').startsWith(GUARD_FAILED) &&
          (j.finishedOn ?? 0) >= since,
      )
      .sort((a, b) => (b.finishedOn ?? 0) - (a.finishedOn ?? 0))[0];
    if (!failed) return null;
    const billing = this.queues.find((q) => q.name === QUEUES.billing)!;
    const done = ((await billing.getCompleted(0, 199)) as Job[]).some(
      (j) => GUARD_JOBS.includes(j.name) && (j.finishedOn ?? 0) > (failed.finishedOn ?? 0),
    );
    if (done) return null;
    const due = guardDueAt(failed);
    return {
      kind: 'GUARD_DOWN',
      level: 'URGENT',
      title: `Renewal guard didn't run: ${formatDateTime(due)}`,
      detail: `Gave up after ${failed.attemptsMade} tries · ${failed.failedReason ?? ''}`.trim(),
      firm: null,
      href: '/operations',
      at: due.toISOString(),
    };
  }

  // ───────────── Operations ─────────────

  async operations(now = new Date()): Promise<OpsOperations> {
    const today = lagosDateKey(now);
    const from = lagosInstant(addDays(today, -29), '00:00');
    const [email, perDay, backups, check] = await Promise.all([
      this.emailUsage.today(now),
      this.db.$queryRaw<{ day: string; sent: bigint; failed: bigint }[]>`
        select to_char(created_at at time zone 'Africa/Lagos', 'YYYY-MM-DD') as day,
               count(*) filter (where driver = ${COUNTED_EMAIL_DRIVER} and status::text = any(${[...COUNTED_EMAIL]})) as sent,
               count(*) filter (where status = 'FAILED') as failed
        from notification_logs
        where channel = 'EMAIL' and created_at >= ${from}
        group by 1`,
      this.db.backupRun.findMany({ orderBy: { startedAt: 'desc' }, take: 14 }),
      this.db.storageCheck.findFirst({ orderBy: { startedAt: 'desc' } }),
    ]);
    const missing = (check?.missing ?? []) as {
      firmId: string;
      kind: 'DOCUMENT' | 'LOGO' | 'IMPORT' | 'EXPORT';
      count: number;
    }[];
    const missingSlugs = missing.length
      ? await this.db.firm.findMany({
          where: { id: { in: missing.map((m) => m.firmId) } },
          select: { id: true, slug: true },
        })
      : [];
    const days = Array.from({ length: 30 }, (_, i) => {
      const date = addDays(today, i - 29);
      const d = perDay.find((r) => r.day === date);
      return { date, sent: Number(d?.sent ?? 0), failed: Number(d?.failed ?? 0) };
    });

    const counts = await Promise.all(
      this.queues.map(async (q) => ({ queue: q.name, count: await q.getFailedCount() })),
    );
    const jobs = (
      await Promise.all(this.queues.map((q) => q.getFailed(0, 19) as Promise<Job[]>))
    ).flat();
    jobs.sort((a, b) => (b.finishedOn ?? 0) - (a.finishedOn ?? 0));
    const top = jobs.slice(0, 30);
    const firmIds = [
      ...new Set(
        top
          .map((j) => (j.data as { firmId?: unknown } | undefined)?.firmId)
          .filter((v): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)),
      ),
    ];
    const slugs = firmIds.length
      ? await this.db.firm.findMany({
          where: { id: { in: firmIds } },
          select: { id: true, slug: true },
        })
      : [];
    return {
      email: { ...email, days },
      failedJobCounts: counts,
      failedJobs: top.map((j) => ({
        queue: j.queueName,
        name: j.name,
        id: String(j.id),
        failedAt: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
        attempts: j.attemptsMade,
        firmSlug:
          slugs.find((s) => s.id === (j.data as { firmId?: string } | undefined)?.firmId)?.slug ??
          null,
        // Job data is never shown; only a redacted first line of the error.
        error: redactError(j.failedReason),
      })),
      backups: backups.map((b) => ({
        name: b.name,
        status: b.status as 'running' | 'ok' | 'skipped' | 'failed',
        bytes: b.bytes === null ? null : Number(b.bytes),
        startedAt: b.startedAt.toISOString(),
        finishedAt: b.finishedAt?.toISOString() ?? null,
        error: b.error,
      })),
      storageCheck: check
        ? {
            dryRun: check.dryRun,
            status: check.status as 'running' | 'ok' | 'failed',
            objects: check.objects,
            orphans: check.orphans,
            orphanBytes: Number(check.orphanBytes),
            deleted: check.deleted,
            missingTotal: check.missingTotal,
            missing: missing.map((m) => ({
              firmSlug: missingSlugs.find((s) => s.id === m.firmId)?.slug ?? null,
              kind: m.kind,
              count: m.count,
            })),
            startedAt: check.startedAt.toISOString(),
            finishedAt: check.finishedAt?.toISOString() ?? null,
            error: check.error,
          }
        : null,
    };
  }

  // ───────────── Enquiries and activity ─────────────

  async enquiries(query: z.output<typeof OpsEnquiriesQuery>): Promise<OpsEnquiriesPage> {
    const where =
      query.status === 'open'
        ? { handledAt: null }
        : query.status === 'handled'
          ? { handledAt: { not: null } }
          : {};
    const dir = query.dir ?? OPS_ENQUIRY_SORT_DIR[query.sort];
    const { page, pageSize } = query;
    const [rows, total] = await Promise.all([
      this.db.enterpriseEnquiry.findMany({
        where,
        orderBy:
          query.sort === 'firm'
            ? [{ firmName: dir }, { createdAt: 'desc' }, { id: 'asc' }]
            : [{ createdAt: dir }, { id: dir }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.db.enterpriseEnquiry.count({ where }),
    ]);
    const firmIds = [...new Set(rows.map((r) => r.firmId).filter((v): v is string => !!v))];
    const firms = firmIds.length
      ? await this.db.firm.findMany({
          where: { id: { in: firmIds } },
          select: { id: true, slug: true },
        })
      : [];
    const enquiries = rows.map((r) => ({
      id: r.id,
      name: r.name,
      firmName: r.firmName,
      email: r.email,
      phone: r.phone,
      firmSize: r.firmSize,
      message: r.message,
      fromFirmSlug: firms.find((f) => f.id === r.firmId)?.slug ?? null,
      createdAt: r.createdAt.toISOString(),
      handledAt: r.handledAt?.toISOString() ?? null,
      handledByName: r.handledByName,
    }));
    return { enquiries, total, page, pageSize };
  }

  async activity(query: z.output<typeof OpsAuditQuery>): Promise<OpsAuditPage> {
    const where = {
      ...(query.firmId ? { firmId: query.firmId } : {}),
      ...(query.kind === 'signins'
        ? { action: { in: OPS_SIGN_IN_ACTIONS } }
        : query.kind === 'actions'
          ? { action: { notIn: OPS_SIGN_IN_ACTIONS } }
          : {}),
    };
    const { pageSize } = query;
    const [page, total] = await Promise.all([
      this.db.operatorAuditLog.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * pageSize,
        take: pageSize,
      }),
      this.db.operatorAuditLog.count({ where }),
    ]);
    const firmIds = [...new Set(page.map((r) => r.firmId).filter((v): v is string => !!v))];
    const firms = firmIds.length
      ? await this.db.firm.findMany({
          where: { id: { in: firmIds } },
          select: { id: true, name: true, slug: true },
        })
      : [];
    return {
      entries: page.map((r) => ({
        id: r.id,
        operatorName: r.operatorName,
        action: r.action,
        firm: firms.find((f) => f.id === r.firmId) ?? null,
        target: r.target,
        reason: r.reason,
        detail: (r.detail as Record<string, unknown> | null) ?? null,
        ip: r.ip,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize,
    };
  }
}

/** On trial, or expired without ever paying (and not closed). Paying firms never. */
export function canExtendTrial(
  f: { closedAt: Date | null; subscriptionStatus: string; plan: string | null },
  everPaid: boolean,
): boolean {
  if (f.closedAt) return false;
  if (f.subscriptionStatus === 'TRIAL') return true;
  return f.subscriptionStatus === 'EXPIRED' && !f.plan && !everPaid;
}
