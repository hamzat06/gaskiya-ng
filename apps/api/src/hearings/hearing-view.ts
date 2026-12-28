import { type AuthorLabel, asStored } from '../common/author-labels.js';
import {
  EDIT_WINDOW_HOURS,
  HEARING_DELETE_WINDOW_HOURS,
  type Hearing,
  lagosDateKey,
} from '@gaskiya/shared';
import type { Prisma } from '../../generated/prisma/client.js';

/** Fields every hearing response needs. */
export const hearingSelect = {
  id: true,
  caseId: true,
  date: true,
  time: true,
  startsAt: true,
  purpose: true,
  purposeDetail: true,
  outcome: true,
  adjournmentReason: true,
  outcomeRecordedAt: true,
  recordedById: true,
  createdById: true,
  recordedByName: true,
  createdByName: true,
  createdAt: true,
  cancelledAt: true,
  cancelledById: true,
  cancelledByName: true,
  cancelReason: true,
  clientToldAt: true,
  clientToldById: true,
  clientToldByName: true,
  clientUpdate: true,
  clientUpdateByName: true,
  nextHearing: {
    select: {
      id: true,
      date: true,
      time: true,
      purpose: true,
      purposeDetail: true,
      outcomeRecordedAt: true,
    },
  },
  previousHearing: { select: { id: true } },
} satisfies Prisma.HearingSelect;

export type HearingRow = Prisma.HearingGetPayload<{ select: typeof hearingSelect }>;

/** A `@db.Date` value (UTC midnight) as "2027-01-14". */
export const dateKey = (d: Date) => d.toISOString().slice(0, 10);

/** "2027-01-14" as the value Prisma stores in a `@db.Date` column. */
export const dateValue = (key: string) => new Date(`${key}T00:00:00Z`);

export function toHearing(
  h: HearingRow,
  viewer: { userId: string; canWrite: boolean; isAdmin?: boolean },
  now = new Date(),
  label: AuthorLabel = asStored,
): Hearing {
  const key = dateKey(h.date);
  const today = lagosDateKey(now);
  const recorded = h.outcomeRecordedAt;
  const cancelled = h.cancelledAt;
  const open = !recorded && !cancelled;
  const withinWindow =
    !!recorded && now.getTime() - recorded.getTime() < EDIT_WINDOW_HOURS * 3600_000;
  return {
    id: h.id,
    caseId: h.caseId,
    date: key,
    time: h.time,
    startsAt: h.startsAt.toISOString(),
    purpose: h.purpose,
    purposeDetail: h.purposeDetail,
    state: cancelled ? 'CANCELLED' : recorded ? 'DONE' : key < today ? 'MISSING' : 'UPCOMING',
    outcome: h.outcome,
    adjourned: h.adjournmentReason !== null,
    adjournmentReason: h.adjournmentReason,
    outcomeRecordedAt: recorded?.toISOString() ?? null,
    recordedByName: label(h.recordedById, h.recordedByName),
    createdByName: label(h.createdById, h.createdByName),
    cancelledAt: cancelled?.toISOString() ?? null,
    cancelledByName: h.cancelledByName ? label(h.cancelledById, h.cancelledByName) : null,
    cancelReason: h.cancelReason,
    clientToldAt: h.clientToldAt?.toISOString() ?? null,
    clientToldByName: h.clientToldByName ? label(h.clientToldById, h.clientToldByName) : null,
    clientUpdate: h.clientUpdate,
    clientUpdateByName: h.clientUpdate ? h.clientUpdateByName : null,
    nextHearing: h.nextHearing
      ? {
          id: h.nextHearing.id,
          date: dateKey(h.nextHearing.date),
          time: h.nextHearing.time,
          purpose: h.nextHearing.purpose,
          purposeDetail: h.nextHearing.purposeDetail,
        }
      : null,
    previousHearingId: h.previousHearing?.id ?? null,
    canRecordOutcome: viewer.canWrite && open && key <= today,
    canCorrectOutcome:
      viewer.canWrite &&
      withinWindow &&
      h.recordedById === viewer.userId &&
      !h.nextHearing?.outcomeRecordedAt,
    canEdit: viewer.canWrite && open,
    canCancel: viewer.canWrite && open,
    canDelete: viewer.canWrite && !recorded && canDeleteHearing(h, viewer, now),
  };
}

/** Admins may delete a hearing with no outcome; whoever added it may, within 24 hours. */
export function canDeleteHearing(
  h: { createdById: string | null; createdAt: Date },
  viewer: { userId: string; isAdmin?: boolean },
  now = new Date(),
): boolean {
  if (viewer.isAdmin) return true;
  return (
    h.createdById === viewer.userId &&
    now.getTime() - h.createdAt.getTime() < HEARING_DELETE_WINDOW_HOURS * 3600_000
  );
}
