'use client';
import type { OpsMe } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { Activity, Building2, Gauge, Inbox, LogOut, Server } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const NAV = [
  { href: '/', label: 'Dashboard', icon: Gauge },
  { href: '/firms', label: 'Firms', icon: Building2 },
  { href: '/operations', label: 'Operations', icon: Server },
  { href: '/enquiries', label: 'Enquiries', icon: Inbox },
  { href: '/activity', label: 'Activity', icon: Activity },
];

async function signOut() {
  await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
  window.location.assign('/login');
}

export function ConsoleShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<OpsMe>('/auth/me') });
  const active = (href: string) => (href === '/' ? path === '/' : path.startsWith(href));
  // Phone: the menu strip scrolls; keep the current page's item in view.
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>('[aria-current="page"]');
    const box = strip.current;
    if (!el || !box) return;
    const left = el.offsetLeft - box.offsetLeft;
    if (left < box.scrollLeft || left + el.offsetWidth > box.scrollLeft + box.clientWidth)
      box.scrollLeft = left - (box.clientWidth - el.offsetWidth) / 2;
  }, [path]);

  return (
    <div className="min-h-dvh lg:flex">
      <aside className="hidden w-60 shrink-0 bg-evergreen text-white lg:block">
        <div className="sticky top-0 flex h-dvh flex-col overflow-y-auto">
          <div className="px-5 pt-6 pb-5">
            <p className="font-display text-lg font-semibold tracking-[0.2em]">GASKIYA</p>
            <p className="text-[0.6875rem] font-semibold tracking-[0.12em] text-champagne uppercase">
              Operator console
            </p>
          </div>
          <nav aria-label="Console" className="flex-1 space-y-1 px-3">
            {NAV.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                aria-current={active(href) ? 'page' : undefined}
                className={cn(
                  'flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium text-white/80 hover:bg-evergreen-2 hover:text-white',
                  active(href) && 'bg-evergreen-2 text-white',
                )}
              >
                <Icon className="size-4" aria-hidden />
                {label}
              </Link>
            ))}
          </nav>
          <div className="border-t border-white/10 px-5 py-4 text-sm">
            <p className="font-medium">{me.data?.name ?? ' '}</p>
            <p className="truncate text-white/70">{me.data?.email ?? ' '}</p>
            <button
              type="button"
              onClick={() => void signOut()}
              className="mt-3 inline-flex min-h-11 items-center gap-2 font-medium text-white/85 hover:text-white"
            >
              <LogOut className="size-4" aria-hidden /> Sign out
            </button>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 border-b border-border bg-evergreen text-white lg:hidden">
          <div className="flex items-center justify-between px-4 py-3">
            <div>
              <p className="font-display text-base font-semibold tracking-[0.2em]">GASKIYA</p>
              <p className="text-[0.625rem] font-semibold tracking-[0.12em] text-champagne uppercase">
                Operator console
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="text-white hover:bg-evergreen-2 hover:text-white"
              onClick={() => void signOut()}
            >
              <LogOut aria-hidden /> Sign out
            </Button>
          </div>
          <nav ref={strip} aria-label="Console" className="flex gap-1 overflow-x-auto px-2 pb-2">
            {NAV.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                aria-current={active(href) ? 'page' : undefined}
                className={cn(
                  'inline-flex min-h-10 shrink-0 items-center rounded-full px-3 text-sm font-medium text-white/80',
                  active(href) && 'bg-white text-evergreen',
                )}
              >
                {label}
              </Link>
            ))}
          </nav>
        </header>
        <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
