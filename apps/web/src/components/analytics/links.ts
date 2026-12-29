import { addDays, type AgeBucket, monthRange, type Period } from '@gaskiya/shared';

/** Links from a chart to the list behind it. Each list reads these keys from its address. */
type Params = Record<string, string | null | undefined>;

function url(path: string, params: Params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** A month's dates, cut to the period (the first and last months may be partial). */
export function monthInPeriod(month: string, p: Period): Period {
  const m = monthRange(month);
  return { from: m.from < p.from ? p.from : m.from, to: m.to > p.to ? p.to : m.to };
}

export const casesLink = {
  opened: (p: Period) => url('/cases', { openedFrom: p.from, openedTo: p.to }),
  closed: (p: Period) => url('/cases', { closedFrom: p.from, closedTo: p.to }),
  openNow: () => url('/cases', { open: '1' }),
  active: (p: Period, extra: Params) =>
    url('/cases', { activeFrom: p.from, activeTo: p.to, ...extra }),
  lawyerOpen: (id: string | null) =>
    url('/cases', id ? { open: '1', assigneeId: id } : { open: '1', unassigned: '1' }),
};

export const hearingsLink = {
  inDates: (p: Period, extra: Params = {}) =>
    url('/hearings', { view: 'all', range: 'custom', from: p.from, to: p.to, ...extra }),
  missing: (who?: string | null) => url('/hearings', { view: 'missing', who }),
  next30: (today: string, who?: string | null) =>
    url('/hearings', { range: 'custom', from: today, to: addDays(today, 29), who }),
};

export const invoicesLink = {
  issued: (p: Period, extra: Params = {}) =>
    url('/invoices', { status: 'ISSUED', issuedFrom: p.from, issuedTo: p.to, ...extra }),
  paid: (p: Period) => url('/invoices', { paidFrom: p.from, paidTo: p.to }),
  outstanding: () => url('/invoices', { status: 'OUTSTANDING' }),
  overdue: () => url('/invoices', { status: 'OVERDUE' }),
  age: (bucket: AgeBucket) => url('/invoices', { age: bucket }),
};
