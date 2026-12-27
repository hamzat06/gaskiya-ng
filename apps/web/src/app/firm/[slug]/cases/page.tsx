'use client';
import { CASE_STATUS_LABEL, CaseStatus, type CasesResponse, type ClientDetail } from '@gaskiya/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CaseRow } from '@/components/cases/case-row';
import { errorText, useCourts, useDirectory } from '@/components/cases/data';
import { ClientPicker } from '@/components/clients/client-picker';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Pager } from '@/components/ui/pager';
import { Select } from '@/components/ui/select';
import { api } from '@/lib/api';

const KEYS = ['status', 'courtId', 'assigneeId', 'clientId', 'q', 'sort', 'page'] as const;

/** Filters live in the address, so Back and shared links keep them. */
export default function CasesPage() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname().replace(/^\/firm\/[^/]+/, '') || '/';
  const get = (k: (typeof KEYS)[number]) => params.get(k) ?? '';
  const set = (changes: Partial<Record<(typeof KEYS)[number], string>>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in changes)) next.delete('page');
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const query = new URLSearchParams();
  for (const k of KEYS) if (get(k)) query.set(k, get(k));
  const cases = useQuery({
    queryKey: ['cases', 'list', query.toString()],
    queryFn: () => api<CasesResponse>(`/cases?${query.toString()}`),
    placeholderData: keepPreviousData,
  });
  const courts = useCourts();
  const directory = useDirectory();
  const clientId = get('clientId');
  const client = useQuery({
    queryKey: ['client', clientId],
    queryFn: () => api<ClientDetail>(`/clients/${clientId}`),
    enabled: !!clientId,
  });

  const [q, setQ] = useState(get('q'));
  useEffect(() => {
    const t = setTimeout(() => q !== get('q') && set({ q: q.trim() }), 300);
    return () => clearTimeout(t);
  }, [q]);

  const activeCount = KEYS.filter((k) => k !== 'sort' && k !== 'page' && get(k)).length;
  const filtered = activeCount > 0;
  const [showFilters, setShowFilters] = useState(false);
  const page = Number(get('page') || 1);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-evergreen">Cases</h1>
        <Button asChild>
          <Link href="/cases/new">Add case</Link>
        </Button>
      </header>

      <Button
        variant="outline"
        className="w-full md:hidden"
        aria-expanded={showFilters}
        aria-controls="case-filters"
        onClick={() => setShowFilters((s) => !s)}
      >
        {showFilters ? 'Hide filters' : filtered ? `Filters (${activeCount} on)` : 'Filters'}
      </Button>
      <section
        id="case-filters"
        aria-label="Filters"
        className={`${showFilters ? 'grid' : 'hidden'} gap-4 rounded-lg border bg-white p-4 sm:grid-cols-2 md:grid lg:grid-cols-3`}
      >
        <Field id="f-q" label="Title or suit number">
          <Input id="f-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
        </Field>
        <Field id="f-status" label="Status">
          <Select id="f-status" value={get('status')} onChange={(e) => set({ status: e.target.value })}>
            <option value="">Any status</option>
            {CaseStatus.options.map((s) => (
              <option key={s} value={s}>
                {CASE_STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="f-court" label="Court">
          <Select id="f-court" value={get('courtId')} onChange={(e) => set({ courtId: e.target.value })}>
            <option value="">Any court</option>
            {courts.data?.courts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="f-assignee" label="Assigned lawyer">
          <Select id="f-assignee" value={get('assigneeId')} onChange={(e) => set({ assigneeId: e.target.value })}>
            <option value="">Anyone</option>
            {directory.data?.members.map((m) => (
              <option key={m.membershipId} value={m.membershipId}>
                {m.fullName}
                {m.isYou ? ' (you)' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="f-client" label="Client">
          <ClientPicker
            id="f-client"
            allowClear
            listWhenEmpty={false}
            value={clientId ? { id: clientId, name: client.data?.name ?? '…' } : null}
            onChange={(c) => set({ clientId: c?.id ?? '' })}
          />
        </Field>
        <Field id="f-sort" label="Sort by">
          <Select id="f-sort" value={get('sort') || 'next-hearing'} onChange={(e) => set({ sort: e.target.value })}>
            <option value="next-hearing">Next hearing date</option>
            <option value="recent">Recently updated</option>
          </Select>
        </Field>
        {filtered ? (
          <div className="sm:col-span-2 lg:col-span-3">
            <Button
              variant="link"
              onClick={() => {
                setQ('');
                router.replace(pathname, { scroll: false });
              }}
            >
              Clear filters
            </Button>
          </div>
        ) : null}
      </section>

      {cases.error ? <Alert>{errorText(cases.error, 'Could not load cases.')}</Alert> : null}
      {cases.data && cases.data.cases.length === 0 ? (
        <p className="rounded-lg border border-dashed bg-white/60 p-5 text-sm text-muted-foreground">
          {filtered ? 'No cases match these filters.' : 'No cases yet. Add a case, or ask an Admin to assign you to one.'}
        </p>
      ) : null}
      {cases.data?.cases.length ? (
        <ul className="divide-y rounded-lg border bg-white" aria-busy={cases.isFetching}>
          {cases.data.cases.map((c) => (
            <CaseRow key={c.id} c={c} />
          ))}
        </ul>
      ) : null}
      <Pager page={page} hasMore={!!cases.data?.hasMore} onPage={(p) => set({ page: String(p) })} />
    </div>
  );
}
