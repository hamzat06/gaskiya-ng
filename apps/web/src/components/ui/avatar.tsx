import { cn } from '@/lib/utils';

export function initials(name: string): string {
  const parts = name
    .replace(/\(.*\)/, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return (
    ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1]![0] : '')).toUpperCase() ||
    '?'
  );
}

/** Initials in a circle. `tone="dark"` for the evergreen sidebar. */
export function Avatar({
  name,
  size = 'md',
  tone = 'light',
  className,
}: {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  tone?: 'light' | 'dark';
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-semibold select-none',
        { sm: 'size-7 text-[0.6875rem]', md: 'size-9 text-xs', lg: 'size-11 text-sm' }[size],
        tone === 'dark' ? 'bg-champagne text-evergreen' : 'bg-[#e2f0e9] text-emerald-strong',
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

/**
 * A few overlapping avatars, then "+N" for the rest, so a column stays the same width however
 * many people there are. The full list is in the label (screen readers) and the tooltip.
 */
export function AvatarStack({
  people,
  max = 2,
  className,
}: {
  people: { id: string; name: string }[];
  max?: number;
  className?: string;
}) {
  const names = people.map((p) => p.name).join(', ');
  if (!people.length) return <span className="text-[0.8125rem] text-muted-foreground">Nobody</span>;
  const shown = people.slice(0, max);
  const rest = people.length - shown.length;
  return (
    <span
      role="img"
      aria-label={`Assigned: ${names}`}
      title={names}
      className={cn('inline-flex shrink-0 items-center -space-x-1.5', className)}
    >
      {shown.map((p) => (
        <span key={p.id} className="flex shrink-0 rounded-full ring-2 ring-card">
          <Avatar name={p.name} size="sm" />
        </span>
      ))}
      {rest > 0 ? (
        <span
          aria-hidden
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[0.6875rem] font-semibold text-foreground ring-2 ring-card"
        >
          +{rest}
        </span>
      ) : null}
    </span>
  );
}
