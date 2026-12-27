'use client';
import type { CurrentFirmResponse, MeResponse } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { AuthCard } from '@/components/auth/auth-card';
import { Logo } from '@/components/brand/logo';
import { FirmContext } from '@/components/firm/firm-context';
import { FirmSwitcher } from '@/components/firm/firm-switcher';
import { Button } from '@/components/ui/button';
import { api, ApiError, goToLogin } from '@/lib/api';
import { apexUrl } from '@/lib/urls';
import { cn } from '@/lib/utils';

// The proxy rewrites {slug}.gaskiya.ng/x to /firm/{slug}/x, so links inside the firm are
// written as the browser sees them ("/", "/settings/sessions"), not with the /firm prefix.
const NAV: { href: string; label: string; adminOnly?: boolean }[] = [
  { href: '/', label: 'Dashboard' },
  { href: '/cases', label: 'Cases' },
  { href: '/clients', label: 'Clients' },
  { href: '/settings/members', label: 'Members', adminOnly: true },
  { href: '/trash', label: 'Trash', adminOnly: true },
  { href: '/settings/account', label: 'Your account' },
  { href: '/settings/sessions', label: 'Sessions' },
];

async function logout() {
  await api('/auth/logout', { method: 'POST', noRefresh: true }).catch(() => undefined);
  window.location.assign(apexUrl('/login'));
}

export default function FirmLayout({ children }: { children: ReactNode }) {
  const firm = useQuery({
    queryKey: ['firm', 'current'],
    queryFn: () => api<CurrentFirmResponse>('/firms/current'),
    retry: false,
  });
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('/me'), retry: false });

  const error = firm.error ?? me.error;
  const code = error instanceof ApiError ? error.code : null;

  useEffect(() => {
    if (!(error instanceof ApiError)) return;
    if (error.status === 401) goToLogin();
    else if (code === 'EMAIL_NOT_VERIFIED') window.location.assign(apexUrl('/verify'));
  }, [error, code]);

  if (code === 'NO_FIRM_ACCESS') return <NoAccess />;
  if (
    error &&
    !(error instanceof ApiError && (error.status === 401 || code === 'EMAIL_NOT_VERIFIED'))
  ) {
    return (
      <AuthCard
        title="Something went wrong"
        subtitle="We couldn't load this firm. Check your connection and try again."
      >
        <Button className="w-full" onClick={() => window.location.reload()}>
          Try again
        </Button>
      </AuthCard>
    );
  }
  if (!firm.data || !me.data) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-ivory" role="status">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </div>
    );
  }

  return (
    <FirmContext.Provider value={{ firm: firm.data, me: me.data }}>
      <Shell firm={firm.data} me={me.data}>
        {children}
      </Shell>
    </FirmContext.Provider>
  );
}

function NoAccess() {
  return (
    <AuthCard
      title="You don't have access to this firm"
      subtitle="Ask the firm's admin for an invite, or log in with a different account."
    >
      <div className="grid gap-2">
        <Button asChild className="w-full">
          <a href={apexUrl('/login')}>Log in</a>
        </Button>
        <Button variant="ghost" className="w-full" onClick={logout}>
          Log out
        </Button>
      </div>
    </AuthCard>
  );
}

function Shell({
  firm,
  me,
  children,
}: {
  firm: CurrentFirmResponse;
  me: MeResponse;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const raw = usePathname();
  // The App Router sees the rewritten path; strip /firm/{slug} to match our nav links.
  const pathname = raw.replace(new RegExp(`^/firm/${firm.slug}`), '') || '/';

  const nav = (
    <nav aria-label="Main" className="flex flex-col gap-1">
      {NAV.filter((item) => !item.adminOnly || firm.membership.role === 'ADMIN').map((item) => {
        const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setMenuOpen(false)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex min-h-11 items-center rounded-md px-3 text-sm text-ivory hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne',
              active && 'bg-white/10 font-medium',
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );

  const sidebar = (
    <div className="flex h-full flex-col gap-6 p-4">
      <Logo surface="dark" size="sm" className="hidden md:inline-flex" />
      <FirmSwitcher firms={me.firms} currentFirmId={firm.id} />
      {nav}
      <div className="mt-auto border-t border-white/10 pt-4">
        <p className="truncate text-sm text-ivory">{me.user.fullName}</p>
        <p className="truncate text-xs text-ivory/75">{me.user.email}</p>
        <button
          type="button"
          onClick={logout}
          className="mt-3 min-h-11 w-full rounded-md px-3 text-left text-sm text-ivory hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne"
        >
          Log out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh bg-ivory md:flex">
      {/* Phone: top bar with a menu button. */}
      <header className="sticky top-0 z-20 flex items-center justify-between bg-evergreen px-4 py-3 md:hidden">
        <Logo surface="dark" size="sm" />
        <button
          type="button"
          aria-expanded={menuOpen}
          aria-controls="mobile-menu"
          onClick={() => setMenuOpen((o) => !o)}
          className="min-h-11 rounded-md px-3 text-sm text-ivory hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne"
        >
          {menuOpen ? 'Close' : 'Menu'}
        </button>
      </header>
      {menuOpen ? (
        <div id="mobile-menu" className="bg-evergreen md:hidden">
          {sidebar}
        </div>
      ) : null}
      <aside className="hidden w-64 shrink-0 bg-evergreen md:sticky md:top-0 md:block md:h-dvh">
        {sidebar}
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8">{children}</main>
    </div>
  );
}
