import { Injectable } from '@nestjs/common';
import {
  addDays,
  type CaseCounts,
  type CaseDetail,
  type CaseStatus,
  type CasesResponse,
  cleanUp,
  CasesQuery,
  CreateCaseBody,
  lagosInstant,
  PAGE_SIZE,
  planHas,
  UpdateCaseBody,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { auditFirm, changedFields } from '../audit/audit.js';
import { type CurrentMember, currentMember } from '../common/context/current-member.js';
import { planRequired } from '../common/auth/plan.guard.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { lockFirm, type ScopedTx } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { startOfLagosToday, visibleCases } from './case-access.js';
import { visibleJudges } from './courts.service.js';
import { caseSummarySelect, personRef, personSelect, toCaseSummary } from './case-summary.js';

type CreateInput = z.output<typeof CreateCaseBody>;
type UpdateInput = z.output<typeof UpdateCaseBody>;
type ListQuery = z.output<typeof CasesQuery>;

const fieldError = (field: string, message: string) =>
  new AppError('VALIDATION', 400, 'Some fields need attention.', { [field]: [message] });

const SUIT_TAKEN = 'Another case in this firm already has this suit number.';
const SUIT_IN_TRASH =
  'A case in trash has this suit number. An Admin can restore it from Trash instead.';
/** For someone who can't see the case that has it: says no more than it must. */
const SUIT_ASK_ADMIN = 'This suit number is already in use in your firm. Ask an Admin to check.';

/**
 * Cases (SPEC "Cases"). Every read goes through `visibleCases`, so Lawyers and Staff only ever
 * reach cases they are assigned to; anything else answers 404 as if it did not exist.
 */
@Injectable()
export class CasesService {
  constructor(private readonly prisma: PrismaService) {}

  /** The cases list's filter, case access included; exports use the same one. */
  listWhere(
    query: Pick<ListQuery, 'status' | 'courtId' | 'clientId' | 'assigneeId' | 'q'> &
      Partial<ListQuery>,
  ): Prisma.CaseWhereInput {
    const me = currentMember();
    return {
      AND: [
        visibleCases(me),
        query.status ? { status: query.status } : {},
        query.open ? { status: { not: 'CLOSED' } } : {},
        query.caseType ? { caseType: query.caseType } : {},
        query.courtId ? { courtId: query.courtId } : {},
        query.clientId ? { clientId: query.clientId } : {},
        query.assigneeId ? { assignments: { some: { membershipId: query.assigneeId } } } : {},
        query.unassigned ? { assignments: { none: {} } } : {},
        // Analytics' click-throughs. Lagos calendar dates, both ends included.
        query.openedFrom || query.openedTo
          ? { importId: null, createdAt: lagosDays(query.openedFrom, query.openedTo) }
          : {},
        query.closedFrom || query.closedTo
          ? { status: 'CLOSED', closedAt: lagosDays(query.closedFrom, query.closedTo) }
          : {},
        query.activeFrom || query.activeTo ? activeBetween(query.activeFrom, query.activeTo) : {},
        query.q ? searchWhere(query.q) : {},
      ],
    };
  }

  async list(query: ListQuery): Promise<CasesResponse> {
    const where = this.listWhere(query);
    const skip = (query.page - 1) * PAGE_SIZE;
    const now = new Date();

    if (query.sort === 'needs-date') return this.needsDate(where, query.page, now);

    if (query.sort === 'recent') {
      const rows = await this.prisma.db.case.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        skip,
        take: PAGE_SIZE + 1,
        select: caseSummarySelect(now),
      });
      return {
        cases: rows.slice(0, PAGE_SIZE).map(toCaseSummary),
        page: query.page,
        hasMore: rows.length > PAGE_SIZE,
      };
    }

    // Next hearing first: Prisma can't order by a related row's minimum, so rank the (light) id
    // list here, then load the page. Fine for a firm's caseload; see LATER.md for the column.
    const order = await this.prisma.db.case.findMany({
      where,
      select: {
        id: true,
        updatedAt: true,
        hearings: {
          where: {
            startsAt: { gte: startOfLagosToday(now) },
            outcomeRecordedAt: null,
            cancelledAt: null,
          },
          orderBy: { startsAt: 'asc' },
          take: 1,
          select: { startsAt: true },
        },
      },
    });
    order.sort((a, b) => {
      const ha = a.hearings[0]?.startsAt.getTime() ?? Infinity;
      const hb = b.hearings[0]?.startsAt.getTime() ?? Infinity;
      if (ha !== hb) return ha - hb;
      return b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id);
    });
    const ids = order.slice(skip, skip + PAGE_SIZE).map((c) => c.id);
    const rows = await this.prisma.db.case.findMany({
      where: { id: { in: ids } },
      select: caseSummarySelect(now),
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      cases: ids.flatMap((id) => (byId.has(id) ? [toCaseSummary(byId.get(id)!)] : [])),
      page: query.page,
      hasMore: order.length > skip + PAGE_SIZE,
    };
  }

  /**
   * Open cases (active, adjourned, pending) with no hearing from today on: the dashboard's
   * "Needs a date". Longest waiting first: by the last hearing's date, or when the case was added
   * if it never had one.
   */
  /** The dashboard's counts (30 Dec 2026), with the same filter as the list they stand for. */
  async counts(): Promise<CaseCounts> {
    const now = new Date();
    const where = this.listWhere(CasesQuery.parse({ sort: 'needs-date' }));
    return {
      needsDate: await this.prisma.db.case.count({ where: needsDateWhere(where, now) }),
    };
  }

  private async needsDate(
    where: Prisma.CaseWhereInput,
    page: number,
    now: Date,
  ): Promise<CasesResponse> {
    const today = startOfLagosToday(now);
    const order = await this.prisma.db.case.findMany({
      where: needsDateWhere(where, now),
      select: {
        id: true,
        createdAt: true,
        hearings: {
          where: { startsAt: { lt: today }, cancelledAt: null },
          orderBy: { startsAt: 'desc' },
          take: 1,
          select: { startsAt: true },
        },
      },
    });
    const since = (c: (typeof order)[number]) => (c.hearings[0]?.startsAt ?? c.createdAt).getTime();
    order.sort((a, b) => since(a) - since(b) || a.id.localeCompare(b.id));
    const skip = (page - 1) * PAGE_SIZE;
    const slice = order.slice(skip, skip + PAGE_SIZE);
    const rows = await this.prisma.db.case.findMany({
      where: { id: { in: slice.map((c) => c.id) } },
      select: caseSummarySelect(now),
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      cases: slice.flatMap((c) =>
        byId.has(c.id)
          ? [
              {
                ...toCaseSummary(byId.get(c.id)!),
                lastHearingAt: c.hearings[0]?.startsAt.toISOString() ?? null,
              },
            ]
          : [],
      ),
      page,
      hasMore: order.length > skip + PAGE_SIZE,
    };
  }

  async get(id: string): Promise<CaseDetail> {
    const me = currentMember();
    const c = await this.prisma.db.case.findFirst({
      where: { id, ...visibleCases(me) },
      select: {
        ...caseSummarySelect(),
        caseTypeDetail: true,
        createdAt: true,
        createdById: true,
        court: { select: { id: true, state: true, courtType: true, division: true, name: true } },
        judge: { select: { id: true, name: true } },
        parties: { orderBy: { createdAt: 'asc' }, select: { id: true, name: true, role: true } },
      },
    });
    if (!c) throw Errors.notFound();
    const creator = c.createdById
      ? await this.prisma.db.membership.findFirst({
          where: { userId: c.createdById },
          select: personSelect,
        })
      : null;
    const summary = toCaseSummary({
      ...c,
      court: c.court && { id: c.court.id, name: c.court.name },
    });
    return {
      ...summary,
      caseTypeDetail: c.caseTypeDetail,
      court: c.court,
      judge: c.judge,
      parties: c.parties,
      createdAt: c.createdAt.toISOString(),
      createdByName: creator ? personRef(creator).name : null,
    };
  }

  async create(body: CreateInput): Promise<CaseDetail> {
    const me = currentMember();
    const assignees = new Set(body.assigneeIds);
    // Decision 2: a Lawyer or Staff member who creates a case is always on it.
    if (!me.isAdmin) assignees.add(me.membershipId);
    if (me.role === 'STAFF' && [...assignees].some((id) => id !== me.membershipId))
      throw Errors.forbidden();

    const id = await this.write(me, async (tx) => {
      await this.checkRefs(tx, me, body);
      await this.checkAssignees(tx, me, [...assignees]);
      await this.checkSuitNumber(tx, me, body.suitNumber, null);
      const row = await tx.case.create({
        data: {
          ...caseData(body),
          // Added already closed: the real closing date isn't known.
          ...(body.status === 'CLOSED' ? { closedAt: new Date(), closedAtEstimated: true } : {}),
          firmId: me.firmId,
          createdById: me.userId,
        },
        select: { id: true },
      });
      await this.writeParties(tx, me, row.id, body.parties);
      await auditFirm(tx, {
        action: 'case.created',
        entity: 'case',
        entityId: row.id,
        changes: { status: body.status, assignees: assignees.size },
      });
      if (assignees.size)
        await tx.caseAssignment.createMany({
          data: [...assignees].map((membershipId) => ({
            firmId: me.firmId,
            caseId: row.id,
            membershipId,
            assignedById: me.userId,
          })),
        });
      return row.id;
    });
    return this.get(id);
  }

  async update(id: string, body: UpdateInput): Promise<CaseDetail> {
    const me = currentMember();
    await this.write(me, async (tx) => {
      await this.findVisible(tx, me, id);
      await this.checkRefs(tx, me, body);
      await this.checkSuitNumber(tx, me, body.suitNumber, id);
      const before = await tx.case.findUniqueOrThrow({
        where: { id },
        include: { parties: { select: { name: true, role: true } } },
      });
      const data = caseData(body);
      await tx.case.update({
        where: { id },
        data: { ...data, ...closingChange(before.status, data.status) },
      });
      await tx.caseParty.deleteMany({ where: { caseId: id } });
      await this.writeParties(tx, me, id, body.parties);
      const fields = changedFields(before, data).filter((f) => f !== 'suitNumberNorm');
      const key = (ps: { name: string; role: string }[]) =>
        ps
          .map((p) => `${p.role}:${p.name}`)
          .sort()
          .join('\n');
      if (key(before.parties) !== key(body.parties)) fields.push('parties');
      if (fields.length)
        await auditFirm(tx, {
          action: 'case.updated',
          entity: 'case',
          entityId: id,
          changes: {
            fields,
            ...(before.status !== data.status
              ? { status: { from: before.status, to: data.status } }
              : {}),
          },
        });
    });
    return this.get(id);
  }

  /** Admins and Lawyers (route guard); Firm plan and up, or the trial. */
  async setAssignees(id: string, membershipIds: string[]): Promise<void> {
    const me = currentMember();
    await this.write(me, async (tx) => {
      await this.findVisible(tx, me, id);
      await this.checkAssignees(tx, me, membershipIds);
      const current = await tx.caseAssignment.findMany({
        where: { caseId: id },
        select: { membershipId: true },
      });
      const had = new Set(current.map((a) => a.membershipId));
      const added = membershipIds.filter((m) => !had.has(m));
      const removed = [...had].filter((m) => !membershipIds.includes(m));
      if (added.length || removed.length)
        await auditFirm(tx, {
          action: 'case.assignees_changed',
          entity: 'case',
          entityId: id,
          changes: { added, removed },
        });
      await tx.caseAssignment.deleteMany({
        where: { caseId: id, membershipId: { notIn: membershipIds } },
      });
      await tx.caseAssignment.createMany({
        data: membershipIds.map((membershipId) => ({
          firmId: me.firmId,
          caseId: id,
          membershipId,
          assignedById: me.userId,
        })),
        skipDuplicates: true,
      });
    });
  }

  /** Admin only (route guard). */
  async trash(id: string): Promise<void> {
    const me = currentMember();
    await this.prisma.db.$transaction(async (tx) => {
      const { count } = await tx.case.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt: new Date(), deletedById: me.userId },
      });
      if (!count) throw Errors.notFound();
      await auditFirm(tx, { action: 'case.trashed', entity: 'case', entityId: id });
    });
  }

  // ───────────── helpers ─────────────

  /** Case writes take the firm lock: suit-number checks, client trashing and seat changes can't interleave. */
  private async write<T>(me: CurrentMember, fn: (tx: ScopedTx) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.db.$transaction(async (tx) => {
        await lockFirm(tx, me.firmId);
        return fn(tx);
      });
    } catch (e) {
      // Belt and braces: the unique index on (firm_id, suit_number_norm) is the last word.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new AppError('CONFLICT', 409, SUIT_TAKEN, { suitNumber: [SUIT_TAKEN] });
      throw e;
    }
  }

  private async findVisible(tx: ScopedTx, me: CurrentMember, id: string) {
    const c = await tx.case.findFirst({ where: { id, ...visibleCases(me) }, select: { id: true } });
    if (!c) throw Errors.notFound();
  }

  private async checkRefs(tx: ScopedTx, me: CurrentMember, body: UpdateInput) {
    const client = await tx.client.findFirst({
      where: { id: body.clientId, deletedAt: null },
      select: { id: true },
    });
    if (!client) throw fieldError('clientId', 'Pick a client from the list');
    if (body.courtId) {
      const court = await tx.court.findUnique({
        where: { id: body.courtId },
        select: { id: true },
      });
      if (!court) throw fieldError('courtId', 'Pick a court from the list');
    }
    if (body.judgeId) {
      // Judges are shared, plus the ones this firm added (decision 5). Never another firm's.
      const judge = await tx.judge.findFirst({
        where: {
          id: body.judgeId,
          courtId: body.courtId ?? undefined,
          ...visibleJudges(me.firmId),
        },
        select: { id: true },
      });
      if (!judge) throw fieldError('judgeId', 'Pick a judge from this court’s list');
    }
  }

  private async checkAssignees(tx: ScopedTx, me: CurrentMember, ids: string[]) {
    if (!ids.length) return;
    // SPEC plans: assigning lawyers needs a plan with TEAM (Chambers and up); the trial has all.
    if (!planHas(me.firm.plan, 'TEAM') && ids.some((id) => id !== me.membershipId))
      throw planRequired('TEAM');
    const active = await tx.membership.count({
      where: { id: { in: ids }, status: 'ACTIVE', user: { status: 'ACTIVE' } },
    });
    if (active !== ids.length)
      throw fieldError('assigneeIds', 'Pick people who are active members of this firm');
  }

  /**
   * Suit numbers are unique per firm, so a clash must be reported. Lawyers and Staff who can't
   * see the other case get a plain "ask an Admin", without whether it's in trash.
   */
  private async checkSuitNumber(
    tx: ScopedTx,
    me: CurrentMember,
    suitNumber: string | null,
    exceptId: string | null,
  ) {
    const norm = suitNumber ? cleanUp(suitNumber) : '';
    if (!norm) return;
    const taken = await tx.case.findFirst({
      where: { suitNumberNorm: norm, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true, deletedAt: true },
    });
    if (taken) {
      const canSee =
        me.isAdmin ||
        (!taken.deletedAt &&
          !!(await tx.case.findFirst({
            where: { id: taken.id, ...visibleCases(me) },
            select: { id: true },
          })));
      const msg = !canSee ? SUIT_ASK_ADMIN : taken.deletedAt ? SUIT_IN_TRASH : SUIT_TAKEN;
      throw new AppError('CONFLICT', 409, msg, { suitNumber: [msg] });
    }
  }

  private async writeParties(
    tx: ScopedTx,
    me: CurrentMember,
    caseId: string,
    parties: UpdateInput['parties'],
  ) {
    if (!parties.length) return;
    await tx.caseParty.createMany({
      data: parties.map((p) => ({
        firmId: me.firmId,
        caseId,
        name: p.name,
        nameNorm: cleanUp(p.name),
        role: p.role,
      })),
    });
  }
}

