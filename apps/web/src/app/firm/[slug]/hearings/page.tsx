'use client';
import {
  DATE_RANGE_LABEL,
  type DateRange,
  formatDateKey,
  type HearingListItem,
  type HearingsResponse,
  HearingView,
  lagosDateKey,
  monthOf,
  relativeDay,
  resolveDateRange,
} from '@gaskiya/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  CalendarCheck2,
  CalendarClock,
  CalendarDays,
  CircleAlert,
  History,
  List,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { Suspense, useState } from 'react';
import { errorText, useCourts, useDirectory } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { HearingCalendar } from '@/components/hearings/hearing-calendar';
import { HearingRow } from '@/components/hearings/hearing-row';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  SheetContent,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ListCard } from '@/components/ui/list';
import { ExportButton } from '@/components/exports/export-button';
import { PageHeader } from '@/components/ui/page-header';
import { Pager } from '@/components/ui/pager';
import { Select } from '@/components/ui/select';
import { ListSkeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import { useQueryState } from '@/lib/use-query-state';
import { cn } from '@/lib/utils';

const TABS: { view: HearingView; label: string; icon: typeof CalendarClock }[] = [
  { view: 'upcoming', label: 'Upcoming', icon: CalendarClock },
  { view: 'missing', label: 'Outcome missing', icon: CircleAlert },
  { view: 'past', label: 'Past', icon: History },
];

/** Quick date ranges that make sense for each tab. */
const RANGES: Record<HearingView, DateRange[]> = {
  upcoming: ['today', 'tomorrow', 'this-week', 'next-week', 'this-month', 'next-month'],
  missing: ['yesterday', 'this-week', 'last-week', 'this-month', 'last-month'],
  past: ['yesterday', 'this-week', 'last-week', 'this-month', 'last-month'],
  // Opened from Analytics with its own dates.
  all: [],
};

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
  all: { title: 'No hearings in these dates', hint: 'Cancelled hearings aren’t listed here.' },
};

/** "1 Jan – 15 Jan 2027", or one date. */
function rangeText(from: string, to: string) {
  if (from === to) return formatDateKey(from);
  return `${formatDateKey(from)} – ${formatDateKey(to)}`;
}

export default function HearingsPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={5} />}>
      <Hearings />
    </Suspense>
  );
}

