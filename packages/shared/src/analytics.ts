import { z } from 'zod';
import { addDays, DateKey, daysBetween } from './dates.js';
import { CaseType } from './enums.js';

/**
 * Analytics (Pro plan; SPEC "Analytics", decided 29 Dec 2026). Figures for a period of Lagos
 * calendar dates, compared with the period before. Admins see every section; Staff with Billing
 * access see Money only; Lawyers and other Staff see none.
 */

/** Longest period, in days: the lists the charts open allow a year at most. */
export const MAX_ANALYTICS_DAYS = 366;

export const AnalyticsPreset = z.enum([
  'THIS_MONTH',
  'LAST_3_MONTHS',
  'LAST_6_MONTHS',
  'LAST_12_MONTHS',
  'CUSTOM',
]);
export type AnalyticsPreset = z.infer<typeof AnalyticsPreset>;

export const ANALYTICS_PRESET_LABEL: Record<AnalyticsPreset, string> = {
  THIS_MONTH: 'This month',
  LAST_3_MONTHS: 'Last 3 months',
  LAST_6_MONTHS: 'Last 6 months',
  LAST_12_MONTHS: 'Last 12 months',
  CUSTOM: 'Custom dates',
};

const PRESET_MONTHS: Record<Exclude<AnalyticsPreset, 'CUSTOM'>, number> = {
  THIS_MONTH: 1,
  LAST_3_MONTHS: 3,
  LAST_6_MONTHS: 6,
  LAST_12_MONTHS: 12,
};

export interface Period {
  from: string;
  to: string;
}

const monthIndex = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1;
const fromIndex = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
const daysInMonth = (month: string) =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

/** The same day `n` months earlier or later, kept inside the month ("31 Mar" − 1 → "28 Feb"). */
export function shiftMonths(key: string, n: number): string {
  const month = fromIndex(monthIndex(key) + n);
  const day = Math.min(Number(key.slice(8, 10)), daysInMonth(month));
  return `${month}-${String(day).padStart(2, '0')}`;
}

/** "This month" is the 1st to today; "Last 6 months" starts on the 1st, five months back. */
export function presetRange(preset: Exclude<AnalyticsPreset, 'CUSTOM'>, today: string): Period {
  const first = `${today.slice(0, 7)}-01`;
  return { from: shiftMonths(first, -(PRESET_MONTHS[preset] - 1)), to: today };
}

/**
 * The period compared with. A period starting on the 1st moves back by the months it covers
 * (1 Jul – 29 Dec → 1 Jan – 29 Jun; 1–29 Dec → 1–29 Nov). Any other period: the same number of
 * days just before it.
 */
export function previousRange({ from, to }: Period): Period {
  if (from.endsWith('-01')) {
    const months = monthIndex(to) - monthIndex(from) + 1;
    return { from: shiftMonths(from, -months), to: shiftMonths(to, -months) };
  }
  const days = daysBetween(from, to) + 1;
  const prevTo = addDays(from, -1);
  return { from: addDays(prevTo, -(days - 1)), to: prevTo };
}

/** The months a period touches, "2026-07" … "2026-12". */
export function monthsOf({ from, to }: Period): string[] {
  const out: string[] = [];
  for (let i = monthIndex(from); i <= monthIndex(to); i++) out.push(fromIndex(i));
  return out;
}

export const AnalyticsQuery = z.object({ from: DateKey, to: DateKey }).superRefine((v, ctx) => {
  if (v.from > v.to)
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: 'The end date is before the start date',
    });
  else if (daysBetween(v.from, v.to) + 1 > MAX_ANALYTICS_DAYS)
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'Pick a period of 12 months or less' });
});
export type AnalyticsQuery = z.input<typeof AnalyticsQuery>;

const Count = z.number().int().nonnegative();
/** Kobo, summed exactly on the server (integers well inside JavaScript's safe range). */
const Kobo = z.number().int();

const PeriodShape = z.object({ from: z.string(), to: z.string() });

/** A ranked row: a case type, court, lawyer or client, and its count. `id` null: "none". */
const Ranked = z.object({ id: z.string().nullable(), name: z.string(), count: Count });

