import { Injectable } from '@nestjs/common';
import {
  packPriceKobo,
  addDays,
  foundingTier,
  lagosDateKey,
  lagosInstant,
  PaidPlan,
  planPriceKobo,
  type PriceTier,
} from '@gaskiya/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { countingPacks } from '../documents/storage-limits.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Db = Pick<
  PrismaClient,
  | 'firm'
  | 'subscription'
  | 'subscriptionPayment'
  | 'storagePack'
  | 'auditLog'
  | 'metricSnapshot'
  | '$queryRaw'
>;

/** Platform state at one moment: the KPI tiles that aren't windows. */
export interface PlatformState {
  totalFirms: number;
  trials: number;
  paying: number;
  mrrKobo: number;
  atRiskKobo: number | null;
}

/** One Lagos day's events. */
export interface DayCounts {
  signups: number;
  conversions: number;
  cancellations: number;
}

/**
 * A month's worth of a plan: annual counts as a twelfth; founding firms at their tier (50% or 25%
 * off). Enterprise is 0.
 */
export function monthlyKobo(plan: string | null, interval: 'MONTHLY' | 'ANNUAL', tier: PriceTier) {
  const paid = PaidPlan.safeParse(plan);
  if (!paid.success) return 0;
  const price = planPriceKobo(paid.data, interval, tier);
  return interval === 'ANNUAL' ? Math.round(price / 12) : price;
}

/** A firm's founding fields, as the firms table has them. */
export interface FoundingFields {
  isFoundingMember: boolean;
  foundingDiscountStartedAt: Date | null;
  foundingStepDownAt: Date | null;
}

/**
 * The tier a firm pays at now: of the period it's paying for, or of a monthly period starting now
 * when it isn't paying (a marked founding firm that hasn't paid yet is at 50%).
 */
export function tierNow(
  f: FoundingFields,
  sub: {
    currentPeriodStart: Date | null;
    currentPeriodEnd: Date | null;
    interval: 'MONTHLY' | 'ANNUAL';
  } | null,
  now = new Date(),
): PriceTier {
  const d = {
    founding: f.isFoundingMember,
    startedAt: f.foundingDiscountStartedAt,
    stepDownAt: f.foundingStepDownAt,
  };
  if (sub?.currentPeriodStart && sub.currentPeriodEnd && sub.currentPeriodEnd > now)
    return foundingTier(d, sub.currentPeriodStart, sub.interval);
  return foundingTier(d, now, 'MONTHLY');
}

const startOf = (dateKey: string) => lagosInstant(dateKey, '00:00');

/**
 * Whole-platform figures for the operator console (decided 29 Dec 2026): live, per day, and the
 * nightly `MetricSnapshot`. Lives outside the ops module so the public API's job worker writes
 * the snapshots (the console's API doesn't need to run jobs). Counts and money only.
 */
@Injectable()
export class MetricsService {
  constructor(private readonly prisma: PrismaService) {}

  private get db(): Db {
    return this.prisma.unscoped;
  }

  /**
   * Right now. Paying = ACTIVE; MRR from ACTIVE, at risk from GRACE; Enterprise excluded.
   * Storage packs that renew (ACTIVE, at a firm that isn't closed) are in MRR and in packMrrKobo.
   */
  async current(): Promise<
    PlatformState & { atRiskKobo: number; enterprise: number; packMrrKobo: number }
  > {
    const open = { purgedAt: null, closedAt: null };
    const [totalFirms, trials, paying, subs] = await Promise.all([
      this.db.firm.count({ where: { purgedAt: null } }),
      this.db.firm.count({ where: { ...open, subscriptionStatus: 'TRIAL' } }),
      this.db.firm.count({ where: { ...open, subscriptionStatus: 'ACTIVE' } }),
      this.db.subscription.findMany({
        where: { firm: { ...open, subscriptionStatus: { in: ['ACTIVE', 'GRACE'] } } },
        select: {
          interval: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          firm: {
            select: {
              plan: true,
              isFoundingMember: true,
              foundingDiscountStartedAt: true,
              foundingStepDownAt: true,
              subscriptionStatus: true,
            },
          },
        },
      }),
    ]);
    let mrrKobo = 0;
    let atRiskKobo = 0;
    let enterprise = 0;
    for (const s of subs) {
      if (s.firm.plan === 'ENTERPRISE') {
        if (s.firm.subscriptionStatus === 'ACTIVE') enterprise++;
        continue;
      }
      // Each firm at the tier of the period it's paying for now.
      const m = monthlyKobo(s.firm.plan, s.interval, tierNow(s.firm, s));
      if (s.firm.subscriptionStatus === 'ACTIVE') mrrKobo += m;
      else atRiskKobo += m;
    }
    const packs = await this.db.storagePack.findMany({
      where: { firm: open, ...countingPacks(), status: 'ACTIVE' },
      select: { size: true, interval: true },
    });
    const packMrrKobo = packs.reduce(
      (n, p) =>
        n +
        (p.interval === 'ANNUAL'
          ? Math.round(packPriceKobo(p.size, p.interval) / 12)
          : packPriceKobo(p.size, p.interval)),
      0,
    );
    mrrKobo += packMrrKobo;
    return { totalFirms, trials, paying, mrrKobo, atRiskKobo, enterprise, packMrrKobo };
  }

