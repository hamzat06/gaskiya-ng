import { z } from 'zod';
import { DateKey, daysBetween } from './dates.js';
import { PersonRef } from './cases.js';
import { CaseStatus, HearingPurpose } from './enums.js';
import { CLIENT_UPDATE_MAX } from './case-links.js';

// ───────────── Labels ─────────────

export const HEARING_PURPOSE_LABEL: Record<HearingPurpose, string> = {
  MENTION: 'Mention',
  HEARING: 'Hearing',
  TRIAL: 'Trial',
  MOTION: 'Motion',
  ADOPTION: 'Adoption of addresses',
  RULING: 'Ruling',
  JUDGMENT: 'Judgment',
  REPORT: 'Report',
  OTHER: 'Other',
};

/** Hours an author may edit their note, or the recorder may correct an outcome. */
export const EDIT_WINDOW_HOURS = 24;

// ───────────── Field helpers ─────────────

const Time = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), 'Use a time like 09:30');

const purposeDetail = z
  .string()
  .trim()
  .max(200, 'Keep this under 200 characters')
  .nullish()
  .transform((v) => (v ? v : null));

const hearingFields = { date: DateKey, time: Time, purpose: HearingPurpose, purposeDetail };

function purposeRule(
  v: { purpose: HearingPurpose; purposeDetail: string | null },
  ctx: z.RefinementCtx,
) {
  if (v.purpose === 'OTHER' && !v.purposeDetail)
    ctx.addIssue({
      code: 'custom',
      path: ['purposeDetail'],
      message: 'Say what the hearing is for',
    });
}

// ───────────── Hearings ─────────────

/** Schedule or reschedule a hearing. Past dates are allowed, to record hearings already held. */
export const HearingBody = z.object(hearingFields).superRefine(purposeRule);
export type HearingBody = z.input<typeof HearingBody>;

export const NextHearingBody = z.object(hearingFields).superRefine(purposeRule);

/**
 * Record (or correct) what happened. If the matter was adjourned, the reason and the next date
 * are required and the next hearing is created automatically.
 */
export const OutcomeBody = z
  .object({
    outcome: z
      .string()
      .trim()
      .min(2, 'Say what happened in court')
      .max(2000, 'Keep this under 2,000 characters'),
    adjourned: z.boolean().default(false),
    adjournmentReason: z
      .string()
      .trim()
      .max(500, 'Keep this under 500 characters')
      .nullish()
      .transform((v) => (v ? v : null)),
    next: NextHearingBody.nullish().transform((v) => v ?? null),
    /** For the client's case update link only; never the outcome. Empty shows nothing new. */
    clientUpdate: z
      .string()
      .trim()
      .max(CLIENT_UPDATE_MAX, 'Keep this under 1,000 characters')
      .nullish()
      .transform((v) => (v ? v : null)),
  })
  .superRefine((v, ctx) => {
    if (!v.adjourned) return;
    if (!v.adjournmentReason)
      ctx.addIssue({
        code: 'custom',
        path: ['adjournmentReason'],
        message: 'Give the reason for the adjournment',
      });
    if (!v.next)
      ctx.addIssue({ code: 'custom', path: ['next', 'date'], message: 'Pick the next date' });
  });
export type OutcomeBody = z.input<typeof OutcomeBody>;

/** all: any date, cancelled hearings left out (Analytics opens it with a date range). */
export const HearingView = z.enum(['upcoming', 'past', 'missing', 'all']);
export type HearingView = z.infer<typeof HearingView>;

const Flag = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1')
  .default(false);

const MAX_RANGE_DAYS = 366;

/** Filters shared by the list and the month view. */
const hearingFilters = {
  /** Only hearings on cases I'm assigned to (meaningful for Admins). */
  mine: Flag,
  /** Only hearings on cases this membership is assigned to. Still within the cases I can see. */
  assigneeId: z.uuid().optional(),
  /** Only hearings on cases in this court. */
  courtId: z.uuid().optional(),
  /** Leave out hearings on closed cases (the dashboard). */
  openCases: Flag,
  /** Only hearings adjourned to another date. */
  adjourned: Flag,
};

export const HearingsQuery = z
  .object({
    view: HearingView.default('upcoming'),
    ...hearingFilters,
    /** Upcoming only: limit to the next N days, today included. */
    days: z.coerce.number().int().min(1).max(366).optional(),
    /** Calendar dates in Lagos, both included. Narrows the view; doesn't widen it. */
    from: DateKey.optional(),
    to: DateKey.optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
  })
  .superRefine((v, ctx) => {
    if (v.from && v.to && v.from > v.to) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'The end date is before the start date',
      });
    } else if (v.from && v.to && daysBetween(v.from, v.to) > MAX_RANGE_DAYS) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'Pick a range of a year or less' });
    }
  });
export type HearingsQuery = z.input<typeof HearingsQuery>;

/**
 * upcoming: today or later with no outcome yet. done: outcome recorded.
 * missing: an earlier day with no outcome ("outcome missing" on the dashboard).
 * cancelled: taken off the list; kept on the case's history, skipped by reminders and lists.
 */
export const HearingState = z.enum(['UPCOMING', 'DONE', 'MISSING', 'CANCELLED']);
export type HearingState = z.infer<typeof HearingState>;

