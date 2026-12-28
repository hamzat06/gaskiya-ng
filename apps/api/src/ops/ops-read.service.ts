import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  addDays,
  lagosDateKey,
  lagosInstant,
  OPS_PAGE_SIZE,
  type OpsAuditPage,
  type OpsDashboard,
  type OpsEnquiry,
  type OpsFirmDetail,
  type OpsFirmRow,
  type OpsFirmsPage,
  type OpsFirmStatus,
  type OpsOperations,
  PaidPlan,
  planPriceKobo,
  seatLimit,
  storageLimit,
} from '@gaskiya/shared';
import { Queue, type Job } from 'bullmq';
import type { z } from 'zod';
import type { OpsAuditQuery, OpsEnquiriesQuery, OpsFirmsQuery } from '@gaskiya/shared';
import { Errors } from '../common/http/app-error.js';
import { env } from '../config/env.js';
import { redisConnection } from '../jobs/jobs.module.js';
import { QUEUES } from '../jobs/queues.js';
import {
  COUNTED_EMAIL,
  COUNTED_EMAIL_DRIVER,
  EmailUsageService,
} from '../notifications/email-usage.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { redactError } from './redact.js';

/** Renewal-guard alerts in the firm's audit log (action names only are shown). */
const GUARD_ACTIONS = ['billing.double_renewal_stopped'];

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
  storageUsedBytes: true,
  isFoundingMember: true,
  closedAt: true,
  createdAt: true,
  subscription: { select: { interval: true } },
} satisfies Prisma.FirmSelect;

type FirmLite = Prisma.FirmGetPayload<{ select: typeof firmSelect }>;

const statusOf = (f: { closedAt: Date | null; subscriptionStatus: string }): OpsFirmStatus =>
  f.closedAt ? 'CLOSED' : (f.subscriptionStatus as OpsFirmStatus);

