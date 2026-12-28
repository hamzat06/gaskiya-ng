'use client';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

/** Tabs that are real pages (each has its own address), underlined like the in-page tabs. */
export function RouteTabs({
  tabs,
  active,
  label,
}: {
  tabs: { href: string; label: React.ReactNode; key: string }[];
  active: string;
  label: string;
}) {
  // On a phone the row scrolls sideways: bring the current tab into view.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = nav.current;
    const on = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!row || !on) return;
    const left = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
    row.scrollLeft = Math.max(0, left);
  }, [active]);
  return (
    <nav ref={nav} aria-label={label} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1 border-b border-border">
        {tabs.map((t) => {
          const on = t.key === active;
          return (
            <li key={t.key}>
              <Link
                href={t.href}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'relative inline-flex h-11 items-center px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  on ? 'text-emerald-strong' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t.label}
                {on ? (
                  <span
                    aria-hidden
                    className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-emerald-strong"
                  />
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
