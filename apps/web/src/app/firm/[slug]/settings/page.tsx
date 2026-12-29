'use client';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useFirm } from '@/components/firm/firm-context';
import { settingsGroups } from '@/components/settings/sections';

const DESKTOP = '(min-width: 1024px)';

/** Phones: the list of Settings sections. Computers have the menu beside it, so open Your account. */
export default function SettingsIndex() {
  const { firm } = useFirm();
  const router = useRouter();
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP);
    const go = () => mq.matches && router.replace('/settings/account');
    go();
    mq.addEventListener('change', go);
    return () => mq.removeEventListener('change', go);
  }, [router]);
  return (
    <div className="space-y-6 lg:hidden">
      {settingsGroups(firm.membership.role).map((g) => (
        <section key={g.label} aria-labelledby={`settings-${g.label}`}>
          <h2
            id={`settings-${g.label}`}
            className="mb-2 px-1 text-[0.6875rem] font-semibold tracking-wider text-muted-foreground uppercase"
          >
            {g.label}
          </h2>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-card">
            {g.sections.map((s) => (
              <li key={s.key}>
                <Link
                  href={`/settings/${s.key}`}
                  className="flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-strong/10 text-emerald-strong">
                    <s.icon className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{s.label}</span>
                    <span className="block text-[0.8125rem] text-muted-foreground">{s.hint}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
