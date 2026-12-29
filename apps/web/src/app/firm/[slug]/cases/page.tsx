'use client';
import {
  CASE_STATUS_LABEL,
  CASE_TYPE_LABEL,
  CaseStatus,
  CaseType,
  type CasesResponse,
  type ClientDetail,
  formatDateKey,
} from '@gaskiya/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Briefcase, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CaseRow } from '@/components/cases/case-row';
import { CaseTable } from '@/components/cases/case-table';
import { errorText, useCourts, useDirectory } from '@/components/cases/data';
import { ClientPicker } from '@/components/clients/client-picker';
import { useReadOnly } from '@/components/firm/firm-context';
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
import { api } from '@/lib/api';
import { useQueryState } from '@/lib/use-query-state';

// The last nine come from Analytics charts (no control here; a chip removes each).
const KEYS = [
  'status',
  'courtId',
  'assigneeId',
  'clientId',
  'q',
  'sort',
  'page',
  'open',
  'caseType',
  'unassigned',
  'openedFrom',
  'openedTo',
  'closedFrom',
  'closedTo',
  'activeFrom',
  'activeTo',
] as const;
type Key = (typeof KEYS)[number];
const FILTERS: Key[] = ['status', 'courtId', 'assigneeId', 'clientId'];

/** "1 Jul – 31 Jul 2026" for a chip. */
function dayRange(from: string, to: string) {
  return from === to ? formatDateKey(from) : `${formatDateKey(from)} – ${formatDateKey(to)}`;
}

