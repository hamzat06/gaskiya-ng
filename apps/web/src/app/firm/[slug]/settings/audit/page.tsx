'use client';
import {
  addDays,
  AUDIT_AREA_LABEL,
  AUDIT_AREAS,
  type AuditArea,
  type AuditEntry,
  type AuditPeopleResponse,
  type AuditResponse,
  formatDateKey,
  lagosDateKey,
} from '@gaskiya/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { History, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo } from 'react';
import { errorText } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ListSkeleton } from '@/components/ui/skeleton';
import { Select } from '@/components/ui/select';
import { api } from '@/lib/api';

const PERIODS = {
  any: 'Any time',
  today: 'Today',
  '7': 'Last 7 days',
  '30': 'Last 30 days',
  custom: 'Choose dates',
} as const;
type Period = keyof typeof PERIODS;

/** Settings → Audit log (Admins): who did what in the firm, and when. Nobody can edit it. */
export default function AuditPage() {
  return (
    <Suspense>
      <AuditLog />
    </Suspense>
  );
}

function AuditLog() {
  const { firm } = useFirm();
  const isAdmin = firm.membership.role === 'ADMIN';
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const period = (params.get('period') as Period | null) ?? 'any';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const userId = params.get('person') ?? '';
  const area = (params.get('area') as AuditArea | null) ?? '';
  const record = params.get('record') ?? '';
  const recordId = params.get('recordId') ?? '';

  /** Changes the filters in the address, so a filtered view can be shared or reloaded. */
  const set = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    router.replace(`${pathname}${next.size ? `?${next}` : ''}`, { scroll: false });
  };

  const query = useMemo(() => {
    const q = new URLSearchParams();
    const today = lagosDateKey();
    if (period === 'today') q.set('from', today);
    if (period === '7') q.set('from', addDays(today, -6));
    if (period === '30') q.set('from', addDays(today, -29));
    if (period === 'custom') {
      if (from) q.set('from', from);
      if (to && (!from || from <= to)) q.set('to', to);
    }
    if (userId) q.set('userId', userId);
    if (area) q.set('area', area);
    if (record && recordId) {
      q.set('record', record);
      q.set('recordId', recordId);
    }
    return q.toString();
  }, [period, from, to, userId, area, record, recordId]);

  const people = useQuery({
    queryKey: ['audit', 'people'],
    queryFn: () => api<AuditPeopleResponse>('/audit/people'),
    enabled: isAdmin,
  });
  const log = useInfiniteQuery({
    queryKey: ['audit', query],
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams(query);
      if (pageParam) q.set('cursor', pageParam);
      return api<AuditResponse>(`/audit${q.size ? `?${q}` : ''}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: isAdmin,
  });

  if (!isAdmin) return <Alert>Only Admins can see the audit log.</Alert>;

  const entries = log.data?.pages.flatMap((p) => p.entries) ?? [];
  const filtered = !!(query || period !== 'any');
  const dateError = period === 'custom' && from && to && from > to;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Audit log"
          description="Every change in the firm, with who made it, when and from where. Nobody can edit or delete these entries, Admins included."
        />
        <div className="grid gap-3 px-5 py-4 sm:grid-cols-3 sm:px-6">
          <Field id="audit-period" label="When">
            <Select
              id="audit-period"
              value={period}
              onChange={(e) =>
                set({
                  period: e.target.value === 'any' ? null : e.target.value,
                  from: null,
                  to: null,
                })
              }
            >
              {Object.entries(PERIODS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="audit-person" label="Person">
            <Select
              id="audit-person"
              value={userId}
              onChange={(e) => set({ person: e.target.value || null })}
            >
              <option value="">Everyone</option>
              {people.data?.people.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="audit-area" label="Area">
            <Select
              id="audit-area"
              value={area}
              onChange={(e) => set({ area: e.target.value || null })}
            >
              <option value="">Everything</option>
              {AUDIT_AREAS.map((a) => (
                <option key={a} value={a}>
                  {AUDIT_AREA_LABEL[a]}
                </option>
              ))}
            </Select>
          </Field>
          {period === 'custom' ? (
            <>
              <Field id="audit-from" label="From">
                <Input
                  id="audit-from"
                  type="date"
                  value={from}
                  max={lagosDateKey()}
                  onChange={(e) => set({ from: e.target.value || null })}
                />
              </Field>
              <Field
                id="audit-to"
                label="To"
                error={dateError ? 'The end date is before the start date' : undefined}
              >
                <Input
                  id="audit-to"
                  type="date"
                  value={to}
                  min={from || undefined}
                  max={lagosDateKey()}
                  aria-invalid={!!dateError}
                  onChange={(e) => set({ to: e.target.value || null })}
                />
              </Field>
            </>
          ) : null}
        </div>
        {record && recordId ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3 text-sm sm:px-6">
            <span className="text-muted-foreground">History of</span>
            <span className="font-medium">this {record}</span>
            <Button variant="ghost" size="sm" onClick={() => set({ record: null, recordId: null })}>
              <X aria-hidden /> Show everything
            </Button>
          </div>
        ) : null}
      </Card>

      {log.error ? (
        <Alert>{errorText(log.error, 'Could not load the audit log.')}</Alert>
      ) : log.isPending ? (
        <ListSkeleton rows={6} />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={History}
          title={filtered ? 'Nothing matches these filters' : 'Nothing recorded yet'}
          hint={filtered ? 'Try a longer period, or another person or area.' : undefined}
        />
      ) : (
        <>
          <DayGroups entries={entries} />
          {log.hasNextPage ? (
            <div className="flex justify-center">
              <Button
                variant="outline"
                onClick={() => void log.fetchNextPage()}
                disabled={log.isFetchingNextPage}
              >
                {log.isFetchingNextPage ? 'Loading…' : 'Older entries'}
              </Button>
            </div>
          ) : (
            <p className="text-center text-sm text-muted-foreground">That’s everything.</p>
          )}
        </>
      )}
    </div>
  );
}

/** Entries under a heading per Lagos day: "Today", "Mon 28 Dec 2026". */
function DayGroups({ entries }: { entries: AuditEntry[] }) {
  const today = lagosDateKey();
  const groups: { day: string; items: AuditEntry[] }[] = [];
  for (const e of entries) {
    const day = lagosDateKey(e.at);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.items.push(e);
    else groups.push({ day, items: [e] });
  }
  return (
    <div className="space-y-5">
      {groups.map((g) => (
        <section key={g.day} aria-label={formatDateKey(g.day)}>
          <h3 className="mb-2 text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
            {g.day === today
              ? 'Today'
              : g.day === addDays(today, -1)
                ? 'Yesterday'
                : formatDateKey(g.day)}
          </h3>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-card">
            {g.items.map((e) => (
              <Row key={e.id} e={e} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const timeOf = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Africa/Lagos',
  }).format(new Date(iso));

function Row({ e }: { e: AuditEntry }) {
  const failed = e.action === 'firm.sign_in_failed';
  return (
    <li className="flex gap-3 px-4 py-3 sm:gap-4 sm:px-5">
      <time
        dateTime={e.at}
        className="w-11 shrink-0 pt-0.5 text-sm font-medium text-muted-foreground tabular-nums"
      >
        {timeOf(e.at)}
      </time>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm">
          <span className="font-semibold">{e.actor.name}</span>{' '}
          <span className="text-muted-foreground">·</span> {e.sentence}
          {failed ? (
            <Badge tone="warning" className="ml-2 align-middle">
              Failed
            </Badge>
          ) : null}
        </p>
        {e.record ? (
          <p className="truncate text-sm">
            {e.record.name === null ? (
              <span className="text-muted-foreground">No longer exists</span>
            ) : e.record.href ? (
              <Link
                href={e.record.href}
                className="font-medium text-emerald-strong hover:underline"
              >
                {e.record.name}
              </Link>
            ) : (
              <span className="font-medium">{e.record.name}</span>
            )}
            {e.record.trashed ? (
              <Badge tone="neutral" className="ml-2 align-middle">
                In trash
              </Badge>
            ) : null}
          </p>
        ) : null}
        {e.details.length ? (
          <p className="text-[0.8125rem] text-muted-foreground">{e.details.join(' · ')}</p>
        ) : null}
        {e.ip ? <p className="text-xs text-muted-foreground">From {e.ip}</p> : null}
      </div>
    </li>
  );
}
