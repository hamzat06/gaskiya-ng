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
