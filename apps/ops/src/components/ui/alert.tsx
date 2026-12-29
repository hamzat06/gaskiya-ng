import { cn } from '@/lib/utils';

/** Messages always carry words, not colour alone (CLAUDE.md accessibility rule). */
export function Alert({
  tone = 'error',
  children,
  className,
}: {
  tone?: 'error' | 'info' | 'success' | 'warning';
  children: React.ReactNode;
  className?: string;
}) {
  const styles = {
    error: 'border-[#f1b8b2] bg-[#fdf1f0] text-destructive',
    info: 'border-border bg-white text-foreground',
    success: 'border-[#a9dcc4] bg-[#eef8f3] text-emerald-strong',
    warning: 'border-[#e9d3a0] bg-warning-bg text-warning-fg',
  }[tone];
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('rounded-md border px-3 py-2 text-sm', styles, className)}
    >
      {children}
    </div>
  );
}