export const CasesAnalytics = z.object({
  period: PeriodShape,
  previous: PeriodShape,
  months: z.array(z.object({ month: z.string(), opened: Count, closed: Count })),
  /** Opened in Gaskiya in the period (imported cases have no opening date and aren't counted). */
  opened: Count,
  previousOpened: Count,
  closed: Count,
  previousClosed: Count,
  /** Of `closed`: closing dates estimated from the case's last update (closed before 2 Jan 2027). */
  closedEstimated: Count,
  /** Cases imported from Excel in the period. */
  imported: Count,
  openNow: Count,
  /** Open at the start of the period. */
  openAtStart: Count,
  /** Days from opening to closing, for cases closed in the period; null when there are none. */
  averageDaysToClose: z.number().nullable(),
  /** How many cases that average covers (not imported, closing date known). */
  averageBasis: Count,
  /** Open at any time in the period. */
  byType: z.array(Ranked.extend({ id: CaseType })),
  byCourt: z.array(Ranked),
  /** A case with two lawyers counts for both; id null: no one assigned. */
  byLawyer: z.array(Ranked),
});
export type CasesAnalytics = z.infer<typeof CasesAnalytics>;

export const HearingsAnalytics = z.object({
  period: PeriodShape,
  previous: PeriodShape,
  months: z.array(
    z.object({ month: z.string(), hearings: Count, withOutcome: Count, adjourned: Count }),
  ),
  /** Not cancelled, on cases that aren't in Trash. */
  hearings: Count,
  previousHearings: Count,
  withOutcome: Count,
  adjourned: Count,
  previousWithOutcome: Count,
  previousAdjourned: Count,
  /** Today: earlier hearings with no outcome. */
  missingNow: Count,
  /** Today: hearings in the next 30 days, today included. */
  next30Days: Count,
  /** Top 8 by hearings in the period; id null: no court on the case. */
  busiestCourts: z.array(Ranked),
});
export type HearingsAnalytics = z.infer<typeof HearingsAnalytics>;

export const WorkloadRow = z.object({
  /** Membership id; null: open cases with no one assigned. */
  id: z.string().nullable(),
  name: z.string(),
  openCases: Count,
  hearingsNext30Days: Count,
  missingOutcomes: Count,
});
export type WorkloadRow = z.infer<typeof WorkloadRow>;

/** As of today, whatever the period. */
export const WorkloadAnalytics = z.object({ asOf: z.string(), rows: z.array(WorkloadRow) });
export type WorkloadAnalytics = z.infer<typeof WorkloadAnalytics>;

export const AgeBucket = z.enum(['NOT_DUE', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS']);
export type AgeBucket = z.infer<typeof AgeBucket>;

export const AGE_BUCKET_LABEL: Record<AgeBucket, string> = {
  NOT_DUE: 'Not yet due',
  D1_30: '1–30 days overdue',
  D31_60: '31–60 days',
  D61_90: '61–90 days',
  D90_PLUS: 'Over 90 days',
};

/** Days past the due date (today − due date), both ends included; NOT_DUE is ≤ 0. */
export const AGE_BUCKET_DAYS: Record<AgeBucket, { min: number | null; max: number | null }> = {
  NOT_DUE: { min: null, max: 0 },
  D1_30: { min: 1, max: 30 },
  D31_60: { min: 31, max: 60 },
  D61_90: { min: 61, max: 90 },
  D90_PLUS: { min: 91, max: null },
};

export const MoneyAnalytics = z.object({
  period: PeriodShape,
  previous: PeriodShape,
  /** Billed: sent invoices by issue date (VAT included). Received: cash by the day it came in. */
  months: z.array(
    z.object({ month: z.string(), billedKobo: Kobo, receivedKobo: Kobo, withheldKobo: Kobo }),
  ),
  billedKobo: Kobo,
  /** The VAT stored on those invoices, summed; never worked out from the total. */
  billedVatKobo: Kobo,
  invoicesIssued: Count,
  previousBilledKobo: Kobo,
  /** Cash received (not reversed); withholding tax deducted is separate. */
  receivedKobo: Kobo,
  withheldKobo: Kobo,
  previousReceivedKobo: Kobo,
  /** Today: total − (cash + withholding tax) on sent, part-paid and overdue invoices. */
  outstandingKobo: Kobo,
  outstandingCount: Count,
  overdueCount: Count,
  /**
   * "Settled so far": of the invoices issued in the period, cash + withholding tax recorded so far
   * against their total. Never over the total.
   */
  settledKobo: Kobo,
  ageing: z.array(z.object({ bucket: AgeBucket, kobo: Kobo, count: Count })),
  /** Top 10 by amount billed in the period. */
  topClients: z.array(
    z.object({ id: z.string(), name: z.string(), billedKobo: Kobo, outstandingKobo: Kobo }),
  ),
});
export type MoneyAnalytics = z.infer<typeof MoneyAnalytics>;

/** Which sections this person sees (the page asks first, then loads only those). */
export const AnalyticsAccess = z.object({
  sections: z.array(z.enum(['CASES', 'HEARINGS', 'WORKLOAD', 'MONEY'])),
});
export type AnalyticsAccess = z.infer<typeof AnalyticsAccess>;
