'use client';
import {
  OPS_FIRM_SORT_DIR,
  OPS_HEALTH_LABEL,
  OPS_PAGE_SIZE,
  OpsFirmSort,
  OpsFirmStatus,
  OpsHealth,
  type OpsFirmRow,
  type OpsFirmsPage,
} from '@gaskiya/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { FoundingBadge, HealthBadge, StatusBadge } from '@/components/ops/firm-badges';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { type Column, DataTable, type SortDir } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { api, errorText } from '@/lib/api';
import { formatBytes, formatDate, planText, STATUS } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Saved filters (decided 29 Dec 2026): one click each, kept in the address so they can be shared. */
const SAVED = [
  { label: 'All firms', params: {} },
  { label: 'Trials ending this week', params: { trialEnds: '7d', sort: 'trialEnds' } },
  { label: 'At risk', params: { health: 'AT_RISK' } },
  { label: 'Founding firms', params: { founding: 'true' } },
] as const;
const FILTER_KEYS = ['q', 'status', 'health', 'founding', 'trialEnds', 'sort', 'dir'] as const;

const COLUMNS: Column<OpsFirmRow>[] = [
  {
    key: 'name',
    header: 'Firm',
    sortable: true,
    cell: (f) => (
      <div className="md:min-w-[11rem]">
        <Link href={`/firms/${f.id}`} className="font-medium text-emerald-strong hover:underline">
          {f.name}
        </Link>
        <p className="flex flex-wrap items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
          {f.slug}
          {f.founding ? <FoundingBadge /> : null}
        </p>
      </div>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    hideOnPhone: true,
    cell: (f) => (
      <>
        <StatusBadge status={f.status} />
        <p className="mt-0.5 text-[0.8125rem] whitespace-nowrap text-muted-foreground">
          {planText(f.plan, f.interval)}
        </p>
      </>
    ),
  },
  {
    key: 'health',
    header: 'Health',
    cell: (f) => (
      <>
        <HealthBadge health={f.health.status} />
        {f.health.signingInNoWork ? (
          <p className="mt-0.5 text-[0.8125rem] whitespace-nowrap text-danger-fg">
            Signing in, no work
          </p>
        ) : null}
      </>
    ),
  },
  { key: 'work7', header: 'Work, 7d', align: 'right', cell: (f) => f.health.work7 },
  { key: 'signIns7', header: 'Sign-ins, 7d', align: 'right', cell: (f) => f.health.signIns7 },
  {
    key: 'lastWork',
    header: 'Last work',
    sortable: true,
    firstDir: 'desc',
    dirLabels: { asc: 'longest ago first', desc: 'most recent first' },
    cell: (f) => (
      <span className="whitespace-nowrap">
        {f.health.lastWorkAt ? formatDate(f.health.lastWorkAt) : 'None yet'}
      </span>
    ),
  },
  {
    key: 'trialEnds',
    header: 'Trial ends',
    sortable: true,
    firstDir: 'asc',
    dirLabels: { asc: 'soonest first', desc: 'latest first' },
    cell: (f) => (
      <span className="whitespace-nowrap">
        {f.status === 'TRIAL' ? formatDate(f.trialEndsAt) : '–'}
      </span>
    ),
  },
  {
    key: 'storage',
    header: 'Storage',
    align: 'right',
    sortable: true,
    cell: (f) => (
      <>
        {formatBytes(f.storage.usedBytes)}
        <span className="block text-[0.8125rem] text-muted-foreground">
          of {formatBytes(f.storage.limitBytes)}
        </span>
      </>
    ),
  },
  {
    key: 'created',
    header: 'Created',
    sortable: true,
    firstDir: 'desc',
    dirLabels: { asc: 'oldest first', desc: 'newest first' },
    cell: (f) => <span className="whitespace-nowrap">{formatDate(f.createdAt)}</span>,
  },
];

export default function FirmsPage() {
  return (
    <Suspense>
      <Firms />
    </Suspense>
  );
}

function Firms() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const page = Math.max(1, Number(get('page')) || 1);
  const sortKey = OpsFirmSort.safeParse(get('sort')).data ?? 'created';
  const dir = (get('dir') || OPS_FIRM_SORT_DIR[sortKey]) as SortDir;

  /** Changes the address; any filter change goes back to page 1. */
  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    if (!('page' in next)) p.delete('page');
    router.replace(`${path}${p.size ? `?${p}` : ''}`, { scroll: false });
  };

  const [typed, setTyped] = useState(get('q'));
  useEffect(() => {
    const t = setTimeout(() => {
      if (typed.trim() !== get('q')) set({ q: typed.trim() || null });
    }, 250);
    return () => clearTimeout(t);
  }, [typed]);

  const query = new URLSearchParams();
  for (const k of FILTER_KEYS) if (get(k)) query.set(k, get(k));
  query.set('page', String(page));
  const res = useQuery({
    queryKey: ['firms', query.toString()],
    queryFn: () => api<OpsFirmsPage>(`/firms?${query}`),
    placeholderData: keepPreviousData,
  });
  const data = res.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / OPS_PAGE_SIZE)) : 1;
  const savedActive = (s: (typeof SAVED)[number]) => {
    const want = s.params as Record<string, string>;
    return ['status', 'health', 'founding', 'trialEnds'].every((k) => (want[k] ?? '') === get(k));
  };

  return (
    <>
      <PageHeader
        title="Firms"
        description={
          data
            ? `${data.total} firm${data.total === 1 ? '' : 's'}. Health counts work by members: cases, clients, hearings, notes, documents and invoices. Signing in isn’t work. 7d: the last 7 days.`
            : 'Every firm on Gaskiya'
        }
      />

      <nav aria-label="Saved filters" className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1">
        {SAVED.map((s) => {
          const on = savedActive(s);
          return (
            <button
              key={s.label}
              type="button"
              aria-pressed={on}
              onClick={() =>
                set({
                  status: null,
                  health: null,
                  founding: null,
                  trialEnds: null,
                  sort: null,
                  dir: null,
                  ...s.params,
                })
              }
              className={cn(
                'min-h-10 shrink-0 rounded-full border px-4 text-sm font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                on
                  ? 'border-evergreen bg-evergreen text-white'
                  : 'border-border-strong bg-card text-foreground hover:bg-muted',
              )}
            >
              {s.label}
            </button>
          );
        })}
      </nav>

      <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_12rem_12rem]">
        <div className="space-y-1.5">
          <Label htmlFor="firm-search">Search</Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="firm-search"
              className="pl-9"
              placeholder="Name, web address or firm email"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="firm-status">Status</Label>
          <Select
            id="firm-status"
            value={get('status')}
            onChange={(e) => set({ status: e.target.value || null })}
          >
            <option value="">All statuses</option>
            {OpsFirmStatus.options.map((s) => (
              <option key={s} value={s}>
                {STATUS[s].label}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="firm-health">Health</Label>
          <Select
            id="firm-health"
            value={get('health')}
            onChange={(e) => set({ health: e.target.value || null })}
          >
            <option value="">Any health</option>
            {OpsHealth.options.map((h) => (
              <option key={h} value={h}>
                {OPS_HEALTH_LABEL[h]}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {res.error ? <Alert>{errorText(res.error)}</Alert> : null}
      <DataTable
        caption="Firms"
        columns={COLUMNS}
        rows={data?.firms}
        rowKey={(f) => f.id}
        sort={{ key: sortKey, dir }}
        onSort={(s) =>
          set({
            sort: s.key === 'created' ? null : s.key,
            dir: s.dir === OPS_FIRM_SORT_DIR[s.key as OpsFirmSort] ? null : s.dir,
          })
        }
        phoneAside={(f) => <StatusBadge status={f.status} />}
        empty={
          <EmptyState
            icon={Building2}
            title="No firms match"
            hint="Try another search, status or health, or pick All firms."
          />
        }
      />
      {pages > 1 ? (
        <div className="mt-4 flex items-center justify-between gap-3 text-sm">
          <Button
            variant="outline"
            disabled={page <= 1}
            onClick={() => set({ page: page - 1 > 1 ? String(page - 1) : null })}
          >
            Previous
          </Button>
          <span className="text-muted-foreground">
            Page {page} of {pages}
          </span>
          <Button
            variant="outline"
            disabled={page >= pages}
            onClick={() => set({ page: String(page + 1) })}
          >
            Next
          </Button>
        </div>
      ) : null}
    </>
  );
}
