import { z } from 'zod';

/** Display dates (CLAUDE.md: "Tue 14 Jan 2027", in Lagos time). Stored values are always UTC. */
const TZ = 'Africa/Lagos';

/** "Tue 14 Jan 2027", in Lagos time. */
export function formatDate(iso: string | Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('weekday')} ${get('day')} ${get('month')} ${get('year')}`;
}

/** "Tue 14 Jan 2027, 09:30", in Lagos time. */
export function formatDateTime(iso: string | Date): string {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
  return `${formatDate(iso)}, ${time}`;
}

const DAY_MS = 86_400_000;
const LAGOS_OFFSET_MS = 3_600_000; // UTC+1 all year; Nigeria has no daylight saving.

/** A calendar date in Lagos, "2027-01-14". */
export function lagosDateKey(at: string | Date = new Date()): string {
  return new Date(new Date(at).getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);
}

/** `dateKey` plus `days`, as a calendar date. */
/** Whole days from date key `a` to date key `b` (negative when `b` is earlier). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function addDays(dateKey: string, days: number): string {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Hearings with no time are treated as 09:00 Lagos for reminders and ordering. */
export const DEFAULT_HEARING_TIME = '09:00';

/** The UTC instant of a Lagos date and "HH:mm" time. */
export function lagosInstant(dateKey: string, time: string | null = null): Date {
  const [h, m] = (time ?? DEFAULT_HEARING_TIME).split(':').map(Number);
  return new Date(
    Date.parse(`${dateKey}T00:00:00Z`) + ((h ?? 0) * 60 + (m ?? 0)) * 60_000 - LAGOS_OFFSET_MS,
  );
}

/** "Today", "Tomorrow", "Yesterday" or "Tue 14 Jan 2027" for a Lagos calendar date. */
export function relativeDay(dateKey: string, today = lagosDateKey()): string {
  if (dateKey === today) return 'Today';
  if (dateKey === addDays(today, 1)) return 'Tomorrow';
  if (dateKey === addDays(today, -1)) return 'Yesterday';
  return formatDateKey(dateKey);
}

/** "Tue 14 Jan 2027" for a calendar date with no time. */
export function formatDateKey(dateKey: string): string {
  return formatDate(lagosInstant(dateKey, '12:00'));
}

/** "9:30 am" from "09:30". */
export function formatTime(time: string): string {
  const [h = 0, m = 0] = time.split(':').map(Number);
  const suffix = h < 12 ? 'am' : 'pm';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, '0')} ${suffix}`;
}

// ───────────── Calendar ranges (hearings filters and month view) ─────────────

/** 1 = Monday … 7 = Sunday, for a calendar date. */
export function isoWeekday(dateKey: string): number {
  const d = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** The Monday of the week holding `dateKey` (Nigerian calendars start the week on Monday). */
export function startOfWeek(dateKey: string): string {
  return addDays(dateKey, 1 - isoWeekday(dateKey));
}

/** "2027-01" for a calendar date. */
export const monthOf = (dateKey: string) => dateKey.slice(0, 7);

/** First and last calendar dates of a month, "2027-01" → ["2027-01-01", "2027-01-31"]. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

/** `month` moved by `n` months, "2027-01" + 1 → "2027-02". */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

/** "January 2027". */
export function formatMonth(month: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T12:00:00Z`));
}

/** Quick date ranges for the hearings list. */
export const DATE_RANGES = [
  'today',
  'tomorrow',
  'this-week',
  'next-week',
  'this-month',
  'next-month',
  'yesterday',
  'last-week',
  'last-month',
] as const;
export type DateRange = (typeof DATE_RANGES)[number];

export const DATE_RANGE_LABEL: Record<DateRange, string> = {
  today: 'Today',
  tomorrow: 'Tomorrow',
  'this-week': 'This week',
  'next-week': 'Next week',
  'this-month': 'This month',
  'next-month': 'Next month',
  yesterday: 'Yesterday',
  'last-week': 'Last week',
  'last-month': 'Last month',
};

/** The calendar dates a quick range covers, in Lagos, as of `today`. */
export function resolveDateRange(
  range: DateRange,
  today = lagosDateKey(),
): { from: string; to: string } {
  const week = startOfWeek(today);
  const month = monthOf(today);
  switch (range) {
    case 'today':
      return { from: today, to: today };
    case 'tomorrow':
      return { from: addDays(today, 1), to: addDays(today, 1) };
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'this-week':
      return { from: week, to: addDays(week, 6) };
    case 'next-week':
      return { from: addDays(week, 7), to: addDays(week, 13) };
    case 'last-week':
      return { from: addDays(week, -7), to: addDays(week, -1) };
    case 'this-month':
      return monthRange(month);
    case 'next-month':
      return monthRange(addMonths(month, 1));
    case 'last-month':
      return monthRange(addMonths(month, -1));
  }
}

/** The six Monday-to-Sunday weeks shown for a month (leading and trailing days included). */
export function monthGrid(month: string): string[][] {
  const start = startOfWeek(monthRange(month).from);
  return Array.from({ length: 6 }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)),
  );
}

/**
 * True for a Saturday or Sunday. A date key is already a Lagos calendar date, so its weekday is
 * the Lagos weekday. Hearing forms warn on these (28 Dec 2026); nothing refuses them.
 */
export function isWeekendDateKey(key: string): boolean {
  const day = new Date(`${key}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

/**
 * Nigeria's fixed-date public holidays, as MM-DD (decided 29 Dec 2026). Hearing forms warn on these
 * like weekends; nothing refuses them. Movable holidays (Easter, Eid) aren't here: LATER.md.
 */
export const NIGERIA_FIXED_HOLIDAYS: Readonly<Record<string, string>> = {
  '01-01': 'New Year’s Day',
  '05-01': 'Workers’ Day',
  '06-12': 'Democracy Day',
  '10-01': 'Independence Day',
  '12-25': 'Christmas Day',
  '12-26': 'Boxing Day',
};

/** The holiday's name when a Lagos date key is a fixed-date public holiday, otherwise null. */
export function publicHolidayName(key: string): string | null {
  return NIGERIA_FIXED_HOLIDAYS[key.slice(5, 10)] ?? null;
}

/** A calendar date, "2027-01-14". */
export const DateKey = z
  .string({ error: 'Pick a date' })
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, 'Pick a real date')
  .refine((v) => v >= '2000-01-01' && v <= '2100-12-31', 'Pick a date between 2000 and 2100');
