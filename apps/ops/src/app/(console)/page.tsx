'use client';
import {
  formatDateKey,
  OPS_METRIC_LABEL,
  type OpsDashboard,
  type OpsFunnel,
  type OpsMetrics,
} from '@gaskiya/shared';
import { MAX_FOUNDING_FIRMS } from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { AttentionPanel } from '@/components/ops/attention-panel';
import { HealthBadge } from '@/components/ops/firm-badges';
import { Funnel } from '@/components/ops/funnel';
import { KpiTile, metricText } from '@/components/ops/kpi-tile';
import { Alert } from '@/components/ui/alert';
import { formatAmount } from '@/lib/format';
import { Card, CardHeader } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorText } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';

const HEALTH_TILES = [
  { key: 'healthy', health: 'HEALTHY', note: 'work in the last 7 days' },
  { key: 'quiet', health: 'QUIET', note: 'no work in 7 days' },
  { key: 'atRisk', health: 'AT_RISK', note: 'paying, no work in 14 days, or in grace' },
] as const;

/** Every 5 minutes while the tab is in view (React Query pauses it in the background). */
const EVERY_5_MIN = 5 * 60_000;

export default function DashboardPage() {
  const qc = useQueryClient();
  const dash = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<OpsDashboard>('/dashboard'),
    refetchInterval: EVERY_5_MIN,
  });
  const metrics = useQuery({
    queryKey: ['metrics'],
    queryFn: () => api<OpsMetrics>('/metrics'),
    refetchInterval: EVERY_5_MIN,
  });
  const funnel = useQuery({
    queryKey: ['funnel'],
    queryFn: () => api<OpsFunnel>('/funnel'),
    refetchInterval: EVERY_5_MIN,
  });
  const d = dash.data;
  const refreshing = dash.isFetching || metrics.isFetching || funnel.isFetching;
  const refresh = () =>
    Promise.all(
      ['dashboard', 'metrics', 'funnel'].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    );
  return (
    <>
      <PageHeader
        title="Dashboard"
        description={
          <>
            All firms on Gaskiya. Counts and money only.
            {metrics.data ? ` Figures to ${formatDateTime(metrics.data.asOf)} (Lagos).` : ''}{' '}
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={refreshing}
              className="inline-flex min-h-8 items-center gap-1 rounded font-semibold text-emerald-strong hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
            >
              <RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden />
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
            <span className="block text-xs">Refreshes every 5 minutes while this tab is open.</span>
          </>
        }
      />
      {dash.error ? <Alert>{errorText(dash.error)}</Alert> : null}

      {d ? <AttentionPanel attention={d.attention} /> : <Skeleton className="mb-6 h-40" />}

      <section aria-label="Key figures">
        {metrics.error ? <Alert>{errorText(metrics.error)}</Alert> : null}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {metrics.data
            ? metrics.data.metrics.map((m) => (
                <KpiTile
                  key={m.key}
                  m={m}
                  asOf={metrics.data!.asOf}
                  extra={
                    m.key === 'paying' && d
                      ? `Founding firms: ${d.foundingUsed} of ${MAX_FOUNDING_FIRMS} used (${d.foundingAtHalf} at 50%, ${d.foundingAtQuarter} at 25%)`
                      : m.key === 'mrr' && d?.packMrrKobo
                        ? `Of which storage packs: ${formatAmount(d.packMrrKobo)}`
                        : undefined
                  }
                />
              ))
            : Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-36" />)}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          MRR counts paying firms only (yearly plans as a twelfth, founding firms at their discount
          now: 50% or 25% off), plus storage packs that renew
          {d?.enterprise ? `; ${d.enterprise} Enterprise firms are left out` : ''}. At-risk MRR is
          firms in grace. Days before the first nightly figure are estimated from payments.
          {d ? ` ${d.failedPayments.failedCheckouts30d} failed checkouts in 30 days.` : ''}
        </p>
        {metrics.data ? <FiguresTable data={metrics.data} /> : null}
      </section>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="lg:col-span-3">
          {funnel.error ? <Alert>{errorText(funnel.error)}</Alert> : null}
          {funnel.data ? <Funnel funnel={funnel.data} /> : <Skeleton className="h-80" />}
        </div>
        <Card className="overflow-hidden lg:col-span-2">
          <CardHeader
            title="Firm health"
            description="Open firms. Work is members adding or changing records; sign-ins aren’t work."
            action={
              <Link
                href="/firms"
                className="text-[0.8125rem] font-semibold whitespace-nowrap text-emerald-strong hover:underline"
              >
                All firms
              </Link>
            }
          />
          <div className="grid grid-cols-3 border-y border-border">
            {HEALTH_TILES.map((t, i) => (
              <Link
                key={t.key}
                href={`/firms?health=${t.health}`}
                className={
                  'block px-3 py-3 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-5' +
                  (i ? ' border-l border-border' : '')
                }
              >
                <HealthBadge health={t.health} />
                <span className="mt-1 block font-display text-2xl font-semibold text-evergreen tabular-nums">
                  {d ? d.health[t.key] : '…'}
                </span>
                <span className="block text-xs text-muted-foreground">{t.note}</span>
              </Link>
            ))}
          </div>
          <h3 className="px-5 pt-4 pb-1 text-sm font-semibold sm:px-6">
            Trials ending in the next 7 days
          </h3>
          <div className="px-1 pb-2 sm:px-2">
            <DataTable
              bare
              caption="Trials ending in the next 7 days"
              columns={[
                {
                  key: 'name',
                  header: 'Firm',
                  sortable: true,
                  sortValue: (t) => t.name.toLowerCase(),
                  cell: (t) => (
                    <>
                      <Link
                        href={`/firms/${t.id}`}
                        className="font-medium whitespace-nowrap text-emerald-strong hover:underline"
                      >
                        {t.name}
                      </Link>
                      <span className="block text-[0.8125rem] text-muted-foreground">
                        {t.signIns7} sign-in{t.signIns7 === 1 ? '' : 's'} in 7 days
                      </span>
                    </>
                  ),
                },
                {
                  key: 'ends',
                  header: 'Ends',
                  sortable: true,
                  firstDir: 'asc',
                  dirLabels: { asc: 'soonest first', desc: 'latest first' },
                  sortValue: (t) => t.trialEndsAt,
                  cell: (t) => (
                    <span className="whitespace-nowrap">{formatDate(t.trialEndsAt)}</span>
                  ),
                },
                { key: 'health', header: 'Health', cell: (t) => <HealthBadge health={t.health} /> },
              ]}
              rows={d?.trialsEnding}
              rowKey={(t) => t.id}
              defaultSort={{ key: 'ends', dir: 'asc' }}
              loadingRows={3}
              maxHeightClass="max-h-80"
              empty={<p className="px-4 py-3 text-sm text-muted-foreground">None this week.</p>}
            />
          </div>
        </Card>
      </div>
    </>
  );
}

