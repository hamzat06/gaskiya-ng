import { type CaseSummary, formatDate } from '@gaskiya/shared';

/**
 * What a case row says about its next hearing (decided 29 Dec 2026): the date, "Closed" for a
 * closed case, or "No date fixed" for an open case waiting for one.
 */
export function nextHearingText(c: Pick<CaseSummary, 'status' | 'nextHearingAt'>): string {
  if (c.nextHearingAt) return `Next hearing ${formatDate(c.nextHearingAt)}`;
  return c.status === 'CLOSED' ? 'Closed' : 'No date fixed';
}
