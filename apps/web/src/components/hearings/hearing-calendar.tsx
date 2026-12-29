'use client';
import {
  addMonths,
  formatDateKey,
  formatMonth,
  formatTime,
  type HearingListItem,
  type HearingsCalendarResponse,
  lagosDateKey,
  monthGrid,
  monthOf,
  relativeDay,
} from '@gaskiya/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { errorText } from '@/components/cases/data';
import { HearingRow } from '@/components/hearings/hearing-row';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogHeader } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const WEEKDAYS = [
  ['Mon', 'Monday'],
  ['Tue', 'Tuesday'],
  ['Wed', 'Wednesday'],
  ['Thu', 'Thursday'],
  ['Fri', 'Friday'],
  ['Sat', 'Saturday'],
  ['Sun', 'Sunday'],
] as const;

/** Shown inside a day on wide screens; the rest are counted ("+2 more"). */
const CHIPS_PER_DAY = 3;

/** A word for every state but upcoming, so state never relies on colour alone. */
const STATE_WORD: Record<HearingListItem['state'], string | null> = {
  UPCOMING: null,
  DONE: 'Done',
  MISSING: 'No outcome',
  CANCELLED: 'Cancelled',
};

/**
 * Month view of hearings (Monday first, Lagos dates). Wide screens show the first few hearings
 * in each day, each a link to its case; phones show a count. Choosing a day opens its hearings in
 * a dialog (a sheet on phones), with the same rows and outcome buttons as the list.
 */
