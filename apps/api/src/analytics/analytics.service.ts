import { Injectable } from '@nestjs/common';
import {
  addDays,
  AgeBucket,
  type AnalyticsAccess,
  AnalyticsQuery,
  CASE_TYPE_LABEL,
  type CasesAnalytics,
  type HearingsAnalytics,
  lagosDateKey,
  lagosInstant,
  type MoneyAnalytics,
  monthsOf,
  type Period,
  previousRange,
  type WorkloadAnalytics,
} from '@gaskiya/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { activeBetween, lagosDays } from '../cases/cases.service.js';
import { currentMember } from '../common/context/current-member.js';
import { Errors } from '../common/http/app-error.js';
import { dateKey, dateValue } from '../hearings/hearing-view.js';
import { ageWhere, CASH_RECEIVED } from '../invoices/invoices.service.js';
import { OPEN_STATUSES } from '../invoices/invoice-view.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Query = z.output<typeof AnalyticsQuery>;
type Section = AnalyticsAccess['sections'][number];

const DAY_MS = 86_400_000;
/** Ranked lists longer than this fold their tail into "Other". */
const TOP_COURTS = 8;
const TOP_CLIENTS = 10;

const kobo = (v: bigint | number | null | undefined) => Number(v ?? 0);
const monthOfInstant = (d: Date) => lagosDateKey(d).slice(0, 7);
const monthOfDate = (d: Date) => dateKey(d).slice(0, 7);
const dateRange = (p: Period) => ({ gte: dateValue(p.from), lte: dateValue(p.to) });

/** Cases that count anywhere in Analytics: not in Trash. Admins only, so no assignment filter. */
const LIVE_CASE = { deletedAt: null } satisfies Prisma.CaseWhereInput;
/** Hearings that count: not cancelled, on a case that isn't in Trash. */
const LIVE_HEARING = { cancelledAt: null, case: LIVE_CASE } satisfies Prisma.HearingWhereInput;
/** Sent and not cancelled: what "billed" means. */
const ISSUED = { status: { notIn: ['DRAFT', 'CANCELLED'] } } satisfies Prisma.InvoiceWhereInput;

/**
 * Analytics (Pro plan; SPEC "Analytics", decided 29 Dec 2026). Every query goes through the
 * firm-scoped client (`prisma.db`), so firm_id comes from the request's membership. Admins see
 * every section; Staff with Billing access see Money only (route guards plus `sections()`).
 * Months are Lagos calendar months.
 */