/** The sparkline figures as a table: for keyboards, screen readers and exact numbers. */
function FiguresTable({ data }: { data: OpsMetrics }) {
  const rows = data.metrics[0]!.series.map((_, i) => i).reverse();
  return (
    <details className="mt-3 rounded-xl border border-border bg-card">
      <summary className="cursor-pointer px-5 py-3 text-sm font-semibold text-emerald-strong">
        Show the figures as a table (90 days)
      </summary>
      <div className="max-h-96 overflow-auto border-t border-border">
        <table className="w-full text-sm">
          <caption className="sr-only">Daily key figures, newest first</caption>
          <thead className="sticky top-0 bg-card">
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="px-4 py-2 text-left font-semibold">
                Date
              </th>
              {data.metrics.map((m) => (
                <th key={m.key} scope="col" className="px-3 py-2 text-right font-semibold">
                  {OPS_METRIC_LABEL[m.key]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const date = data.metrics[0]!.series[i]!.date;
              const estimated = data.metrics.some((m) => m.series[i]!.estimated);
              return (
                <tr key={date} className="border-t border-border">
                  <th scope="row" className="px-4 py-2 text-left font-normal whitespace-nowrap">
                    {formatDateKey(date)}
                    {estimated ? (
                      <span className="ml-1 text-xs text-muted-foreground">(estimated)</span>
                    ) : null}
                  </th>
                  {data.metrics.map((m) => {
                    const v = m.series[i]!.value;
                    return (
                      <td
                        key={m.key}
                        className="px-3 py-2 text-right whitespace-nowrap tabular-nums"
                      >
                        {v === null ? (
                          <span className="text-muted-foreground">–</span>
                        ) : (
                          metricText(m, v)
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}
