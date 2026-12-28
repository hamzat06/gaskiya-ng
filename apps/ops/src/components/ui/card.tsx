import { cn } from '@/lib/utils';

/** White surface on the ivory page: hairline border, almost no shadow. */
export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-xl border border-border bg-card shadow-card', className)}
      {...props}
    />
  );
}

export function CardHeader({
  title,
  description,
  action,
  className,
  id,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4 sm:px-6',
        className,
      )}
    >
      <div className="min-w-0">
        <h2 id={id} className="font-sans text-[0.9375rem] font-semibold text-foreground">
          {title}
        </h2>
        {description ? (
          <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
    </div>
  );
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-5 py-4 sm:px-6 sm:py-5', className)} {...props} />;
}

/** Small uppercase label for groups of details. */
export function Eyebrow({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn(
        'text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase',
        className,
      )}
      {...props}
    />
  );
}
