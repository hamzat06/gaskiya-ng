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
export function addDays(dateKey: string, days: number): string {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Hearings with no time are treated as 09:00 Lagos for reminders and ordering. */
export const DEFAULT_HEARING_TIME = '09:00';

/** The UTC instant of a Lagos date and "HH:mm" time. */
export function lagosInstant(dateKey: string, time: string | null = null): Date {
  const [h, m] = (time ?? DEFAULT_HEARING_TIME).split(':').map(Number);
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) + ((h ?? 0) * 60 + (m ?? 0)) * 60_000 - LAGOS_OFFSET_MS);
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
