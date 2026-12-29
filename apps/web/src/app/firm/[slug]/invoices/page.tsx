'use client';
import {
  AGE_BUCKET_LABEL,
  AgeBucket,
  type ClientDetail,
  formatAmount,
  formatDateKey,
  INVOICE_FILTER_LABEL,
  InvoiceFilter,
  type InvoicesResponse,
} from '@gaskiya/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus, ReceiptText, Search, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { errorText } from '@/components/cases/data';
import { useFirm, useReadOnly } from '@/components/firm/firm-context';
import { InvoiceRow } from '@/components/invoices/invoice-rows';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { ListCard } from '@/components/ui/list';
import { ExportButton } from '@/components/exports/export-button';
import { PageHeader } from '@/components/ui/page-header';
import { Pager } from '@/components/ui/pager';
import { Select } from '@/components/ui/select';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { useQueryState } from '@/lib/use-query-state';
import { cn } from '@/lib/utils';

// The last five come from Analytics charts (a chip removes each).
const KEYS = [
  'status',
  'clientId',
  'caseId',
  'q',
  'page',
  'issuedFrom',
  'issuedTo',
  'paidFrom',
  'paidTo',
  'age',
] as const;

/** "1 Jul – 31 Jul 2026" for a chip. */
function dayRange(from: string, to: string) {
  return from === to ? formatDateKey(from) : `${formatDateKey(from)} – ${formatDateKey(to)}`;
}

