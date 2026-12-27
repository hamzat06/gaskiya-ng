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