  /**
   * Events between two Lagos dates (from included, to excluded). Exact, from records:
   * sign-ups = firms created; conversions = a firm's first subscription payment;
   * cancellations = "billing.cancelled" in a firm's audit log.
   */
  async counts(fromKey: string, toKey: string): Promise<DayCounts> {
    const from = startOf(fromKey);
    const to = startOf(toKey);
    const [signups, conv, cancellations] = await Promise.all([
      this.db.firm.count({ where: { createdAt: { gte: from, lt: to } } }),
      this.db.$queryRaw<{ n: bigint }[]>`
        select count(*) as n from (
          select min(paid_at) as first from subscription_payments
          where kind in ('NEW_PLAN', 'UPGRADE', 'RENEWAL') group by firm_id
        ) t where first >= ${from} and first < ${to}`,
      this.db.auditLog.count({
        where: { action: 'billing.cancelled', createdAt: { gte: from, lt: to } },
      }),
    ]);
    return { signups, conversions: Number(conv[0]?.n ?? 0), cancellations };
  }

  /**
   * The nightly job (00:15 Lagos): yesterday's row, from the state at the end of it. Upsert by
   * date, so a retry or a second run writes the same row.
   */
  async snapshot(now = new Date()): Promise<string> {
    const day = addDays(lagosDateKey(now), -1);
    const [state, counts] = await Promise.all([this.current(), this.counts(day, addDays(day, 1))]);
    const data = {
      totalFirms: state.totalFirms,
      trials: state.trials,
      paying: state.paying,
      mrrKobo: BigInt(state.mrrKobo),
      atRiskKobo: BigInt(state.atRiskKobo),
      ...counts,
      estimated: false,
    };
    await this.db.metricSnapshot.upsert({
      where: { date: day },
      create: { date: day, ...data },
      update: data,
    });
    return day;
  }

  /**
   * Fills days with no snapshot, `days` back from yesterday, from existing records. Events are
   * exact; state is estimated from subscription payments (a payment covers a month or a year from
   * when it was made) and each firm's current trial end and founding flag. At-risk MRR can't be
   * rebuilt, so it's left empty. Never overwrites a day that has a row.
   */
  async backfill(days: number, now = new Date()): Promise<string[]> {
    const yesterday = addDays(lagosDateKey(now), -1);
    const first = addDays(yesterday, -(days - 1));
    const have = new Set(
      (
        await this.db.metricSnapshot.findMany({
          where: { date: { gte: first, lte: yesterday } },
          select: { date: true },
        })
      ).map((r) => r.date),
    );
    const missing: string[] = [];
    for (let d = first; d <= yesterday; d = addDays(d, 1)) if (!have.has(d)) missing.push(d);
    if (!missing.length) return [];

    const [firms, payments] = await Promise.all([
      this.db.firm.findMany({
        select: {
          id: true,
          createdAt: true,
          closedAt: true,
          purgedAt: true,
          trialEndsAt: true,
          isFoundingMember: true,
          foundingDiscountStartedAt: true,
          foundingStepDownAt: true,
        },
      }),
      // Plan payments only: a storage pack payment says nothing about the plan.
      this.db.subscriptionPayment.findMany({
        where: { kind: { in: ['NEW_PLAN', 'UPGRADE', 'RENEWAL'] } },
        select: { firmId: true, plan: true, interval: true, paidAt: true },
        orderBy: { paidAt: 'asc' },
      }),
    ]);
    const byFirm = new Map<string, typeof payments>();
    for (const p of payments) byFirm.set(p.firmId, [...(byFirm.get(p.firmId) ?? []), p]);

    for (const day of missing) {
      const end = startOf(addDays(day, 1));
      let totalFirms = 0;
      let trials = 0;
      let paying = 0;
      let mrrKobo = 0;
      for (const f of firms) {
        if (f.createdAt >= end) continue;
        if (!f.purgedAt || f.purgedAt >= end) totalFirms++;
        if (f.closedAt && f.closedAt < end) continue;
        const paid = (byFirm.get(f.id) ?? []).filter((p) => p.paidAt < end);
        const last = paid.at(-1);
        if (last) {
          const until = new Date(last.paidAt);
          if (last.interval === 'ANNUAL') until.setUTCFullYear(until.getUTCFullYear() + 1);
          else until.setUTCMonth(until.getUTCMonth() + 1);
          if (until >= end) {
            paying++;
            const tier = foundingTier(
              {
                founding: f.isFoundingMember,
                startedAt: f.foundingDiscountStartedAt,
                stepDownAt: f.foundingStepDownAt,
              },
              last.paidAt,
              last.interval,
            );
            mrrKobo += monthlyKobo(last.plan, last.interval, tier);
          }
        } else if (f.trialEndsAt >= end) {
          trials++;
        }
      }
      const counts = await this.counts(day, addDays(day, 1));
      // update: {} keeps a row the nightly job wrote meanwhile.
      await this.db.metricSnapshot.upsert({
        where: { date: day },
        update: {},
        create: {
          date: day,
          totalFirms,
          trials,
          paying,
          mrrKobo: BigInt(mrrKobo),
          atRiskKobo: null,
          ...counts,
          estimated: true,
        },
      });
    }
    return missing;
  }
}
