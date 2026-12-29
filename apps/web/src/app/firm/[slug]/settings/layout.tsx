'use client';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useFirm } from '@/components/firm/firm-context';
import { settingsGroups } from '@/components/settings/sections';
import { PageHeader } from '@/components/ui/page-header';
import { cn } from '@/lib/utils';

/**
 * Settings: on a computer, a section menu on the left (You; Firm for Admins) beside the page. On a
 * phone, /settings is the list of sections and each section has "Back to Settings".
 */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  const { firm } = useFirm();
  const active = usePathname().split('/settings/')[1]?.split('/')[0] ?? null;
  const groups = settingsGroups(firm.membership.role);
  const current = groups.flatMap((g) => g.sections).find((s) => s.key === active);
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Settings"
        description={
          firm.membership.role === 'ADMIN'
            ? `Your account, and ${firm.name}’s settings.`
            : 'Your account, notifications and sessions.'
        }
        className={cn('mb-4 lg:mb-6', active && 'hidden lg:block')}
      />
      <div className="lg:grid lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:gap-10">
        <nav aria-label="Settings" className="hidden lg:block">
          <div className="sticky top-20 space-y-6">
            {groups.map((g) => (
              <div key={g.label}>
                <p className="mb-1.5 px-3 text-[0.6875rem] font-semibold tracking-wider text-muted-foreground uppercase">
                  {g.label}
                </p>
                <ul className="space-y-0.5">
                  {g.sections.map((s) => {
                    const on = s.key === active;
                    return (
                      <li key={s.key}>
                        <Link
                          href={`/settings/${s.key}`}
                          aria-current={on ? 'page' : undefined}
                          className={cn(
                            'flex min-h-10 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            on
                              ? 'bg-emerald-strong/10 text-emerald-strong'
                              : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                          )}
                        >
                          <s.icon className="size-4 shrink-0" aria-hidden />
                          {s.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </nav>
        <div className="min-w-0 max-w-4xl">
          {active ? (
            <div className="mb-5 lg:hidden">
              <Link
                href="/settings"
                className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-emerald-strong hover:underline"
              >
                <ArrowLeft className="size-4" aria-hidden />
                Back to Settings
              </Link>
              <h1 className="font-display text-2xl font-semibold text-evergreen">
                {current?.label ?? 'Settings'}
              </h1>
            </div>
          ) : null}
          {children}
        </div>
      </div>
    </div>
  );
}