/** Filters and the view live in the address, so Back and shared links keep them. */
function Hearings() {
  const { firm } = useFirm();
  const isAdmin = firm.membership.role === 'ADMIN';
  const { get, set } = useQueryState();

  const calendar = get('mode') === 'calendar';
  const view = HearingView.catch('upcoming').parse(get('view') || 'upcoming');
  const page = Math.max(1, Number(get('page')) || 1);
  const courts = useCourts();
  const directory = useDirectory();

  // Whose hearings (Admins): everyone, mine, or one colleague's.
  // `mine=1` is the older address for "My hearings" (bookmarks keep working).
  const who = isAdmin ? get('who') || (get('mine') === '1' ? 'me' : '') : '';
  const courtId = get('courtId');

  // Dates: a quick range that fits this tab, or chosen dates.
  const rawRange = get('range');
  const quick = RANGES[view].includes(rawRange as DateRange) ? (rawRange as DateRange) : null;
  const custom = rawRange === 'custom' && get('from') && get('to') && get('from') <= get('to');
  const dates = quick
    ? resolveDateRange(quick)
    : custom
      ? { from: get('from'), to: get('to') }
      : null;

  const filters = new URLSearchParams();
  if (who === 'me') filters.set('mine', 'true');
  else if (who) filters.set('assigneeId', who);
  if (courtId) filters.set('courtId', courtId);
  // From the Analytics adjournment chart.
  const adjourned = get('adjourned') === '1';
  if (adjourned) filters.set('adjourned', 'true');

  const listQuery = new URLSearchParams(filters);
  listQuery.set('view', view);
  if (dates) {
    listQuery.set('from', dates.from);
    listQuery.set('to', dates.to);
  }
  listQuery.set('page', String(page));
  const hearings = useQuery({
    queryKey: ['hearings', 'list', listQuery.toString()],
    queryFn: () => api<HearingsResponse>(`/hearings?${listQuery.toString()}`),
    placeholderData: keepPreviousData,
    enabled: !calendar,
  });
  const groups = groupByDay(hearings.data?.hearings ?? []);

  const [sheet, setSheet] = useState(false);
  const person = directory.data?.members.find((m) => m.membershipId === who);
  const chips: { label: string; clear: Record<string, null> }[] = [];
  if (!calendar && dates) {
    chips.push({
      label: `Dates: ${quick ? DATE_RANGE_LABEL[quick] : rangeText(dates.from, dates.to)}`,
      clear: { range: null, from: null, to: null },
    });
  }
  if (courtId) {
    chips.push({
      label: `Court: ${courts.data?.courts.find((c) => c.id === courtId)?.name ?? '…'}`,
      clear: { courtId: null },
    });
  }
  if (who) {
    chips.push({
      label: who === 'me' ? 'My hearings' : `Assigned: ${person?.fullName ?? '…'}`,
      clear: { who: null },
    });
  }
  if (adjourned) chips.push({ label: 'Adjourned only', clear: { adjourned: null } });
  const filtered = chips.length > 0;
  const sheetCount = (courtId ? 1 : 0) + (custom && !calendar ? 1 : 0);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Hearings"
        description={
          isAdmin
            ? 'Every hearing in the firm. Times are Lagos time.'
            : 'Hearings on cases you’re assigned to. Times are Lagos time.'
        }
        actions={
          <>
            {calendar ? null : <ExportButton kind="HEARINGS" filters={listQuery} />}
            <div
              role="group"
              aria-label="Show as"
              className="inline-flex rounded-lg border border-border-strong bg-card p-0.5"
            >
              {[
                { on: false, label: 'List', icon: List },
                { on: true, label: 'Calendar', icon: CalendarDays },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={calendar === o.on}
                  onClick={() => set({ mode: o.on ? 'calendar' : null, day: null })}
                  className={cn(
                    'inline-flex min-h-10 items-center gap-1.5 rounded-md px-3.5 text-[0.8125rem] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    calendar === o.on
                      ? 'bg-evergreen text-ivory'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <o.icon className="size-4" aria-hidden /> {o.label}
                </button>
              ))}
            </div>
          </>
        }
      />

      {calendar ? null : (
        <Tabs
          className="mb-3"
          value={view}
          onValueChange={(v) =>
            set({ view: v === 'upcoming' ? null : v, range: null, from: null, to: null })
          }
        >
          <TabsList aria-label="Which hearings">
            {TABS.map(({ view: v, label, icon: Icon }) => (
              <TabsTrigger key={v} value={v}>
                <Icon className="size-4" aria-hidden /> {label}
              </TabsTrigger>
            ))}
            {/* Analytics opens hearings on any day in its dates, past and coming. */}
            {view === 'all' ? (
              <TabsTrigger value="all">
                <CalendarDays className="size-4" aria-hidden /> Any day
              </TabsTrigger>
            ) : null}
          </TabsList>
        </Tabs>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {calendar ? null : (
          <Select
            aria-label="Dates"
            className="w-auto"
            value={quick ?? (custom ? 'custom' : '')}
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'custom') {
                setSheet(true);
                return;
              }
              set({ range: v || null, from: null, to: null });
            }}
          >
            <option value="">Any date</option>
            {RANGES[view].map((r) => (
              <option key={r} value={r}>
                {DATE_RANGE_LABEL[r]}
              </option>
            ))}
            <option value="custom">
              {custom ? rangeText(get('from'), get('to')) : 'Choose dates…'}
            </option>
          </Select>
        )}
        {isAdmin ? (
          <Select
            aria-label="Whose hearings"
            className="w-auto max-w-full"
            value={who}
            onChange={(e) => set({ who: e.target.value || null })}
          >
            <option value="">Everyone</option>
            <option value="me">My hearings</option>
            {directory.data?.members
              .filter((m) => !m.isYou)
              .map((m) => (
                <option key={m.membershipId} value={m.membershipId}>
                  {m.fullName}
                </option>
              ))}
          </Select>
        ) : null}
        <Button variant="outline" onClick={() => setSheet(true)} aria-haspopup="dialog">
          <SlidersHorizontal aria-hidden /> Filters
          {sheetCount ? (
            <span className="inline-flex size-5 items-center justify-center rounded-full bg-emerald-strong text-[0.6875rem] text-white">
              {sheetCount}
            </span>
          ) : null}
        </Button>
      </div>

      {chips.length ? (
        <div className="mb-4 flex flex-wrap items-center gap-2" aria-label="Filters on">
          {chips.map((c) => (
            <button
              key={c.label}
              type="button"
              onClick={() => set(c.clear)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-success-bg pr-2 pl-3 text-[0.8125rem] font-medium text-success-fg hover:bg-[#d6ede1]"
              aria-label={`Remove filter ${c.label}`}
            >
              {c.label}
              <X className="size-3.5" aria-hidden />
            </button>
          ))}
          <Button
            variant="link"
            className="text-[0.8125rem]"
            onClick={() =>
              set({ range: null, from: null, to: null, courtId: null, who: null, adjourned: null })
            }
          >
            Clear all
          </Button>
        </div>
      ) : null}

      {calendar ? (
        <HearingCalendar
          month={/^\d{4}-\d{2}$/.test(get('month')) ? get('month') : monthOf(lagosDateKey())}
          day={/^\d{4}-\d{2}-\d{2}$/.test(get('day')) ? get('day') : null}
          filters={filters}
          onMonth={(m) => set({ month: m === monthOf(lagosDateKey()) ? null : m, day: null })}
          onDay={(d) =>
            set({ day: d, month: monthOf(d) === monthOf(lagosDateKey()) ? null : monthOf(d) })
          }
        />
      ) : (
        <>
          {hearings.error ? (
            <Alert>{errorText(hearings.error, 'Could not load hearings.')}</Alert>
          ) : null}
          {hearings.isLoading ? <ListSkeleton rows={5} /> : null}
          {hearings.data && !hearings.data.hearings.length ? (
            filtered ? (
              <EmptyState
                icon={Search}
                title="No hearings match these filters"
                hint="Try other dates or fewer filters."
              />
            ) : (
              <EmptyState
                icon={view === 'missing' ? CalendarCheck2 : CalendarClock}
                {...EMPTY[view]}
              />
            )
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
        </>
      )}

      <Dialog open={sheet} onOpenChange={setSheet}>
        <SheetContent>
          <DialogHeader title="Filter hearings" description="Changes apply straight away." />
          <DialogBody className="space-y-5">
            <Field id="f-court" label="Court">
              <Select
                id="f-court"
                value={courtId}
                onChange={(e) => set({ courtId: e.target.value || null })}
              >
                <option value="">Any court</option>
                {courts.data?.courts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            {calendar ? null : (
              <ChooseDates
                key={`${get('from')}:${get('to')}`}
                from={custom ? get('from') : ''}
                to={custom ? get('to') : ''}
                onApply={(from, to) => set({ range: 'custom', from, to })}
                onClear={() => set({ range: null, from: null, to: null })}
              />
            )}
          </DialogBody>
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={!courtId && !custom}
              onClick={() => set({ courtId: null, range: null, from: null, to: null })}
            >
              Clear filters
            </Button>
            <Button onClick={() => setSheet(false)}>Show hearings</Button>
          </DialogFooter>
        </SheetContent>
      </Dialog>
    </div>
  );
}

/** A "from" and "to" date. Applied together, once both are set and in order. */
function ChooseDates({
  from: initialFrom,
  to: initialTo,
  onApply,
  onClear,
}: {
  from: string;
  to: string;
  onApply: (from: string, to: string) => void;
  onClear: () => void;
}) {
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const error = from && to && from > to ? 'The end date is before the start date' : '';
  const apply = (f: string, t: string) => {
    if (f && t && f <= t) onApply(f, t);
  };
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">Choose dates</legend>
      <div className="grid grid-cols-2 gap-3">
        <Field id="f-from" label="From">
          <Input
            id="f-from"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              apply(e.target.value, to);
            }}
          />
        </Field>
        <Field id="f-to" label="To" error={error || undefined}>
          <Input
            id="f-to"
            type="date"
            value={to}
            min={from || undefined}
            aria-invalid={!!error}
            onChange={(e) => {
              setTo(e.target.value);
              apply(from, e.target.value);
            }}
          />
        </Field>
      </div>
      {initialFrom || initialTo ? (
        <Button
          variant="link"
          className="px-0 text-[0.8125rem]"
          onClick={() => {
            setFrom('');
            setTo('');
            onClear();
          }}
        >
          Any date
        </Button>
      ) : null}
    </fieldset>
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
