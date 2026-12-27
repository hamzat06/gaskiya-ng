import { CalendarDays } from 'lucide-react';
import { cn } from '@/lib/utils';

const part = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', ...opts }).format(new Date(iso));

/** A small calendar tile: month over day, in Lagos time. Empty tile when there is no date. */
export function DateBlock({ iso, className }: { iso: string | null; className?: string }) {
  if (!iso)
    return (
      <span
        aria-hidden
        className={cn(
          'inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-dashed border-border-strong text-muted-foreground',
          className,
        )}
      >
        <CalendarDays className="size-4" />
      </span>
    );
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-11 shrink-0 flex-col items-center justify-center rounded-lg bg-emerald-strong/10 leading-none text-emerald-strong',
        className,
      )}
    >
      <span className="text-[0.625rem] font-semibold tracking-wider uppercase">
        {part(iso, { month: 'short' })}
      </span>
      <span className="mt-0.5 text-base font-bold">{part(iso, { day: 'numeric' })}</span>
    </span>
  );
}
