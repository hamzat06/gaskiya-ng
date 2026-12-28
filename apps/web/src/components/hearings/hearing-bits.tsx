import {
  formatDateKey,
  formatTime,
  type Hearing,
  HEARING_PURPOSE_LABEL,
  type HearingState,
  lagosDateKey,
  relativeDay,
} from '@gaskiya/shared';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

type Purposeful = Pick<Hearing, 'purpose' | 'purposeDetail'>;

/** "Mention", or the words given for "Other". */
export function purposeText(h: Purposeful) {
  return h.purpose === 'OTHER' && h.purposeDetail
    ? h.purposeDetail
    : HEARING_PURPOSE_LABEL[h.purpose];
}

/** "9:30 am", or "Time not set". */
export function timeText(time: string | null) {
  return time ? formatTime(time) : 'Time not set';
}

/** "Today, 9:30 am" / "Tue 14 Jan 2027" — the day in words, with the time when there is one. */
export function whenText(h: Pick<Hearing, 'date' | 'time'>) {
  return `${relativeDay(h.date)}${h.time ? `, ${formatTime(h.time)}` : ''}`;
}

const STATE: Record<HearingState, { label: string; tone: BadgeTone }> = {
  UPCOMING: { label: 'Upcoming', tone: 'info' },
  DONE: { label: 'Outcome recorded', tone: 'success' },
  MISSING: { label: 'Outcome missing', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

/** Always the word; the colour is only a hint. */
export function HearingStateBadge({ h }: { h: Pick<Hearing, 'state' | 'date' | 'adjourned'> }) {
  if (h.state === 'UPCOMING' && h.date === lagosDateKey())
    return <Badge tone="warning">Today</Badge>;
  if (h.state === 'DONE' && h.adjourned) return <Badge tone="warning">Adjourned</Badge>;
  const s = STATE[h.state];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

const part = (dateKey: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(
    new Date(`${dateKey}T12:00:00Z`),
  );

/** Calendar tile for a hearing: month, day and (if set) the time underneath. */
export function HearingTile({
  h,
  className,
}: {
  h: Pick<Hearing, 'date' | 'time' | 'state'>;
  className?: string;
}) {
  const tone =
    h.state === 'MISSING'
      ? 'bg-danger-bg text-danger-fg'
      : h.state === 'DONE'
        ? 'bg-muted text-muted-foreground'
        : 'bg-emerald-strong/10 text-emerald-strong';
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex w-14 shrink-0 flex-col items-center justify-center rounded-lg py-1.5 leading-none',
        tone,
        className,
      )}
    >
      <span className="text-[0.625rem] font-semibold tracking-wider uppercase">
        {part(h.date, { month: 'short' })}
      </span>
      <span className="mt-0.5 text-lg font-bold">{part(h.date, { day: 'numeric' })}</span>
      {h.time ? (
        <span className="mt-1 text-[0.625rem] font-semibold">{formatTime(h.time)}</span>
      ) : null}
    </span>
  );
}

/** Screen-reader sentence for a hearing tile. */
export function hearingLabel(h: Pick<Hearing, 'date' | 'time' | 'purpose' | 'purposeDetail'>) {
  return `${purposeText(h)}, ${formatDateKey(h.date)}${h.time ? ` at ${formatTime(h.time)}` : ''}`;
}
