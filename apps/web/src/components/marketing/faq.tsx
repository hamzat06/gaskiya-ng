import { ChevronDown } from 'lucide-react';

export type FaqItem = { q: string; a: React.ReactNode };

/** Questions and answers as native disclosure widgets: keyboard and screen-reader friendly, no JS. */
export function Faq({ items }: { items: FaqItem[] }) {
  return (
    <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      {items.map((item) => (
        <details key={item.q} className="group">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 font-medium hover:bg-muted/60 [&::-webkit-details-marker]:hidden">
            {item.q}
            <ChevronDown
              aria-hidden
              className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="px-5 pb-5 text-muted-foreground">{item.a}</div>
        </details>
      ))}
    </div>
  );
}
