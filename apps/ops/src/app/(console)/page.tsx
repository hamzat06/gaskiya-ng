'use client';
import {
  formatDateKey,
  OPS_METRIC_LABEL,
  type OpsDashboard,
  type OpsFunnel,
  type OpsMetrics,
} from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { AttentionPanel } from '@/components/ops/attention-panel';
import { Funnel } from '@/components/ops/funnel';
import { KpiTile, metricText } from '@/components/ops/kpi-tile';
import { Alert } from '@/components/ui/alert';
import { Card, CardHeader } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorText } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';

export default function DashboardPage() {
  const dash = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<OpsDashboard>('/dashboard'),
  });
  const metrics = useQuery({ queryKey: ['metrics'], queryFn: () => api<OpsMetrics>('/metrics') });
  const funnel = useQuery({ queryKey: ['funnel'], queryFn: () => api<OpsFunnel>('/funnel') });
  const d = dash.data;
  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`All firms on Gaskiya. Counts and money only.${
          metrics.data ? ` Figures to ${formatDateTime(metrics.data.asOf)} (Lagos).` : ''
        }`}
      />
      {dash.error ? <Alert>{errorText(dash.error)}</Alert> : null}

      {d ? <AttentionPanel attention={d.attention} /> : <Skeleton className="mb-6 h-40" />}

      <section aria-label="Key figures">
        {metrics.error ? <Alert>{errorText(metrics.error)}</Alert> : null}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {metrics.data
            ? metrics.data.metrics.map((m) => <KpiTile key={m.key} m={m} />)
            : Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-36" />)}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          MRR counts paying firms only (yearly plans as a twelfth, founding firms at half price)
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
          <CardHeader title="Trials ending in the next 7 days" />
          {!d ? (
            <div className="space-y-2 p-5">
              <Skeleton className="h-6" />
              <Skeleton className="h-6" />
            </div>
          ) : d.trialsEnding.length ? (
            <ul className="divide-y divide-border">
              {d.trialsEnding.map((t) => (
                <li
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 sm:px-6"
                >
                  <Link
                    href={`/firms/${t.id}`}
                    className="font-medium text-emerald-strong hover:underline"
                  >
                    {t.name}
                  </Link>
                  <span className="text-sm text-muted-foreground">
                    ends {formatDate(t.trialEndsAt)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-4 text-sm text-muted-foreground sm:px-6">None this week.</p>
          )}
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
