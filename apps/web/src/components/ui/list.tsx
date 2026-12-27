import { cn } from '@/lib/utils';

/** A card holding divided rows (cases, clients, members). */
export function ListCard({ className, ...props }: React.HTMLAttributes<HTMLUListElement>) {
  return (
    <ul
      className={cn(
        'divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-card',
        className,
      )}
      {...props}
    />
  );
}