export function HearingCalendar({
  month,
  day,
  filters,
  onMonth,
  onDay,
}: {
  month: string;
  day: string | null;
  /** Court and person filters, as query parameters. */
  filters: URLSearchParams;
  onMonth: (month: string) => void;
  onDay: (day: string) => void;
}) {
  const today = lagosDateKey();
  const [open, setOpen] = useState(false);
  const qs = new URLSearchParams(filters);
  qs.set('month', month);
  const q = useQuery({
    queryKey: ['hearings', 'calendar', qs.toString()],
    queryFn: () => api<HearingsCalendarResponse>(`/hearings/calendar?${qs.toString()}`),
    placeholderData: keepPreviousData,
  });

  const byDay = new Map<string, HearingListItem[]>();
  for (const h of q.data?.month === month ? q.data.hearings : []) {
    byDay.set(h.date, [...(byDay.get(h.date) ?? []), h]);
  }
  const weeks = monthGrid(month);
  // The chosen day, or today when it's in this month, or the month's first day with hearings.
  const firstBusy = [...byDay.keys()].sort()[0];
  const selected =
    day && monthOf(day) === month
      ? day
      : monthOf(today) === month
        ? today
        : (firstBusy ?? `${month}-01`);
  const dayItems = byDay.get(selected) ?? [];
  const monthTotal = [...byDay.values()].reduce((n, l) => n + l.length, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-semibold" aria-live="polite">
          {formatMonth(month)}
          <span className="ml-2 font-sans text-sm font-normal text-muted-foreground">
            {q.data ? `${monthTotal} hearing${monthTotal === 1 ? '' : 's'}` : ''}
          </span>
        </h2>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={() => {
              onMonth(monthOf(today));
              onDay(today);
            }}
            disabled={monthOf(today) === month && selected === today}
          >
            Today
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={`Previous month, ${formatMonth(addMonths(month, -1))}`}
            onClick={() => onMonth(addMonths(month, -1))}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={`Next month, ${formatMonth(addMonths(month, 1))}`}
            onClick={() => onMonth(addMonths(month, 1))}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </div>

      {q.error ? <Alert>{errorText(q.error, 'Could not load the calendar.')}</Alert> : null}
      {q.data?.truncated ? (
        <Alert tone="info">
          This month has more hearings than the calendar can show. Use the list with a date range to
          see them all.
        </Alert>
      ) : null}

      <table
        className="w-full table-fixed border-separate border-spacing-0 overflow-hidden rounded-xl border border-border bg-card"
        aria-busy={q.isFetching}
      >
        <caption className="sr-only">
          Hearings in {formatMonth(month)}. Choose a day to see its hearings, or a hearing to open
          its case.
        </caption>
        <thead>
          <tr>
            {WEEKDAYS.map(([short, long]) => (
              <th
                key={short}
                scope="col"
                className="border-b border-border py-2 text-center text-[0.75rem] font-semibold tracking-wide text-muted-foreground uppercase"
              >
                <abbr title={long} className="no-underline">
                  {short}
                </abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]}>
              {week.map((d) => {
                const items = byDay.get(d) ?? [];
                const inMonth = monthOf(d) === month;
                const isToday = d === today;
                const isSelected = d === selected;
                const label = `${formatDateKey(d)}${isToday ? ', today' : ''}: ${
                  items.length
                    ? `${items.length} hearing${items.length === 1 ? '' : 's'}`
                    : 'no hearings'
                }`;
                return (
                  <td key={d} className="border-b border-l border-border p-0 first:border-l-0">
                    <div
                      className={cn(
                        'relative flex h-full min-h-14 flex-col gap-1 p-1 transition-colors hover:bg-muted/60 sm:p-1.5 lg:min-h-28',
                        !inMonth && 'bg-muted/30 text-muted-foreground',
                        isSelected && 'bg-success-bg/70 hover:bg-success-bg',
                      )}
                    >
                      {/* The whole cell opens the day; the hearing chips sit above it as links. */}
                      <button
                        type="button"
                        onClick={() => {
                          if (!inMonth) onMonth(monthOf(d));
                          onDay(d);
                          setOpen(true);
                        }}
                        aria-label={label}
                        aria-haspopup="dialog"
                        data-day={d}
                        className="absolute inset-0 focus-visible:z-20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      />
                      <span
                        className="pointer-events-none flex flex-col items-center gap-0.5 lg:flex-row lg:justify-between lg:gap-1"
                        aria-hidden
                      >
                        <span
                          className={cn(
                            'inline-flex size-7 items-center justify-center rounded-full text-sm',
                            isToday && 'bg-evergreen font-semibold text-ivory',
                            !isToday && isSelected && 'font-semibold text-emerald-strong',
                          )}
                        >
                          {Number(d.slice(8))}
                        </span>
                        {items.length ? (
                          <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-emerald-strong px-1.5 text-[0.6875rem] leading-5 font-semibold text-white lg:hidden">
                            {items.length}
                          </span>
                        ) : null}
                      </span>
                      <span className="pointer-events-none hidden space-y-1 lg:block">
                        {items.slice(0, CHIPS_PER_DAY).map((h) => (
                          <Link
                            key={h.id}
                            href={`/cases/${h.case.id}`}
                            title={`${h.time ? `${formatTime(h.time)} · ` : ''}${h.case.title}`}
                            aria-label={`${STATE_WORD[h.state] ? `${STATE_WORD[h.state]}: ` : ''}${h.time ? `${formatTime(h.time)}, ` : ''}${h.case.title}, ${formatDateKey(d)}`}
                            className={cn(
                              'pointer-events-auto relative z-10 block truncate rounded-md px-1.5 py-0.5 text-[0.75rem] leading-5 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                              h.state === 'UPCOMING' && 'bg-success-bg text-success-fg',
                              h.state === 'DONE' && 'bg-muted text-muted-foreground',
                              h.state === 'MISSING' && 'bg-warning-bg text-warning-fg',
                            )}
                          >
                            {STATE_WORD[h.state] ? (
                              <span className="font-semibold">{STATE_WORD[h.state]} · </span>
                            ) : null}
                            {h.time ? `${formatTime(h.time)} ` : ''}
                            {h.case.title}
                          </Link>
                        ))}
                        {items.length > CHIPS_PER_DAY ? (
                          <span
                            className="block px-1.5 text-[0.75rem] font-medium text-muted-foreground"
                            aria-hidden
                          >
                            +{items.length - CHIPS_PER_DAY} more
                          </span>
                        ) : null}
                      </span>
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          wide
          // Back to the day it came from (by date: choosing a day re-renders the grid).
          onCloseAutoFocus={(e) => {
            const back = document.querySelector<HTMLElement>(`button[data-day="${selected}"]`);
            if (back) {
              e.preventDefault();
              back.focus();
            }
          }}
        >
          <DialogHeader
            title={relativeDay(selected, today)}
            description={[
              relativeDay(selected, today) === formatDateKey(selected)
                ? null
                : formatDateKey(selected),
              `${dayItems.length} hearing${dayItems.length === 1 ? '' : 's'}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          />
          <DialogBody className="p-0">
            {dayItems.length ? (
              <ul
                aria-label={`Hearings on ${formatDateKey(selected)}`}
                className="divide-y divide-border"
              >
                {dayItems.map((h) => (
                  <HearingRow key={h.id} h={h} showDate={false} />
                ))}
              </ul>
            ) : (
              <EmptyState
                icon={CalendarDays}
                title="No hearings this day"
                hint="Choose another day, or add a hearing from a case page."
              />
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </div>
  );
}
