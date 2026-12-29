import { DateKey } from '@gaskiya/shared';
import type { CellValue } from './read-workbook.js';

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const fail = <T>(error: string): Parsed<T> => ({ ok: false, error });

const MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
] as const;

const pad = (n: number) => String(n).padStart(2, '0');
const DATE_HELP = 'write the date as day/month/year, like 14/01/2027';

/** Excel's day 0 is 30 Dec 1899 (its leap-year bug included), in days since then. */
function fromSerial(serial: number): Date {
  return new Date(Date.UTC(1899, 11, 30) + Math.round(serial * 86_400_000));
}

function key(y: number, m: number, d: number): Parsed<string> {
  if (y < 100) y += 2000;
  const k = `${y}-${pad(m)}-${pad(d)}`;
  const r = DateKey.safeParse(k);
  return r.success
    ? ok(k)
    : fail(
        r.error.issues[0]?.message === 'Pick a real date'
          ? `${k.split('-').reverse().join('/')} isn’t a real date`
          : DATE_HELP,
      );
}

/**
 * A hearing date as a Lagos date key. Nigerian order: day/month/year. Excel dates (stored as dates
 * or as day numbers), 14/01/2027, 14-1-27, 14 Jan 2027, Tue 14 January 2027 and 2027-01-14 work.
 */
export function parseDate(v: CellValue): Parsed<string> {
  if (v instanceof Date) return key(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  const s = v.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(t.*)?$/.exec(s);
  if (m) return key(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{2}|\d{4})$/.exec(s);
  if (m) {
    const [d, mo, y] = [+m[1]!, +m[2]!, +m[3]!];
    if (mo > 12) return fail(`${DATE_HELP} (month ${mo} doesn’t exist)`);
    return key(y, mo, d);
  }
  m = /^(?:[a-z]{3,9} )?(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3,9})\.? (\d{2}|\d{4})$/.exec(s);
  if (m) {
    const mo = MONTHS.indexOf(m[2]!.slice(0, 3) as (typeof MONTHS)[number]);
    if (mo >= 0) return key(+m[3]!, mo + 1, +m[1]!);
  }
  // A day number from a cell Excel kept as a plain number.
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const d = fromSerial(Number(s));
    return key(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  return fail(DATE_HELP);
}

/** A time of day as "HH:mm": 09:30, 9.30, 9:30am, 2pm, 14:00, or an Excel time. */
export function parseTime(v: CellValue): Parsed<string> {
  const help = 'write the time like 09:30 or 2:30pm';
  if (v instanceof Date) return ok(`${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`);
  const s = v.trim().toLowerCase().replace(/\s+/g, '');
  if (/^0?\.\d+$/.test(s)) {
    const mins = Math.round(Number(s) * 1440);
    return ok(`${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`);
  }
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(am|pm)?$/.exec(s);
  if (!m) return fail(help);
  let h = +m[1]!;
  const min = m[2] ? +m[2] : 0;
  if (!m[2] && !m[3]) return fail(help);
  if (m[3]) {
    if (h < 1 || h > 12) return fail(help);
    h = (h % 12) + (m[3] === 'pm' ? 12 : 0);
  }
  if (h > 23 || min > 59) return fail(help);
  return ok(`${pad(h)}:${pad(min)}`);
}

export function parseYesNo(v: CellValue): Parsed<boolean> {
  const s = String(v).trim().toLowerCase();
  if (['yes', 'y', 'true', '1'].includes(s)) return ok(true);
  if (['no', 'n', 'false', '0'].includes(s)) return ok(false);
  return fail('write Yes or No');
}

/** Text of a cell (dates as day/month/year, for showing back). */
export function cellText(v: CellValue | undefined): string {
  if (v === undefined) return '';
  if (v instanceof Date)
    return `${pad(v.getUTCDate())}/${pad(v.getUTCMonth() + 1)}/${v.getUTCFullYear()}`;
  return v;
}
