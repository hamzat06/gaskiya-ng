import type { OpsDashboard } from '@gaskiya/shared';
import { ArrowRight, CircleCheck } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/**
 * Needs attention (decided 29 Dec 2026): what an operator should look at now, most urgent first.
 * Each level is written as a word; each item opens the firm or Operations.
 */
export function AttentionPanel({ attention }: { attention: OpsDashboard['attention'] }) {
  const { items, total } = attention;
  const urgent = items.some((i) => i.level === 'URGENT');
  return (
    <section aria-labelledby="attention-heading" className="mb-6">
      <Card className={cn('overflow-hidden', urgent && 'border-[#f1b8b2]')}>
        <CardHeader
          id="attention-heading"
          title={
            <span className="flex items-center gap-2">
              Needs attention
              {total ? (
                <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-danger-fg px-2 text-xs leading-5 font-bold text-white">
                  {total}
                </span>
              ) : null}
            </span>
          }
          description={
            total
              ? 'Most urgent first. Each item opens the firm or screen to deal with it.'
              : undefined
          }
        />
        {items.length ? (
          <ul className="divide-y divide-border">
            {items.map((i, n) => (
              <li
                key={`${i.kind}-${i.firm?.id ?? n}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 sm:flex-nowrap sm:px-6"
              >
                <Badge
                  tone={i.level === 'URGENT' ? 'danger' : 'warning'}
                  className="hidden w-16 shrink-0 justify-center sm:inline-flex"
                >
                  {i.level === 'URGENT' ? 'Urgent' : 'Check'}
                </Badge>
                <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                  {/* Phone: the level sits above the title, in line with the text. */}
                  <Badge
                    tone={i.level === 'URGENT' ? 'danger' : 'warning'}
                    className="mb-1 sm:hidden"
                  >
                    {i.level === 'URGENT' ? 'Urgent' : 'Check'}
                  </Badge>
                  <p className="text-sm font-semibold">{i.title}</p>
                  <p className="text-[0.8125rem] text-muted-foreground">{i.detail}</p>
                </div>
                <Link
                  href={i.href}
                  className="inline-flex min-h-8 items-center gap-1 text-[0.8125rem] font-semibold whitespace-nowrap text-emerald-strong hover:underline"
                >
                  {i.firm ? 'Open firm' : 'Operations'}{' '}
                  <ArrowRight className="size-3.5" aria-hidden />
                  <span className="sr-only">: {i.title}</span>
                </Link>
              </li>
            ))}
            {total > items.length ? (
              <li className="px-5 py-3 text-[0.8125rem] text-muted-foreground sm:px-6">
                +{total - items.length} more. Deal with these first; the rest show as they clear.
              </li>
            ) : null}
          </ul>
        ) : (
          <p className="flex items-center gap-2 px-5 py-4 text-sm sm:px-6">
            <CircleCheck className="size-4 text-emerald-strong" aria-hidden />
            Nothing needs you right now.
          </p>
        )}
      </Card>
    </section>
  );
}
