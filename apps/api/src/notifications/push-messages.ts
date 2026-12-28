import { formatTime, type PushPayload } from '@gaskiya/shared';

export interface PushHearing {
  caseId: string;
  caseTitle: string;
  /** "09:30" or null when no time was set. */
  time: string | null;
  court: string | null;
}

/**
 * Hearing push text (decided 28 Dec 2026). Lock screens are public, so by default it says only
 * how many and when: "You have 2 hearings tomorrow", "Hearing at 9:30 am today". With "Show case
 * names" on, the case and court too. Never outcomes, notes or client names beyond the case title.
 * One hearing opens its case; several open Hearings for that day.
 */
export function hearingsPush(a: {
  day: 'today' | 'tomorrow';
  date: string;
  hearings: PushHearing[];
  showCaseNames: boolean;
  /** Admins see the whole firm on Hearings; the link narrows it to their own. */
  isAdmin: boolean;
}): PushPayload {
  const hs = [...a.hearings].sort((x, y) => (x.time ?? '99').localeCompare(y.time ?? '99'));
  const n = hs.length;
  const first = hs[0]!;
  const at = (t: string | null) => (t ? ` at ${formatTime(t)}` : '');
  const tag = `hearings-${a.day}-${a.date}`;
  const url =
    n === 1
      ? `/cases/${first.caseId}`
      : `/hearings?range=custom&from=${a.date}&to=${a.date}${a.isAdmin ? '&who=me' : ''}`;

  if (!a.showCaseNames) {
    const body =
      n === 1
        ? a.day === 'today'
          ? `Hearing${at(first.time)} today`
          : `Hearing tomorrow${at(first.time)}`
        : a.day === 'today'
          ? `You have ${n} hearings today${first.time ? `, first at ${formatTime(first.time)}` : ''}`
          : `You have ${n} hearings tomorrow`;
    return { title: 'Gaskiya', body, url, tag };
  }
  const line = (h: PushHearing) =>
    [h.time ? formatTime(h.time) : null, h.caseTitle, h.court].filter(Boolean).join(' · ');
  if (n === 1)
    return {
      title:
        a.day === 'today' ? `Hearing${at(first.time)} today` : `Hearing tomorrow${at(first.time)}`,
      body: [first.caseTitle, first.court].filter(Boolean).join(' · '),
      url,
      tag,
    };
  const shown = hs.slice(0, 3).map(line);
  if (n > 3) shown.push(`and ${n - 3} more`);
  return {
    title: `${n} hearings ${a.day}`,
    body: shown.join('\n'),
    url,
    tag,
  };
}