export const Hearing = z.object({
  id: z.string(),
  caseId: z.string(),
  /** Lagos calendar date, "2027-01-14". */
  date: z.string(),
  /** "HH:mm" Lagos time, or null when no time was given. */
  time: z.string().nullable(),
  startsAt: z.iso.datetime(),
  purpose: HearingPurpose,
  purposeDetail: z.string().nullable(),
  state: HearingState,
  outcome: z.string().nullable(),
  adjourned: z.boolean(),
  adjournmentReason: z.string().nullable(),
  outcomeRecordedAt: z.iso.datetime().nullable(),
  recordedByName: z.string().nullable(),
  createdByName: z.string(),
  cancelledAt: z.iso.datetime().nullable(),
  cancelledByName: z.string().nullable(),
  cancelReason: z.string().nullable(),
  /** The client was sent an update about this hearing (its current date and time). */
  clientToldAt: z.iso.datetime().nullable(),
  clientToldByName: z.string().nullable(),
  /** Shown on the client's case update link (written with the outcome). */
  clientUpdate: z.string().nullable(),
  clientUpdateByName: z.string().nullable(),
  nextHearing: z
    .object({
      id: z.string(),
      date: z.string(),
      time: z.string().nullable(),
      purpose: HearingPurpose,
      purposeDetail: z.string().nullable(),
    })
    .nullable(),
  /** Set when this hearing was created by adjourning an earlier one. */
  previousHearingId: z.string().nullable(),
  /** Today or earlier, with no outcome yet. */
  canRecordOutcome: z.boolean(),
  /** The recorder, within 24 hours, while any next hearing has no outcome. */
  canCorrectOutcome: z.boolean(),
  /** No outcome yet and not cancelled: the date, time and purpose can change. */
  canEdit: z.boolean(),
  /** Anyone on the case, until there is an outcome. It stays on the history as "Cancelled". */
  canCancel: z.boolean(),
  /** Removes it completely, for a mistake: whoever added it within 24 hours, or an Admin. */
  canDelete: z.boolean(),
});
export type Hearing = z.infer<typeof Hearing>;

/** Hours after adding a hearing during which its author may delete it outright. */
export const HEARING_DELETE_WINDOW_HOURS = 24;

export const CancelHearingBody = z.object({
  reason: z
    .string()
    .trim()
    .max(500, 'Keep the reason under 500 characters')
    .optional()
    .transform((v) => v || undefined),
});
export type CancelHearingBody = z.infer<typeof CancelHearingBody>;

/** A hearing in firm-wide lists, with enough of its case to show and open it. */
export const HearingListItem = Hearing.extend({
  case: z.object({
    id: z.string(),
    title: z.string(),
    suitNumber: z.string().nullable(),
    status: CaseStatus,
    court: z.string().nullable(),
    assignees: z.array(PersonRef),
  }),
});
export type HearingListItem = z.infer<typeof HearingListItem>;

export const HearingsResponse = z.object({
  hearings: z.array(HearingListItem),
  page: z.number().int(),
  hasMore: z.boolean(),
});
export type HearingsResponse = z.infer<typeof HearingsResponse>;

/**
 * The dashboard's hearing counts (30 Dec 2026), on open cases I can see: today, the next 7 days
 * (today included) and past hearings with no outcome. The same filters as the lists they count.
 */
export const HearingCounts = z.object({
  today: z.number().int(),
  next7Days: z.number().int(),
  missing: z.number().int(),
});
export type HearingCounts = z.infer<typeof HearingCounts>;

/** The month view: every hearing in a month, whatever its state. */
export const HearingsCalendarQuery = z.object({
  /** "2027-01". */
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Pick a month')
    .refine((v) => v >= '2000-01' && v <= '2100-12', 'Pick a month between 2000 and 2100'),
  ...hearingFilters,
});
export type HearingsCalendarQuery = z.input<typeof HearingsCalendarQuery>;

/** At most this many hearings come back for one month; `truncated` says when there were more. */
export const CALENDAR_MAX_HEARINGS = 500;

export const HearingsCalendarResponse = z.object({
  month: z.string(),
  hearings: z.array(HearingListItem),
  truncated: z.boolean(),
});
export type HearingsCalendarResponse = z.infer<typeof HearingsCalendarResponse>;

export const CaseHearingsResponse = z.object({ hearings: z.array(Hearing) });
export type CaseHearingsResponse = z.infer<typeof CaseHearingsResponse>;

/** After recording or correcting an outcome: the hearing and any next hearing created. */
export const OutcomeResponse = z.object({ hearing: Hearing, nextHearing: Hearing.nullable() });
export type OutcomeResponse = z.infer<typeof OutcomeResponse>;

// ───────────── Case notes ─────────────

export const NoteBody = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Write something first')
    .max(5000, 'Keep notes under 5,000 characters'),
});
export type NoteBody = z.input<typeof NoteBody>;

export const CaseNote = z.object({
  id: z.string(),
  caseId: z.string(),
  body: z.string(),
  authorName: z.string(),
  /** Written by Gaskiya, such as when an outcome is recorded. */
  isSystem: z.boolean(),
  hearingId: z.string().nullable(),
  createdAt: z.iso.datetime(),
  editedAt: z.iso.datetime().nullable(),
  /** Your own note, within 24 hours. */
  canEdit: z.boolean(),
});
export type CaseNote = z.infer<typeof CaseNote>;

export const CaseNotesResponse = z.object({ notes: z.array(CaseNote) });
export type CaseNotesResponse = z.infer<typeof CaseNotesResponse>;