/** Every invoice this person can see, newest first, with what's outstanding and overdue. */
export default function InvoicesPage() {
  const { firm } = useFirm();
  const readOnly = useReadOnly();
  const { get, latest, set } = useQueryState();
  const query = new URLSearchParams();
  for (const k of KEYS) if (get(k)) query.set(k, get(k));
  const list = useQuery({
    queryKey: ['invoices', 'list', query.toString()],
    queryFn: () => api<InvoicesResponse>(`/invoices?${query.toString()}`),
    placeholderData: keepPreviousData,
  });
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

  const status = (get('status') || 'ALL') as InvoiceFilter;
  const page = Number(get('page') || 1);
  const totals = list.data?.totals;
  const canCreate = firm.invoiceAccess === 'FULL' && !readOnly;
  // Filters from Analytics, each with a chip that removes it.
  const extra: { label: string; clear: Record<string, null> }[] = [];
  if (get('issuedFrom') && get('issuedTo'))
    extra.push({
      label: `Issued: ${dayRange(get('issuedFrom'), get('issuedTo'))}`,
      clear: { issuedFrom: null, issuedTo: null },
    });
  if (get('paidFrom') && get('paidTo'))
    extra.push({
      label: `Cash received: ${dayRange(get('paidFrom'), get('paidTo'))}`,
      clear: { paidFrom: null, paidTo: null },
    });
  const age = AgeBucket.safeParse(get('age'));
  if (age.success)
    extra.push({ label: `Outstanding: ${AGE_BUCKET_LABEL[age.data]}`, clear: { age: null } });
  const filtered =
    status !== 'ALL' || !!get('q') || !!clientId || !!get('caseId') || extra.length > 0;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Invoices"
        description={
          firm.invoiceAccess === 'BILLING'
            ? 'Every sent invoice in the firm (you have Billing access). You can record payments.'
            : firm.invoiceAccess === 'PAYMENTS'
              ? 'Sent invoices on cases you’re assigned to. You can record payments.'
              : firm.membership.role === 'ADMIN'
                ? 'Every invoice in the firm. Clients pay into your bank account; record payments here.'
                : 'Invoices on your cases, and ones you wrote without a case.'
        }
        actions={
          <>
            <ExportButton kind="INVOICES" filters={query} />
            {canCreate ? (
              <Button asChild>
                <Link href={`/invoices/new${clientId ? `?clientId=${clientId}` : ''}`}>
                  <Plus aria-hidden /> New invoice
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3">
        <Total
          label="Outstanding"
          kobo={totals?.outstandingKobo}
          count={totals?.outstandingCount}
          active={status === 'OUTSTANDING'}
          onClick={() => set({ status: latest('status') === 'OUTSTANDING' ? null : 'OUTSTANDING' })}
        />
        <Total
          label="Overdue"
          kobo={totals?.overdueKobo}
          count={totals?.overdueCount}
          danger={!!totals?.overdueCount}
          active={status === 'OVERDUE'}
          onClick={() => set({ status: latest('status') === 'OVERDUE' ? null : 'OVERDUE' })}
        />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search by invoice number or client"
            placeholder="Search number or client"
            className="pl-9"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <Select
          aria-label="Status"
          className="w-auto"
          value={status}
          onChange={(e) => set({ status: e.target.value === 'ALL' ? null : e.target.value })}
        >
          {/* "Sent (not cancelled)" is only reached from Analytics. */}
          {InvoiceFilter.options
            .filter((f) => f !== 'ISSUED' || status === 'ISSUED')
            .map((f) => (
              <option key={f} value={f}>
                {f === 'ALL' ? 'All statuses' : INVOICE_FILTER_LABEL[f]}
              </option>
            ))}
        </Select>
      </div>
      {clientId || get('caseId') || extra.length ? (
        <div className="mb-4 flex flex-wrap gap-2">
          {extra.map((c) => (
            <button
              key={c.label}
              type="button"
              onClick={() => set(c.clear)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border-strong bg-card px-3 text-sm font-medium hover:bg-muted"
            >
              {c.label}
              <X className="size-3.5" aria-hidden />
              <span className="sr-only">Remove this filter</span>
            </button>
          ))}
          {clientId || get('caseId') ? (
            <button
              type="button"
              onClick={() => set({ clientId: null, caseId: null })}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border-strong bg-card px-3 text-sm font-medium hover:bg-muted"
            >
              {clientId ? `Client: ${client.data?.name ?? '…'}` : 'One case'}
              <X className="size-3.5" aria-hidden />
              <span className="sr-only">Remove this filter</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {list.error ? <Alert>{errorText(list.error, 'Could not load invoices.')}</Alert> : null}
      {list.isLoading ? <ListSkeleton rows={5} /> : null}
      {list.data && !list.data.invoices.length ? (
        filtered ? (
          <EmptyState
            icon={Search}
            title="No invoices match"
            hint="Try another status, or clear the search."
          />
        ) : (
          <EmptyState
            icon={ReceiptText}
            title="No invoices yet"
            hint={
              canCreate
                ? 'Write an invoice for a client, with or without a case. It stays a draft until you send it.'
                : 'Invoices you can see show here.'
            }
            action={
              canCreate ? (
                <Button asChild size="sm">
                  <Link href="/invoices/new">
                    <Plus aria-hidden /> New invoice
                  </Link>
                </Button>
              ) : null
            }
          />
        )
      ) : null}
      {list.data?.invoices.length ? (
        <ListCard aria-busy={list.isFetching} aria-label="Invoices">
          {list.data.invoices.map((inv) => (
            <InvoiceRow key={inv.id} inv={inv} />
          ))}
        </ListCard>
      ) : null}
      <div className="mt-4">
        <Pager
          page={page}
          hasMore={!!list.data?.hasMore}
          onPage={(p) => set({ page: String(p) })}
        />
      </div>
    </div>
  );
}

function Total({
  label,
  kobo,
  count,
  danger,
  active,
  onClick,
}: {
  label: string;
  kobo?: number;
  count?: number;
  danger?: boolean;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'rounded-xl border bg-card p-4 text-left shadow-card transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        active ? 'border-emerald-strong ring-1 ring-emerald-strong' : 'border-border',
      )}
    >
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{label}</p>
      <p
        className={cn(
          'mt-1 font-display text-xl font-semibold tabular-nums sm:text-2xl',
          danger ? 'text-destructive' : 'text-evergreen',
        )}
      >
        {kobo === undefined ? '…' : formatAmount(kobo)}
      </p>
      <p className="text-[0.8125rem] text-muted-foreground">
        {count === undefined ? '' : `${count} ${count === 1 ? 'invoice' : 'invoices'}`}
      </p>
    </button>
  );
}
