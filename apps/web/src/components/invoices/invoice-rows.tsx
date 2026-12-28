'use client';
import {
  formatAmount,
  formatDateKey,
  type InvoiceSummary,
  type InvoicesResponse,
} from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Plus, ReceiptText } from 'lucide-react';
import Link from 'next/link';
import { errorText } from '@/components/cases/data';
import { useFirm, useReadOnly } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ListCard } from '@/components/ui/list';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { InvoiceStatusBadge } from './status-badge';

/** One invoice in a list: number (or Draft), client and case, amount, balance and status. */
export function InvoiceRow({
  inv,
  showClient = true,
}: {
  inv: InvoiceSummary;
  showClient?: boolean;
}) {
  const owing = inv.status !== 'DRAFT' && inv.status !== 'CANCELLED' && inv.balanceKobo > 0;
  return (
    <li>
      <Link
        href={`/invoices/${inv.id}`}
        className="flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none sm:px-6"
      >
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-semibold tabular-nums">{inv.number ?? 'Draft'}</span>
            <InvoiceStatusBadge status={inv.status} />
          </p>
          <p className="truncate text-[0.8125rem] text-muted-foreground">
            {[
              showClient ? inv.client.name : null,
              inv.caseTitle,
              `Due ${formatDateKey(inv.dueDate)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-sm font-semibold tabular-nums">{formatAmount(inv.totalKobo)}</p>
          {owing && inv.paidKobo > 0 ? (
            <p className="text-[0.8125rem] text-muted-foreground tabular-nums">
              {formatAmount(inv.balanceKobo)} left
            </p>
          ) : null}
        </div>
        <ChevronRight
          className="hidden size-4 shrink-0 text-muted-foreground sm:block"
          aria-hidden
        />
      </Link>
    </li>
  );
}

/** The Invoices card on a client's or a case's page. Hidden when the person can't see invoices. */
export function InvoicesSection({ clientId, caseId }: { clientId: string; caseId?: string }) {
  const { firm } = useFirm();
  const readOnly = useReadOnly();
  const access = firm.invoiceAccess;
  const filter = caseId ? `caseId=${caseId}` : `clientId=${clientId}`;
  const list = useQuery({
    queryKey: ['invoices', 'list', filter],
    queryFn: () => api<InvoicesResponse>(`/invoices?${filter}`),
    enabled: access !== 'NONE',
  });
  if (access === 'NONE') return null;
  const newHref = `/invoices/new?clientId=${clientId}${caseId ? `&caseId=${caseId}` : ''}`;
  const rows = list.data?.invoices ?? [];
  return (
    <section aria-labelledby="invoices-heading">
      <Card className="overflow-hidden">
        <CardHeader
          id="invoices-heading"
          title="Invoices"
          description={
            list.data && list.data.totals.outstandingCount
              ? `${formatAmount(list.data.totals.outstandingKobo)} outstanding`
              : undefined
          }
          action={
            access === 'FULL' && !readOnly ? (
              <Button asChild size="sm" variant="outline">
                <Link href={newHref}>
                  <Plus aria-hidden /> New invoice
                </Link>
              </Button>
            ) : null
          }
        />
        {list.error ? (
          <CardContent>
            <Alert>{errorText(list.error, 'Could not load invoices.')}</Alert>
          </CardContent>
        ) : null}
        {list.isLoading ? (
          <CardContent>
            <ListSkeleton rows={2} />
          </CardContent>
        ) : null}
        {list.data && !rows.length ? (
          <CardContent>
            <EmptyState
              icon={ReceiptText}
              className="border-0 bg-transparent py-6"
              title="No invoices yet"
              hint={
                caseId ? 'Invoices for this case show here.' : 'Invoices for this client show here.'
              }
            />
          </CardContent>
        ) : null}
        {rows.length ? (
          <ListCard className="rounded-none border-0 shadow-none" aria-label="Invoices">
            {rows.slice(0, 10).map((inv) => (
              <InvoiceRow key={inv.id} inv={inv} showClient={false} />
            ))}
          </ListCard>
        ) : null}
        {rows.length > 10 ? (
          <CardContent className="pt-3">
            <Link
              href={`/invoices?${filter}`}
              className="text-sm font-medium text-emerald-strong hover:underline"
            >
              See all {rows.length}
              {list.data?.hasMore ? '+' : ''} invoices
            </Link>
          </CardContent>
        ) : null}
      </Card>
    </section>
  );
}
