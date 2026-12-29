import { type AuthorLabel, authorLabels } from '../common/author-labels.js';
import { auditFirm, changedFields } from '../audit/audit.js';
import { Injectable } from '@nestjs/common';
import {
  addDays,
  type CancelHearingBody,
  type CaseHearingsResponse,
  EDIT_WINDOW_HOURS,
  formatDateKey,
  formatTime,
  type Hearing,
  HEARING_PURPOSE_LABEL,
  HearingBody,
  CALENDAR_MAX_HEARINGS,
  type HearingListItem,
  HearingsCalendarQuery,
  type HearingsCalendarResponse,
  type HearingCounts,
  HearingsQuery,
  type HearingsResponse,
  monthRange,
  lagosDateKey,
  lagosInstant,
  OutcomeBody,
  type OutcomeResponse,
  PAGE_SIZE,
} from '@gaskiya/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { visibleCases } from '../cases/case-access.js';
import { personRef, personSelect } from '../cases/case-summary.js';
import { type CurrentMember, currentMember } from '../common/context/current-member.js';
import { AppError, Errors } from '../common/http/app-error.js';
import type { ScopedTx } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  canDeleteHearing,
  dateKey,
  dateValue,
  type HearingRow,
  hearingSelect,
  toHearing,
} from './hearing-view.js';

type HearingInput = z.output<typeof HearingBody>;
type OutcomeInput = z.output<typeof OutcomeBody>;
type ListQuery = z.output<typeof HearingsQuery>;
type CalendarQuery = z.output<typeof HearingsCalendarQuery>;

const listSelect = {
  ...hearingSelect,
  case: {
    select: {
      id: true,
      title: true,
      suitNumber: true,
      status: true,
      court: { select: { name: true } },
      assignments: {
        orderBy: { createdAt: 'asc' },
        select: { membership: { select: personSelect } },
      },
    },
  },
} satisfies Prisma.HearingSelect;

function toListItem(
  h: Prisma.HearingGetPayload<{ select: typeof listSelect }>,
  me: CurrentMember,
  now: Date,
  label: AuthorLabel,
): HearingListItem {
  return {
    ...toHearing(h, me, now, label),
    case: {
      id: h.case.id,
      title: h.case.title,
      suitNumber: h.case.suitNumber,
      status: h.case.status,
      court: h.case.court?.name ?? null,
      assignees: h.case.assignments.map((a) => personRef(a.membership)),
    },
  };
}

const fieldError = (field: string, message: string) =>
  new AppError('VALIDATION', 400, 'Some fields need attention.', { [field]: [message] });

const ALREADY_RECORDED = 'An outcome has already been recorded for this hearing.';
const CANCELLED = 'This hearing was cancelled. Add a new hearing if it is back on.';

/**
 * Hearings and outcomes (SPEC "Hearings and reminders"). Every query goes through the hearing's
 * case and `visibleCases`, so Lawyers and Staff only reach hearings on cases they're assigned to.
 */
@Injectable()
export class HearingsService {
  constructor(private readonly prisma: PrismaService) {}

  // ───────────── Reading ─────────────

  /** The hearings list's filter and order, case access included; exports use the same ones. */
  listWhere(
    query: ListQuery,
    now = new Date(),
  ): {
    where: Prisma.HearingWhereInput;
    orderBy: Prisma.HearingOrderByWithRelationInput[];
  } {
    const me = currentMember();
    const today = lagosDateKey(now);
    const byView: Record<ListQuery['view'], Prisma.HearingWhereInput> = {
      upcoming: {
        cancelledAt: null,
        date: {
          gte: dateValue(today),
          ...(query.days ? { lte: dateValue(addDays(today, query.days - 1)) } : {}),
        },
      },
      past: { date: { lt: dateValue(today) } },
      missing: { date: { lt: dateValue(today) }, outcomeRecordedAt: null, cancelledAt: null },
      all: { cancelledAt: null },
    };
    // A date range narrows the view: both must hold.
    const range: Prisma.HearingWhereInput = {
      date: {
        ...(query.from ? { gte: dateValue(query.from) } : {}),
        ...(query.to ? { lte: dateValue(query.to) } : {}),
      },
    };
    return {
      where: {
        AND: [
          { case: this.caseFilter(me, query) },
          byView[query.view],
          range,
          // Adjourned: an outcome that moved the hearing to another date.
          query.adjourned
            ? { outcomeRecordedAt: { not: null }, adjournmentReason: { not: null } }
            : {},
        ],
      },
      orderBy:
        query.view === 'upcoming' || query.view === 'all'
          ? [{ startsAt: 'asc' }, { id: 'asc' }]
          : [{ startsAt: 'desc' }, { id: 'asc' }],
    };
  }