@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The sections this person may see; refuses Lawyers and Staff without Billing access. */
  async sections(): Promise<Section[]> {
    const me = currentMember();
    if (me.isAdmin) return ['CASES', 'HEARINGS', 'WORKLOAD', 'MONEY'];
    if (me.role === 'STAFF') {
      const m = await this.prisma.db.membership.findFirstOrThrow({
        where: { id: me.membershipId },
        select: { billingAccess: true },
      });
      if (m.billingAccess) return ['MONEY'];
    }
    throw Errors.forbidden();
  }

  /** The period asked for, checked: it may not end after today (Lagos). */
  period(q: Query): { period: Period; previous: Period; today: string } {
    const today = lagosDateKey();
    if (q.to > today) throw Errors.validation({ to: ['Pick an end date up to today'] });
    const period = { from: q.from, to: q.to };
    return { period, previous: previousRange(period), today };
  }

  // ───────────── Cases ─────────────

  async cases(q: Query): Promise<CasesAnalytics> {
    const { period, previous } = this.period(q);
    const db = this.prisma.db;
    const opened = (p: Period) => ({
      ...LIVE_CASE,
      importId: null,
      createdAt: lagosDays(p.from, p.to),
    });
    const closed = (p: Period) => ({
      ...LIVE_CASE,
      status: 'CLOSED' as const,
      closedAt: lagosDays(p.from, p.to),
    });
    const active: Prisma.CaseWhereInput = {
      AND: [LIVE_CASE, activeBetween(period.from, period.to)],
    };
    const start = lagosInstant(period.from, '00:00');

    const [
      openedRows,
      previousOpened,
      closedRows,
      previousClosed,
      imported,
      openNow,
      openAtStart,
      byType,
      byCourt,
      byLawyer,
      unassigned,
    ] = await Promise.all([
      db.case.findMany({ where: opened(period), select: { createdAt: true } }),
      db.case.count({ where: opened(previous) }),
      db.case.findMany({
        where: closed(period),
        select: { createdAt: true, closedAt: true, closedAtEstimated: true, importId: true },
      }),
      db.case.count({ where: closed(previous) }),
      db.case.count({
        where: {
          ...LIVE_CASE,
          importId: { not: null },
          createdAt: lagosDays(period.from, period.to),
        },
      }),
      db.case.count({ where: { ...LIVE_CASE, status: { not: 'CLOSED' } } }),
      db.case.count({
        where: {
          ...LIVE_CASE,
          createdAt: { lt: start },
          OR: [{ closedAt: null }, { closedAt: { gte: start } }],
        },
      }),
      db.case.groupBy({ by: ['caseType'], where: active, _count: { _all: true } }),
      db.case.groupBy({ by: ['courtId'], where: active, _count: { _all: true } }),
      db.caseAssignment.groupBy({
        by: ['membershipId'],
        where: { case: active },
        _count: { _all: true },
      }),
      db.case.count({ where: { AND: [active, { assignments: { none: {} } }] } }),
    ]);

    const months = new Map(monthsOf(period).map((m) => [m, { month: m, opened: 0, closed: 0 }]));
    for (const c of openedRows) {
      const m = months.get(monthOfInstant(c.createdAt));
      if (m) m.opened++;
    }
    let days = 0;
    let basis = 0;
    for (const c of closedRows) {
      const m = months.get(monthOfInstant(c.closedAt!));
      if (m) m.closed++;
      // Imported cases have no real opening date; estimated closing dates aren't real either.
      if (!c.closedAtEstimated && !c.importId) {
        days += (c.closedAt!.getTime() - c.createdAt.getTime()) / DAY_MS;
        basis++;
      }
    }

    const [courts, people] = await Promise.all([
      this.courtNames(byCourt.map((r) => r.courtId)),
      this.memberNames(byLawyer.map((r) => r.membershipId)),
    ]);
    const courtRows = byCourt
      .map((r) => ({
        id: r.courtId,
        name: r.courtId ? (courts.get(r.courtId) ?? 'Court') : 'No court',
        count: r._count._all,
      }))
      .sort(byCount);
    const lawyerRows: { id: string | null; name: string; count: number }[] = byLawyer
      .map((r) => ({
        id: r.membershipId as string | null,
        name: people.get(r.membershipId) ?? 'Former member',
        count: r._count._all,
      }))
      .sort(byCount);
    if (unassigned) lawyerRows.push({ id: null, name: 'Not assigned', count: unassigned });

    return {
      period,
      previous,
      months: [...months.values()],
      opened: openedRows.length,
      previousOpened,
      closed: closedRows.length,
      previousClosed,
      closedEstimated: closedRows.filter((c) => c.closedAtEstimated).length,
      imported,
      openNow,
      openAtStart,
      averageDaysToClose: basis ? Math.round((days / basis) * 10) / 10 : null,
      averageBasis: basis,
      byType: byType
        .map((r) => ({ id: r.caseType, name: CASE_TYPE_LABEL[r.caseType], count: r._count._all }))
        .sort(byCount),
      byCourt: foldTail(courtRows, TOP_COURTS, 'Other courts'),
      byLawyer: lawyerRows,
    };
  }

  // ───────────── Hearings ─────────────

  async hearings(q: Query): Promise<HearingsAnalytics> {
    const { period, previous, today } = this.period(q);
    const db = this.prisma.db;
    const inPeriod = (p: Period): Prisma.HearingWhereInput => ({
      ...LIVE_HEARING,
      date: dateRange(p),
    });
    const recorded = { outcomeRecordedAt: { not: null } } satisfies Prisma.HearingWhereInput;
    const adjourned = {
      ...recorded,
      adjournmentReason: { not: null },
    } satisfies Prisma.HearingWhereInput;
    const perDay = (extra: Prisma.HearingWhereInput) =>
      db.hearing.groupBy({
        by: ['date'],
        where: { AND: [inPeriod(period), extra] },
        _count: { _all: true },
      });

    const [
      all,
      withOutcome,
      adjournedDays,
      prevAll,
      prevOutcome,
      prevAdjourned,
      missingNow,
      next30Days,
      byCase,
    ] = await Promise.all([
      perDay({}),
      perDay(recorded),
      perDay(adjourned),
      db.hearing.count({ where: inPeriod(previous) }),
      db.hearing.count({ where: { AND: [inPeriod(previous), recorded] } }),
      db.hearing.count({ where: { AND: [inPeriod(previous), adjourned] } }),
      // Same rule as the hearings list's "Outcome missing".
      db.hearing.count({
        where: { ...LIVE_HEARING, date: { lt: dateValue(today) }, outcomeRecordedAt: null },
      }),
      db.hearing.count({
        where: {
          ...LIVE_HEARING,
          date: { gte: dateValue(today), lte: dateValue(addDays(today, 29)) },
        },
      }),
      db.hearing.groupBy({ by: ['caseId'], where: inPeriod(period), _count: { _all: true } }),
    ]);

    const months = new Map(
      monthsOf(period).map((m) => [m, { month: m, hearings: 0, withOutcome: 0, adjourned: 0 }]),
    );
    const add = (
      rows: { date: Date; _count: { _all: number } }[],
      key: 'hearings' | 'withOutcome' | 'adjourned',
    ) => {
      let total = 0;
      for (const r of rows) {
        const m = months.get(monthOfDate(r.date));
        if (m) m[key] += r._count._all;
        total += r._count._all;
      }
      return total;
    };

    // Courts: each hearing counts for its case's court.
    const cases = await db.case.findMany({
      where: { id: { in: byCase.map((r) => r.caseId) } },
      select: { id: true, courtId: true },
    });
    const courtOf = new Map(cases.map((c) => [c.id, c.courtId]));
    const perCourt = new Map<string | null, number>();
    for (const r of byCase) {
      const court = courtOf.get(r.caseId) ?? null;
      perCourt.set(court, (perCourt.get(court) ?? 0) + r._count._all);
    }
    const names = await this.courtNames([...perCourt.keys()]);

    return {
      period,
      previous,
      hearings: add(all, 'hearings'),
      withOutcome: add(withOutcome, 'withOutcome'),
      adjourned: add(adjournedDays, 'adjourned'),
      months: [...months.values()],
      previousHearings: prevAll,
      previousWithOutcome: prevOutcome,
      previousAdjourned: prevAdjourned,
      missingNow,
      next30Days,
      busiestCourts: [...perCourt.entries()]
        .map(([id, count]) => ({ id, name: id ? (names.get(id) ?? 'Court') : 'No court', count }))
        .sort(byCount)
        .slice(0, TOP_COURTS),
    };
  }

  // ───────────── Workload (today) ─────────────

  async workload(): Promise<WorkloadAnalytics> {
    const today = lagosDateKey();
    const db = this.prisma.db;
    const open = {
      ...LIVE_CASE,
      status: { not: 'CLOSED' as const },
    } satisfies Prisma.CaseWhereInput;
    const [openByMember, unassignedOpen, coming, missing, lawyers] = await Promise.all([
      db.caseAssignment.groupBy({
        by: ['membershipId'],
        where: { case: open },
        _count: { _all: true },
      }),
      db.case.count({ where: { ...open, assignments: { none: {} } } }),
      db.hearing.findMany({
        where: {
          ...LIVE_HEARING,
          date: { gte: dateValue(today), lte: dateValue(addDays(today, 29)) },
        },
        select: { caseId: true },
      }),
      db.hearing.findMany({
        where: { ...LIVE_HEARING, date: { lt: dateValue(today) }, outcomeRecordedAt: null },
        select: { caseId: true },
      }),
      // Every active Lawyer appears, even with nothing assigned.
      db.membership.findMany({ where: { status: 'ACTIVE', role: 'LAWYER' }, select: { id: true } }),
    ]);

    const caseIds = [...new Set([...coming, ...missing].map((h) => h.caseId))];
    const assigned = caseIds.length
      ? await db.caseAssignment.findMany({
          where: { caseId: { in: caseIds } },
          select: { caseId: true, membershipId: true },
        })
      : [];
    const team = new Map<string, string[]>();
    for (const a of assigned) team.set(a.caseId, [...(team.get(a.caseId) ?? []), a.membershipId]);

    const rows = new Map<
      string | null,
      { openCases: number; hearingsNext30Days: number; missingOutcomes: number }
    >();
    const row = (id: string | null) => {
      let r = rows.get(id);
      if (!r) rows.set(id, (r = { openCases: 0, hearingsNext30Days: 0, missingOutcomes: 0 }));
      return r;
    };
    for (const l of lawyers) row(l.id);
    for (const r of openByMember) row(r.membershipId).openCases = r._count._all;
    if (unassignedOpen) row(null).openCases = unassignedOpen;
    const tally = (list: { caseId: string }[], key: 'hearingsNext30Days' | 'missingOutcomes') => {
      for (const h of list) {
        const people = team.get(h.caseId);
        if (!people?.length) row(null)[key]++;
        else for (const p of people) row(p)[key]++;
      }
    };
    tally(coming, 'hearingsNext30Days');
    tally(missing, 'missingOutcomes');

    const names = await this.memberNames([...rows.keys()].filter((k): k is string => !!k));
    const out = [...rows.entries()]
      .map(([id, r]) => ({
        id,
        name: id ? (names.get(id) ?? 'Former member') : 'Not assigned',
        ...r,
      }))
      .sort((a, b) =>
        a.id === null
          ? 1
          : b.id === null
            ? -1
            : b.openCases - a.openCases || a.name.localeCompare(b.name),
      );
    return { asOf: today, rows: out };
  }

  // ───────────── Money ─────────────

  async money(q: Query): Promise<MoneyAnalytics> {
    await this.sections().then((s) => {
      if (!s.includes('MONEY')) throw Errors.forbidden();
    });
    const { period, previous, today } = this.period(q);
    const db = this.prisma.db;
    // Admins and Staff with Billing access both see every sent invoice; drafts never count.
    const base = { deletedAt: null } satisfies Prisma.InvoiceWhereInput;
    const issued = (p: Period): Prisma.InvoiceWhereInput => ({
      ...base,
      ...ISSUED,
      issueDate: dateRange(p),
    });
    const cash = (p: Period): Prisma.PaymentWhereInput => ({
      reversedAt: null,
      paidOn: dateRange(p),
      invoice: base,
    });
    const openInvoices = {
      ...base,
      status: { in: OPEN_STATUSES },
    } satisfies Prisma.InvoiceWhereInput;

    const [billedDays, prevBilled, payDays, prevReceived, outstanding, overdueCount, ageing, top] =
      await Promise.all([
        db.invoice.groupBy({
          by: ['issueDate'],
          where: issued(period),
          _sum: { totalKobo: true, vatKobo: true, amountPaidKobo: true },
          _count: { _all: true },
        }),
        db.invoice.aggregate({ where: issued(previous), _sum: { totalKobo: true } }),
        db.payment.groupBy({
          by: ['paidOn', 'method'],
          where: cash(period),
          _sum: { amountKobo: true },
        }),
        db.payment.aggregate({
          where: { ...cash(previous), ...CASH_RECEIVED },
          _sum: { amountKobo: true },
        }),
        db.invoice.aggregate({
          where: openInvoices,
          _sum: { totalKobo: true, amountPaidKobo: true },
          _count: { _all: true },
        }),
        db.invoice.count({ where: { ...openInvoices, dueDate: { lt: dateValue(today) } } }),
        Promise.all(
          AgeBucket.options.map(async (bucket) => {
            const a = await db.invoice.aggregate({
              where: { AND: [base, ageWhere(bucket, today)] },
              _sum: { totalKobo: true, amountPaidKobo: true },
              _count: { _all: true },
            });
            return {
              bucket,
              kobo: kobo(a._sum.totalKobo) - kobo(a._sum.amountPaidKobo),
              count: a._count._all,
            };
          }),
        ),
        db.invoice.groupBy({
          by: ['clientId'],
          where: issued(period),
          _sum: { totalKobo: true },
          orderBy: { _sum: { totalKobo: 'desc' } },
          take: TOP_CLIENTS,
        }),
      ]);

    const months = new Map(
      monthsOf(period).map((m) => [
        m,
        { month: m, billedKobo: 0, receivedKobo: 0, withheldKobo: 0 },
      ]),
    );
    let billed = 0;
    let vat = 0;
    let settled = 0;
    let count = 0;
    for (const d of billedDays) {
      const m = months.get(monthOfDate(d.issueDate));
      const total = kobo(d._sum.totalKobo);
      if (m) m.billedKobo += total;
      billed += total;
      vat += kobo(d._sum.vatKobo);
      // Cash + withholding tax recorded so far against these invoices (part of the total).
      settled += kobo(d._sum.amountPaidKobo);
      count += d._count._all;
    }
    let received = 0;
    let withheld = 0;
    for (const p of payDays) {
      const m = months.get(monthOfDate(p.paidOn));
      const amount = kobo(p._sum.amountKobo);
      if (p.method === 'WITHHOLDING_TAX') {
        withheld += amount;
        if (m) m.withheldKobo += amount;
      } else {
        received += amount;
        if (m) m.receivedKobo += amount;
      }
    }

    const ids = top.map((t) => t.clientId);
    const [clients, owed] = ids.length
      ? await Promise.all([
          db.client.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
          db.invoice.groupBy({
            by: ['clientId'],
            where: { ...openInvoices, clientId: { in: ids } },
            _sum: { totalKobo: true, amountPaidKobo: true },
          }),
        ])
      : [[], []];
    const nameOf = new Map(clients.map((c) => [c.id, c.name]));
    const owedBy = new Map(
      owed.map((o) => [o.clientId, kobo(o._sum.totalKobo) - kobo(o._sum.amountPaidKobo)]),
    );

    return {
      period,
      previous,
      months: [...months.values()],
      billedKobo: billed,
      billedVatKobo: vat,
      invoicesIssued: count,
      previousBilledKobo: kobo(prevBilled._sum.totalKobo),
      receivedKobo: received,
      withheldKobo: withheld,
      previousReceivedKobo: kobo(prevReceived._sum.amountKobo),
      outstandingKobo: kobo(outstanding._sum.totalKobo) - kobo(outstanding._sum.amountPaidKobo),
      outstandingCount: outstanding._count._all,
      overdueCount,
      settledKobo: Math.min(settled, billed),
      ageing,
      topClients: top.map((t) => ({
        id: t.clientId,
        name: nameOf.get(t.clientId) ?? 'Client',
        billedKobo: kobo(t._sum.totalKobo),
        outstandingKobo: owedBy.get(t.clientId) ?? 0,
      })),
    };
  }

  // ───────────── helpers ─────────────

  /** Court names (Court is shared reference data). */
  private async courtNames(ids: (string | null)[]): Promise<Map<string, string>> {
    const wanted = ids.filter((i): i is string => !!i);
    if (!wanted.length) return new Map();
    const rows = await this.prisma.db.court.findMany({
      where: { id: { in: wanted } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((c) => [c.id, c.name]));
  }

  /** Member names, from the firm's own memberships. */
  private async memberNames(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.db.membership.findMany({
      where: { id: { in: ids } },
      select: { id: true, user: { select: { fullName: true } } },
    });
    return new Map(rows.map((m) => [m.id, m.user.fullName]));
  }
}

const byCount = (a: { count: number; name: string }, b: { count: number; name: string }) =>
  b.count - a.count || a.name.localeCompare(b.name);

/** The first `n` rows, then one "Other …" row (id "OTHER") adding up the rest. */
function foldTail<T extends { id: string | null; name: string; count: number }>(
  rows: T[],
  n: number,
  label: string,
): { id: string | null; name: string; count: number }[] {
  if (rows.length <= n) return rows;
  const rest = rows.slice(n - 1);
  return [
    ...rows.slice(0, n - 1),
    { id: 'OTHER', name: label, count: rest.reduce((s, r) => s + r.count, 0) },
  ];
}
