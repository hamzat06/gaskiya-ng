'use client';
import {
  type HearingListItem,
  type HearingsResponse,
  HearingView,
  relativeDay,
} from '@gaskiya/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CalendarCheck2, CalendarClock, CircleAlert, History } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { errorText } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { HearingRow } from '@/components/hearings/hearing-row';
import { Alert } from '@/components/ui/alert';
import { EmptyState } from '@/components/ui/empty-state';
import { ListCard } from '@/components/ui/list';
import { PageHeader } from '@/components/ui/page-header';
import { Pager } from '@/components/ui/pager';
import { ListSkeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const TABS: { view: HearingView; label: string; icon: typeof CalendarClock }[] = [
  { view: 'upcoming', label: 'Upcoming', icon: CalendarClock },
  { view: 'missing', label: 'Outcome missing', icon: CircleAlert },
  { view: 'past', label: 'Past', icon: History },
];

const EMPTY: Record<HearingView, { title: string; hint: string }> = {
  upcoming: {
    title: 'No hearings coming up',
    hint: 'Add a hearing from a case page. Everyone assigned is reminded the day before.',
  },
  missing: {
    title: 'Every outcome is recorded',
    hint: 'Past hearings with no outcome show up here.',
  },
  past: { title: 'No past hearings', hint: 'Hearings move here after their day.' },
};

export default function HearingsPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={5} />}>
      <Hearings />
    </Suspense>
  );
}

function Hearings() {
  const { firm } = useFirm();
  const isAdmin = firm.membership.role === 'ADMIN';
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const view = HearingView.catch('upcoming').parse(params.get('view') ?? 'upcoming');
  const mine = isAdmin && params.get('mine') === '1';
  const page = Math.max(1, Number(params.get('page')) || 1);

  const set = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const hearings = useQuery({
    queryKey: ['hearings', view, mine, page],
    queryFn: () => api<HearingsResponse>(`/hearings?view=${view}&mine=${mine}&page=${page}`),
    placeholderData: keepPreviousData,
  });
  const groups = groupByDay(hearings.data?.hearings ?? []);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Hearings"
        description={
          isAdmin
            ? 'Every hearing in the firm. Times are Lagos time.'
            : 'Hearings on cases you’re assigned to. Times are Lagos time.'
        }
      />

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <Tabs
          value={view}
          onValueChange={(v) => set({ view: v === 'upcoming' ? null : v, page: null })}
        >
          <TabsList aria-label="Which hearings">
            {TABS.map(({ view: v, label, icon: Icon }) => (
              <TabsTrigger key={v} value={v}>
                <Icon className="size-4" aria-hidden /> {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {isAdmin ? (
          <div
            role="group"
            aria-label="Whose hearings"
            className="inline-flex rounded-full border border-border-strong bg-card p-0.5"
          >
            {[
              { on: false, label: 'Everyone' },
              { on: true, label: 'My hearings' },
            ].map((o) => (
              <button
                key={o.label}
                type="button"
                aria-pressed={mine === o.on}
                onClick={() => set({ mine: o.on ? '1' : null, page: null })}
                className={cn(
                  'min-h-9 rounded-full px-3.5 text-[0.8125rem] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  mine === o.on
                    ? 'bg-evergreen text-ivory'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {hearings.error ? (
        <Alert>{errorText(hearings.error, 'Could not load hearings.')}</Alert>
      ) : null}
      {hearings.isLoading ? <ListSkeleton rows={5} /> : null}
      {hearings.data && !hearings.data.hearings.length ? (
        <EmptyState icon={view === 'missing' ? CalendarCheck2 : CalendarClock} {...EMPTY[view]} />
      ) : null}

      <div className="space-y-6" aria-busy={hearings.isFetching}>
        {groups.map((g) => (
          <section key={g.date} aria-labelledby={`day-${g.date}`}>
            <h2
              id={`day-${g.date}`}
              className="mb-2 flex items-center gap-2 font-sans text-[0.8125rem] font-semibold tracking-wide text-muted-foreground uppercase"
            >
              {relativeDay(g.date)}
              <span className="font-normal normal-case">
                · {g.items.length} hearing{g.items.length === 1 ? '' : 's'}
              </span>
            </h2>
            <ListCard>
              {g.items.map((h) => (
                <HearingRow key={h.id} h={h} showDate={false} />
              ))}
            </ListCard>
          </section>
        ))}
      </div>

      <div className="mt-4">
        <Pager
          page={page}
          hasMore={!!hearings.data?.hasMore}
          onPage={(p) => set({ page: p === 1 ? null : String(p) })}
        />
      </div>
    </div>
  );
}

function groupByDay(items: HearingListItem[]) {
  const groups: { date: string; items: HearingListItem[] }[] = [];
  for (const h of items) {
    const last = groups.at(-1);
    if (last?.date === h.date) last.items.push(h);
    else groups.push({ date: h.date, items: [h] });
  }
  return groups;
}