/** Filters live in the address, so Back and shared links keep them. */
export default function CasesPage() {
  const { get: read, latest, set, clear } = useQueryState();
  const readOnly = useReadOnly();
  const get = (k: Key) => read(k);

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
    const t = setTimeout(() => q.trim() !== latest('q') && set({ q: q.trim() }), 300);
    return () => clearTimeout(t);
    // Only the typed text should trigger this.
  }, [q]);

  const [sheet, setSheet] = useState(false);
  const page = Number(get('page') || 1);
  const chips: { key: string; label: string; clear: Partial<Record<Key, null>> }[] = [];
  const one = (key: Key, label: string) => chips.push({ key, label, clear: { [key]: null } });
  const dates = (from: Key, to: Key, what: string) => {
    if (get(from) && get(to))
      chips.push({
        key: from,
        label: `${what}: ${dayRange(get(from), get(to))}`,
        clear: { [from]: null, [to]: null },
      });
  };
  if (get('status'))
    chips.push({
      key: 'status',
      clear: { status: null },
      label: `Status: ${CASE_STATUS_LABEL[get('status') as CaseStatus]}`,
    });
  if (get('courtId'))
    chips.push({
      key: 'courtId',
      clear: { courtId: null },
      label: `Court: ${courts.data?.courts.find((c) => c.id === get('courtId'))?.name ?? '…'}`,
    });
  if (get('assigneeId'))
    chips.push({
      key: 'assigneeId',
      clear: { assigneeId: null },
      label: `Assigned: ${directory.data?.members.find((m) => m.membershipId === get('assigneeId'))?.fullName ?? '…'}`,
    });
  if (clientId) one('clientId', `Client: ${client.data?.name ?? '…'}`);
  if (get('open') === '1') one('open', 'Open cases');
  if (get('unassigned') === '1') one('unassigned', 'Not assigned');
  const caseType = CaseType.safeParse(get('caseType'));
  if (caseType.success) one('caseType', `Type: ${CASE_TYPE_LABEL[caseType.data]}`);
  dates('openedFrom', 'openedTo', 'New');
  dates('closedFrom', 'closedTo', 'Closed');
  dates('activeFrom', 'activeTo', 'Open between');
  const filtered = chips.length > 0 || !!get('q');

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Cases"
        description="Soonest hearing first. Lawyers and Staff see the cases they're assigned to."
        actions={
          <>
            <ExportButton kind="CASES" filters={query} />
            {readOnly ? null : (
              <Button asChild>
                <Link href="/cases/new">
                  <Plus aria-hidden /> Add case
                </Link>
              </Button>
            )}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search by title or suit number"
            placeholder="Search title or suit number"
            className="pl-9"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <Select
          aria-label="Sort by"
          className="w-auto"
          value={get('sort') || 'next-hearing'}
          onChange={(e) => set({ sort: e.target.value })}
        >
          <option value="next-hearing">Next hearing</option>
          <option value="recent">Recently updated</option>
          <option value="needs-date">Needs a date</option>
        </Select>
        <Button variant="outline" onClick={() => setSheet(true)} aria-haspopup="dialog">
          <SlidersHorizontal aria-hidden /> Filters
          {chips.length ? (
            <span className="inline-flex size-5 items-center justify-center rounded-full bg-emerald-strong text-[0.6875rem] text-white">
              {chips.length}
            </span>
          ) : null}
        </Button>
      </div>

      {chips.length ? (
        <div className="mb-4 flex flex-wrap items-center gap-2" aria-label="Filters on">
          {chips.map((c) => (
            <button
              key={c.key}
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
            onClick={() => {
              setQ('');
              clear();
            }}
          >
            Clear all
          </Button>
        </div>
      ) : null}

      {cases.error ? <Alert>{errorText(cases.error, 'Could not load cases.')}</Alert> : null}
      {cases.isLoading ? <ListSkeleton rows={5} /> : null}
      {cases.data && cases.data.cases.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={Search}
            title="No cases match these filters"
            hint="Try fewer filters, or clear them all."
          />
        ) : (
          <EmptyState
            icon={Briefcase}
            title="No cases yet"
            hint="Add a case, or ask an Admin to assign you to one."
            action={
              readOnly ? null : (
                <Button asChild size="sm">
                  <Link href="/cases/new">
                    <Plus aria-hidden /> Add case
                  </Link>
                </Button>
              )
            }
          />
        )
      ) : null}
      {cases.data?.cases.length ? (
        // The table needs about 52rem for case titles to stay readable; narrower, the rows.
        <div className="@container">
          <div className="hidden @[52rem]:block">
            <CaseTable cases={cases.data.cases} label="Cases" busy={cases.isFetching} />
          </div>
          <div className="@[52rem]:hidden">
            <ListCard aria-busy={cases.isFetching} aria-label="Cases">
              {cases.data.cases.map((c) => (
                <CaseRow key={c.id} c={c} />
              ))}
            </ListCard>
          </div>
        </div>
      ) : null}
      <div className="mt-4">
        <Pager
          page={page}
          hasMore={!!cases.data?.hasMore}
          onPage={(p) => set({ page: String(p) })}
        />
      </div>

      <Dialog open={sheet} onOpenChange={setSheet}>
        <SheetContent>
          <DialogHeader title="Filter cases" description="Changes apply straight away." />
          <DialogBody className="space-y-4">
            <Field id="f-status" label="Status">
              <Select
                id="f-status"
                value={get('status')}
                onChange={(e) => set({ status: e.target.value })}
              >
                <option value="">Any status</option>
                {CaseStatus.options.map((s) => (
                  <option key={s} value={s}>
                    {CASE_STATUS_LABEL[s]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="f-court" label="Court">
              <Select
                id="f-court"
                value={get('courtId')}
                onChange={(e) => set({ courtId: e.target.value })}
              >
                <option value="">Any court</option>
                {courts.data?.courts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="f-assignee" label="Assigned lawyer">
              <Select
                id="f-assignee"
                value={get('assigneeId')}
                onChange={(e) => set({ assigneeId: e.target.value })}
              >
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
          </DialogBody>
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={!FILTERS.some((k) => get(k))}
              onClick={() => set({ status: '', courtId: '', assigneeId: '', clientId: '' })}
            >
              Clear filters
            </Button>
            <Button onClick={() => setSheet(false)}>Show cases</Button>
          </DialogFooter>
        </SheetContent>
      </Dialog>
    </div>
  );
}