/** A month's worth of a plan: annual counts as a twelfth; founding firms pay half. */
function monthlyKobo(plan: string | null, interval: 'MONTHLY' | 'ANNUAL', founding: boolean) {
  const paid = PaidPlan.safeParse(plan);
  if (!paid.success) return 0;
  const price = planPriceKobo(paid.data, interval, founding);
  return interval === 'ANNUAL' ? Math.round(price / 12) : price;
}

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
  ) {
    const prefix = env().NODE_ENV === 'test' ? 'gaskiya-test' : 'gaskiya';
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
    const [byStatus, total, closed, subs, trials, inGrace, failedCheckouts, signups, email] =
      await Promise.all([
        this.db.firm.groupBy({ by: ['subscriptionStatus'], where: open, _count: { _all: true } }),
        this.db.firm.count({ where: { purgedAt: null } }),
        this.db.firm.count({ where: { purgedAt: null, closedAt: { not: null } } }),
        this.db.subscription.findMany({
          where: { firm: { ...open, subscriptionStatus: { in: ['ACTIVE', 'GRACE'] } } },
          select: {
            interval: true,
            firm: { select: { plan: true, isFoundingMember: true, subscriptionStatus: true } },
          },
        }),
        this.db.firm.findMany({
          where: {
            ...open,
            subscriptionStatus: 'TRIAL',
            trialEndsAt: { gte: now, lte: new Date(now.getTime() + 7 * 86400_000) },
          },
          select: { id: true, name: true, slug: true, trialEndsAt: true },
          orderBy: { trialEndsAt: 'asc' },
          take: 50,
        }),
        this.db.firm.count({ where: { ...open, subscriptionStatus: 'GRACE' } }),
        this.db.billingCheckout.count({
          where: { status: 'FAILED', createdAt: { gte: new Date(now.getTime() - 30 * 86400_000) } },
        }),
        this.db.firm.count({
          where: { purgedAt: null, createdAt: { gte: new Date(now.getTime() - 30 * 86400_000) } },
        }),
        this.emailUsage.today(now),
      ]);
    const count = (s: string) => byStatus.find((b) => b.subscriptionStatus === s)?._count._all ?? 0;
    let mrrKobo = 0;
    let atRiskKobo = 0;
    let enterprise = 0;
    for (const s of subs) {
      if (s.firm.plan === 'ENTERPRISE') {
        if (s.firm.subscriptionStatus === 'ACTIVE') enterprise++;
        continue;
      }
      const m = monthlyKobo(s.firm.plan, s.interval, s.firm.isFoundingMember);
      if (s.firm.subscriptionStatus === 'ACTIVE') mrrKobo += m;
      else atRiskKobo += m;
    }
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
      mrrKobo,
      atRiskKobo,
      enterprise,
      trialsEnding: trials.map((t) => ({ ...t, trialEndsAt: t.trialEndsAt.toISOString() })),
      failedPayments: { inGrace, failedCheckouts30d: failedCheckouts },
      signups30d: signups,
      email,
    };
  }

  // ───────────── Firms ─────────────

  async firms(query: z.output<typeof OpsFirmsQuery>): Promise<OpsFirmsPage> {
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
    const [total, firms] = await Promise.all([
      this.db.firm.count({ where }),
      this.db.firm.findMany({
        where,
        select: firmSelect,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * OPS_PAGE_SIZE,
        take: OPS_PAGE_SIZE,
      }),
    ]);
    return {
      firms: await this.rows(firms),
      total,
      page: query.page,
      pageSize: OPS_PAGE_SIZE,
    };
  }

  private async rows(firms: FirmLite[]): Promise<OpsFirmRow[]> {
    const ids = firms.map((f) => f.id);
    if (!ids.length) return [];
    const now = new Date();
    const [members, invites, activity] = await Promise.all([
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
        usedBytes: Number(f.storageUsedBytes),
        limitBytes: storageLimit(f.plan, f.subscriptionStatus),
      },
      founding: f.isFoundingMember,
      createdAt: f.createdAt.toISOString(),
      lastActivityAt:
        activity.find((a) => a.firmId === f.id)?._max.createdAt?.toISOString() ?? null,
    }));
  }

  async firm(id: string): Promise<OpsFirmDetail> {
    const f = await this.db.firm.findFirst({
      where: { id, purgedAt: null },
      select: {
        ...firmSelect,
        email: true,
        foundingMarkedAt: true,
        subscription: {
          select: {
            plan: true,
            interval: true,
            status: true,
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
    const [row] = await this.rows([f]);
    const [members, pendingInvites, payments, failed, alerts, everPaid] = await Promise.all([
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
        where: { firmId: id, action: { in: GUARD_ACTIONS } },
        select: { action: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.db.subscriptionPayment.count({ where: { firmId: id } }),
    ]);
    const roles = ['ADMIN', 'LAWYER', 'STAFF'] as const;
    const s = f.subscription;
    return {
      ...row!,
      firmEmail: f.email,
      signupType: f.signupType,
      foundingMarkedAt: f.foundingMarkedAt?.toISOString() ?? null,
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
      payments: payments.map((p) => ({
        ...p,
        paidAt: p.paidAt.toISOString(),
        amountKobo: Number(p.amountKobo),
      })),
      failedCheckouts: failed.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
      guardAlerts: alerts.map((a) => ({ action: a.action, at: a.createdAt.toISOString() })),
      canExtendTrial: canExtendTrial(f, everPaid > 0),
    };
  }

  // ───────────── Operations ─────────────

  async operations(now = new Date()): Promise<OpsOperations> {
    const today = lagosDateKey(now);
    const from = lagosInstant(addDays(today, -29));
    const [email, perDay, backups] = await Promise.all([
      this.emailUsage.today(now),
      this.db.$queryRaw<{ day: string; sent: bigint; failed: bigint }[]>`
        select to_char(created_at at time zone 'Africa/Lagos', 'YYYY-MM-DD') as day,
               count(*) filter (where driver = ${COUNTED_EMAIL_DRIVER} and status::text = any(${[...COUNTED_EMAIL]})) as sent,
               count(*) filter (where status = 'FAILED') as failed
        from notification_logs
        where channel = 'EMAIL' and created_at >= ${from}
        group by 1`,
      this.db.backupRun.findMany({ orderBy: { startedAt: 'desc' }, take: 14 }),
    ]);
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
    };
  }

  // ───────────── Enquiries and activity ─────────────

  async enquiries(query: z.output<typeof OpsEnquiriesQuery>): Promise<OpsEnquiry[]> {
    const rows = await this.db.enterpriseEnquiry.findMany({
      where:
        query.status === 'open'
          ? { handledAt: null }
          : query.status === 'handled'
            ? { handledAt: { not: null } }
            : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const firmIds = [...new Set(rows.map((r) => r.firmId).filter((v): v is string => !!v))];
    const firms = firmIds.length
      ? await this.db.firm.findMany({
          where: { id: { in: firmIds } },
          select: { id: true, slug: true },
        })
      : [];
    return rows.map((r) => ({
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
  }

  async activity(query: z.output<typeof OpsAuditQuery>): Promise<OpsAuditPage> {
    const take = 50;
    const rows = await this.db.operatorAuditLog.findMany({
      where: {
        ...(query.firmId ? { firmId: query.firmId } : {}),
        ...(query.before ? { id: { lt: query.before } } : {}),
      },
      orderBy: { id: 'desc' },
      take: take + 1,
    });
    const page = rows.slice(0, take);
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
      nextBefore: rows.length > take ? page[page.length - 1]!.id : null,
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
