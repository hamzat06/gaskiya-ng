import { Briefcase } from 'lucide-react';
import { cn } from '@/lib/utils';

const part = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', ...opts }).format(new Date(iso));

/**
 * A case row's tile: the next hearing's month over day, in Lagos time. With no date, the cases
 * icon in a dashed tile (30 Dec 2026: rows that list cases show the cases icon).
 */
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
        <Briefcase className="size-4" />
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