/** Instants from the start of Lagos day `from` to the end of Lagos day `to`. */
export function lagosDays(from?: string, to?: string): Prisma.DateTimeFilter {
  return {
    ...(from ? { gte: lagosInstant(from, '00:00') } : {}),
    ...(to ? { lt: lagosInstant(addDays(to, 1), '00:00') } : {}),
  };
}

/** Open at any time between two Lagos dates: opened by the end, not closed before the start. */
export function activeBetween(from?: string, to?: string): Prisma.CaseWhereInput {
  return {
    AND: [
      to ? { createdAt: { lt: lagosInstant(addDays(to, 1), '00:00') } } : {},
      from ? { OR: [{ closedAt: null }, { closedAt: { gte: lagosInstant(from, '00:00') } }] } : {},
    ],
  };
}

/** Closing sets the closing date; reopening clears it (Analytics). */
function closingChange(before: CaseStatus, after: CaseStatus) {
  if (before !== 'CLOSED' && after === 'CLOSED')
    return { closedAt: new Date(), closedAtEstimated: false };
  if (before === 'CLOSED' && after !== 'CLOSED')
    return { closedAt: null, closedAtEstimated: false };
  return {};
}

function caseData(body: UpdateInput) {
  const suit = body.suitNumber ? cleanUp(body.suitNumber) : null;
  return {
    title: body.title,
    // A suit number with no letters or digits ("--") counts as none.
    suitNumber: suit ? body.suitNumber : null,
    suitNumberNorm: suit || null,
    caseType: body.caseType,
    caseTypeDetail: body.caseType === 'OTHER' ? body.caseTypeDetail : null,
    status: body.status,
    clientId: body.clientId,
    courtId: body.courtId,
    judgeId: body.courtId ? body.judgeId : null,
  };
}

export function searchWhere(q: string): Prisma.CaseWhereInput {
  const or: Prisma.CaseWhereInput[] = [{ title: { contains: q, mode: 'insensitive' } }];
  const norm = cleanUp(q);
  if (norm) or.push({ suitNumberNorm: { contains: norm } });
  return { OR: or };
}

/** "Needs a date": open cases (active, adjourned, pending) with no hearing from today on. */
function needsDateWhere(where: Prisma.CaseWhereInput, now: Date): Prisma.CaseWhereInput {
  return {
    AND: [
      where,
      { status: { in: ['ACTIVE', 'ADJOURNED', 'PENDING'] } },
      {
        hearings: {
          none: {
            startsAt: { gte: startOfLagosToday(now) },
            outcomeRecordedAt: null,
            cancelledAt: null,
          },
        },
      },
    ],
  };
}