  async list(query: ListQuery): Promise<HearingsResponse> {
    const me = currentMember();
    const now = new Date();
    const rows = await this.prisma.db.hearing.findMany({
      ...this.listWhere(query, now),
      skip: (query.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE + 1,
      select: listSelect,
    });
    const label = await hearingLabels(this.prisma.db, rows);
    return {
      hearings: rows.slice(0, PAGE_SIZE).map((h) => toListItem(h, me, now, label)),
      page: query.page,
      hasMore: rows.length > PAGE_SIZE,
    };
  }

  /**
   * The dashboard's counts (30 Dec 2026): the same filters as the lists they stand for, so a
   * Lawyer or Staff member counts only hearings on their own cases.
   */
  async counts(): Promise<HearingCounts> {
    const now = new Date();
    const count = (over: Record<string, string>) =>
      this.prisma.db.hearing.count({
        where: this.listWhere(HearingsQuery.parse({ openCases: 'true', ...over }), now).where,
      });
    const [today, next7Days, missing] = await Promise.all([
      count({ view: 'upcoming', days: '1' }),
      count({ view: 'upcoming', days: '7' }),
      count({ view: 'missing' }),
    ]);
    return { today, next7Days, missing };
  }

  /** The month view: every hearing in the month on cases I can see, whatever its state. */
  async calendar(query: CalendarQuery): Promise<HearingsCalendarResponse> {
    const me = currentMember();
    const now = new Date();
    const { from, to } = monthRange(query.month);
    const rows = await this.prisma.db.hearing.findMany({
      where: {
        case: this.caseFilter(me, query),
        date: { gte: dateValue(from), lte: dateValue(to) },
        cancelledAt: null,
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: CALENDAR_MAX_HEARINGS + 1,
      select: listSelect,
    });
    const label = await hearingLabels(this.prisma.db, rows);
    return {
      month: query.month,
      hearings: rows.slice(0, CALENDAR_MAX_HEARINGS).map((h) => toListItem(h, me, now, label)),
      truncated: rows.length > CALENDAR_MAX_HEARINGS,
    };
  }

  /**
   * Which cases' hearings to show: always only cases I can see (`visibleCases`), then narrowed
   * by "mine", a colleague and a court. Filters never widen what a Lawyer or Staff member sees.
   */
  private caseFilter(
    me: CurrentMember,
    f: { mine: boolean; assigneeId?: string; courtId?: string; openCases?: boolean },
  ): Prisma.CaseWhereInput {
    return {
      AND: [
        visibleCases(me),
        f.mine ? { assignments: { some: { membershipId: me.membershipId } } } : {},
        f.assigneeId ? { assignments: { some: { membershipId: f.assigneeId } } } : {},
        f.courtId ? { courtId: f.courtId } : {},
        f.openCases ? { status: { not: 'CLOSED' } } : {},
      ],
    };
  }

  /** Every hearing on one case, newest first. */
  async forCase(caseId: string): Promise<CaseHearingsResponse> {
    const me = currentMember();
    await this.findCase(this.prisma.db, me, caseId);
    const rows = await this.prisma.db.hearing.findMany({
      where: { caseId },
      orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
      select: hearingSelect,
    });
    const now = new Date();
    const label = await hearingLabels(this.prisma.db, rows);
    return { hearings: rows.map((h) => toHearing(h, me, now, label)) };
  }

  // ───────────── Scheduling ─────────────

  async create(caseId: string, body: HearingInput): Promise<Hearing> {
    const me = currentMember();
    const row = await this.prisma.db.$transaction(async (tx) => {
      await this.findCase(tx, me, caseId);
      await touchCase(tx, caseId);
      const row = await tx.hearing.create({
        data: {
          ...schedule(body),
          firmId: me.firmId,
          caseId,
          createdById: me.userId,
          createdByName: me.userName,
        },
        select: hearingSelect,
      });
      await auditFirm(tx, {
        action: 'hearing.created',
        entity: 'hearing',
        entityId: row.id,
        changes: { caseId, date: dateKey(row.date) },
      });
      return row;
    });
    return toHearing(row, me);
  }

  /** Reschedule or change the purpose, until an outcome is recorded. */
  async update(id: string, body: HearingInput): Promise<Hearing> {
    const me = currentMember();
    const row = await this.prisma.db.$transaction(async (tx) => {
      const h = await this.findHearing(tx, me, id);
      if (h.outcomeRecordedAt)
        throw Errors.conflict('This hearing already has an outcome. Correct the outcome instead.');
      if (h.cancelledAt) throw Errors.conflict(CANCELLED);
      const data = schedule(body);
      // A moved hearing (or a new purpose) means the client's update is out of date: they can be told again.
      const moved = changedFields(h, data).length > 0;
      const { count } = await tx.hearing.updateMany({
        where: { id, outcomeRecordedAt: null, cancelledAt: null },
        data: moved ? { ...data, ...NOT_TOLD } : data,
      });
      if (!count) throw Errors.conflict(ALREADY_RECORDED);
      const fields = changedFields(h, data).filter((f) => f !== 'startsAt');
      if (fields.length)
        await auditFirm(tx, {
          action: 'hearing.updated',
          entity: 'hearing',
          entityId: id,
          changes: {
            caseId: h.caseId,
            fields,
            ...(fields.includes('date')
              ? { date: { from: dateKey(h.date), to: dateKey(data.date) } }
              : {}),
          },
        });
      return tx.hearing.findUniqueOrThrow({ where: { id }, select: hearingSelect });
    });
    return toHearing(row, me);
  }

  /**
   * Takes a hearing off the list (it won't hold, or was struck out). It stays on the case's
   * history as "Cancelled" with who, when and why; reminders and lists skip it. Anyone on the
   * case, until there is an outcome.
   */
  async cancel(id: string, body: CancelHearingBody): Promise<Hearing> {
    const me = currentMember();
    const now = new Date();
    await this.prisma.db.$transaction(async (tx) => {
      const h = await this.findHearing(tx, me, id);
      if (h.outcomeRecordedAt)
        throw Errors.conflict('A hearing with an outcome can’t be cancelled.');
      if (h.cancelledAt) throw Errors.conflict(CANCELLED);
      const { count } = await tx.hearing.updateMany({
        where: { id, outcomeRecordedAt: null, cancelledAt: null },
        data: {
          cancelledAt: now,
          cancelledById: me.userId,
          cancelledByName: me.userName,
          cancelReason: body.reason ?? null,
        },
      });
      if (!count) throw Errors.conflict(ALREADY_RECORDED);
      await touchCase(tx, h.caseId);
      await tx.caseNote.create({
        data: {
          firmId: me.firmId,
          caseId: h.caseId,
          authorId: null,
          authorName: me.userName,
          isSystem: true,
          body: `The ${purposeText(h).toLowerCase()} on ${formatDateKey(dateKey(h.date))} was cancelled by ${me.userName}.${body.reason ? ` Reason: ${body.reason}` : ''}`,
        },
      });
      await auditFirm(tx, {
        action: 'hearing.cancelled',
        entity: 'hearing',
        entityId: id,
        changes: { caseId: h.caseId, date: dateKey(h.date), withReason: !!body.reason },
      });
    });
    const row = await this.prisma.db.hearing.findUniqueOrThrow({
      where: { id },
      select: hearingSelect,
    });
    return toHearing(row, me, now, await hearingLabels(this.prisma.db, [row]));
  }

  /**
   * Removes a hearing completely, for one added by mistake: whoever added it within 24 hours,
   * or an Admin at any time. Never once it has an outcome (that is the case's record).
   */
  async remove(id: string): Promise<void> {
    const me = currentMember();
    await this.prisma.db.$transaction(async (tx) => {
      const h = await this.findHearing(tx, me, id);
      if (h.outcomeRecordedAt) throw Errors.conflict('A hearing with an outcome can’t be deleted.');
      if (!canDeleteHearing(h, me)) {
        throw new AppError(
          'FORBIDDEN',
          403,
          'Only an Admin, or whoever added it within the last 24 hours, can delete a hearing. You can cancel it instead.',
        );
      }
      const { count } = await tx.hearing.deleteMany({ where: { id, outcomeRecordedAt: null } });
      if (!count) throw Errors.conflict(ALREADY_RECORDED);
      await auditFirm(tx, {
        action: 'hearing.deleted',
        entity: 'hearing',
        entityId: id,
        changes: { caseId: h.caseId, date: dateKey(h.date), wasCancelled: !!h.cancelledAt },
      });
    });
  }

  // ───────────── Outcomes ─────────────

  /**
   * Records what happened. An adjournment creates the next hearing and links it. Either way an
   * automatic note goes on the case. One transaction, so nothing is half-written.
   */
  async recordOutcome(id: string, body: OutcomeInput): Promise<OutcomeResponse> {
    const me = currentMember();
    const now = new Date();
    const ids = await this.prisma.db.$transaction(async (tx) => {
      const h = await this.findHearing(tx, me, id);
      if (h.outcomeRecordedAt) throw Errors.conflict(ALREADY_RECORDED);
      if (h.cancelledAt) throw Errors.conflict(CANCELLED);
      if (dateKey(h.date) > lagosDateKey(now))
        throw Errors.conflict('You can record the outcome on the day of the hearing or after it.');
      checkNextDate(h, body);

      const { count } = await tx.hearing.updateMany({
        where: { id, outcomeRecordedAt: null },
        data: outcomeData(me, body, now),
      });
      if (!count) throw Errors.conflict(ALREADY_RECORDED);

      await touchCase(tx, h.caseId);
      let nextId: string | null = null;
      if (body.adjourned && body.next)
        nextId = await this.createNext(tx, me, h.caseId, id, body.next);

      await tx.caseNote.create({
        data: {
          firmId: me.firmId,
          caseId: h.caseId,
          authorId: null,
          authorName: me.userName,
          isSystem: true,
          hearingId: id,
          body: outcomeNote(h, body),
        },
      });
      await auditFirm(tx, {
        action: 'hearing.outcome_recorded',
        entity: 'hearing',
        entityId: id,
        changes: {
          caseId: h.caseId,
          adjourned: !!body.adjourned,
          nextHearingId: nextId,
          clientUpdate: !!body.clientUpdate,
        },
      });
      return { nextId };
    });
    return this.outcomeResponse(me, id, ids.nextId);
  }

  /**
   * Decision 3: the person who recorded an outcome may correct it for 24 hours, as long as the
   * next hearing it created has no outcome of its own. The next hearing and the note follow.
   */
  async correctOutcome(id: string, body: OutcomeInput): Promise<OutcomeResponse> {
    const me = currentMember();
    const now = new Date();
    const nextId = await this.prisma.db.$transaction(async (tx) => {
      const h = await this.findHearing(tx, me, id);
      if (!h.outcomeRecordedAt) throw Errors.conflict('This hearing has no outcome yet.');
      if (h.recordedById !== me.userId)
        throw new AppError(
          'FORBIDDEN',
          403,
          'Only the person who recorded this outcome can correct it.',
        );
      if (now.getTime() - h.outcomeRecordedAt.getTime() >= EDIT_WINDOW_HOURS * 3600_000)
        throw Errors.conflict(
          'Outcomes can only be corrected for 24 hours after they are recorded.',
        );
      if (h.nextHearing?.outcomeRecordedAt)
        throw Errors.conflict('The next hearing already has an outcome, so this one can’t change.');
      checkNextDate(h, body);

      const { outcomeRecordedAt: _keep, ...fields } = outcomeData(me, body, now);
      await tx.hearing.update({ where: { id }, data: fields });

      let next = h.nextHearing?.id ?? null;
      if (body.adjourned && body.next) {
        if (next)
          await tx.hearing.update({
            where: { id: next },
            data: { ...schedule(body.next), ...NOT_TOLD },
          });
        else next = await this.createNext(tx, me, h.caseId, id, body.next);
      } else if (next) {
        await tx.hearing.delete({ where: { id: next } });
        next = null;
      }

      const noteBody = outcomeNote(h, body);
      const { count } = await tx.caseNote.updateMany({
        where: { hearingId: id },
        data: { body: noteBody, editedAt: now },
      });
      if (!count)
        await tx.caseNote.create({
          data: {
            firmId: me.firmId,
            caseId: h.caseId,
            authorName: me.userName,
            isSystem: true,
            hearingId: id,
            body: noteBody,
          },
        });
      await auditFirm(tx, {
        action: 'hearing.outcome_corrected',
        entity: 'hearing',
        entityId: id,
        changes: { caseId: h.caseId, adjourned: !!body.adjourned, nextHearingId: next },
      });
      return next;
    });
    return this.outcomeResponse(me, id, nextId);
  }

  // ───────────── helpers ─────────────

  private async outcomeResponse(
    me: CurrentMember,
    id: string,
    nextId: string | null,
  ): Promise<OutcomeResponse> {
    const [hearing, next] = await Promise.all([
      this.prisma.db.hearing.findUniqueOrThrow({ where: { id }, select: hearingSelect }),
      nextId
        ? this.prisma.db.hearing.findUnique({ where: { id: nextId }, select: hearingSelect })
        : null,
    ]);
    const now = new Date();
    const label = await hearingLabels(this.prisma.db, next ? [hearing, next] : [hearing]);
    return {
      hearing: toHearing(hearing, me, now, label),
      nextHearing: next ? toHearing(next, me, now, label) : null,
    };
  }

  private async createNext(
    tx: ScopedTx,
    me: CurrentMember,
    caseId: string,
    previousId: string,
    next: NonNullable<OutcomeInput['next']>,
  ): Promise<string> {
    const row = await tx.hearing.create({
      data: {
        ...schedule(next),
        firmId: me.firmId,
        caseId,
        createdById: me.userId,
        createdByName: me.userName,
      },
      select: { id: true },
    });
    await tx.hearing.update({ where: { id: previousId }, data: { nextHearingId: row.id } });
    return row.id;
  }

  private async findCase(tx: ScopedTx, me: CurrentMember, caseId: string) {
    const c = await tx.case.findFirst({
      where: { id: caseId, ...visibleCases(me) },
      select: { id: true },
    });
    if (!c) throw Errors.notFound();
  }

  /** A hearing on a case the member can see; 404 otherwise, as if it did not exist. */
  private async findHearing(tx: ScopedTx, me: CurrentMember, id: string): Promise<HearingRow> {
    const h = await tx.hearing.findFirst({
      where: { id, case: visibleCases(me) },
      select: hearingSelect,
    });
    if (!h) throw Errors.notFound();
    return h;
  }
}

/** Clears "client told", so a moved hearing can be sent to the client again. */
const NOT_TOLD = { clientToldAt: null, clientToldById: null, clientToldByName: null };

/** "Recently updated cases" on the dashboard follow hearing activity too. */
async function touchCase(tx: ScopedTx, caseId: string) {
  await tx.case.update({
    where: { id: caseId },
    data: { updatedAt: new Date() },
    select: { id: true },
  });
}

function schedule(body: HearingInput) {
  return {
    date: dateValue(body.date),
    time: body.time,
    startsAt: lagosInstant(body.date, body.time),
    purpose: body.purpose,
    purposeDetail: body.purpose === 'OTHER' ? body.purposeDetail : null,
  };
}

function outcomeData(me: CurrentMember, body: OutcomeInput, now: Date) {
  return {
    outcome: body.outcome,
    adjournmentReason: body.adjourned ? body.adjournmentReason : null,
    outcomeRecordedAt: now,
    recordedById: me.userId,
    recordedByName: me.userName,
    clientUpdate: body.clientUpdate,
    clientUpdateByName: body.clientUpdate ? me.userName : null,
  };
}

function checkNextDate(h: HearingRow, body: OutcomeInput) {
  if (body.adjourned && body.next && body.next.date <= dateKey(h.date))
    throw fieldError('next.date', 'The next date must be after this hearing');
}

function purposeText(p: { purpose: HearingRow['purpose']; purposeDetail: string | null }) {
  return p.purpose === 'OTHER' && p.purposeDetail
    ? p.purposeDetail
    : HEARING_PURPOSE_LABEL[p.purpose];
}

/** The automatic case note for an outcome. Plain sentences, readable in any list. */
function outcomeNote(h: HearingRow, body: OutcomeInput): string {
  const lines = [
    `Outcome of the ${purposeText(h).toLowerCase()} on ${formatDateKey(dateKey(h.date))}: ${body.outcome}`,
  ];
  if (body.adjourned && body.next) {
    const when = `${formatDateKey(body.next.date)}${body.next.time ? `, ${formatTime(body.next.time)}` : ''}`;
    lines.push(
      `Adjourned to ${when} for ${purposeText(body.next).toLowerCase()}. Reason: ${body.adjournmentReason}`,
    );
  }
  return lines.join('\n');
}

/** Labels for whoever scheduled, recorded or cancelled each hearing. */
function hearingLabels(
  db: Parameters<typeof authorLabels>[0],
  rows: {
    createdById: string | null;
    recordedById: string | null;
    cancelledById: string | null;
    clientToldById: string | null;
  }[],
): Promise<AuthorLabel> {
  return authorLabels(
    db,
    rows.flatMap((h) => [h.createdById, h.recordedById, h.cancelledById, h.clientToldById]),
  );
}
