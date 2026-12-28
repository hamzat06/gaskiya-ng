'use client';
import type { OpsDashboard } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { EmailBanner } from '@/components/ops/email-banner';
import { Stat } from '@/components/ops/stat';
import { Alert } from '@/components/ui/alert';
import { Card, CardHeader } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorText } from '@/lib/api';
import { formatDate, naira } from '@/lib/format';

export default function DashboardPage() {
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<OpsDashboard>('/dashboard') });
  const d = q.data;
  return (
    <>
      <PageHeader title="Dashboard" description="All firms on Gaskiya. Counts and money only." />
      {q.error ? <Alert>{errorText(q.error)}</Alert> : null}
      {!d ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : (
        <>
          <EmailBanner email={d.email} />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Firms" value={d.firms.total} hint={`${d.firms.closed} closed`} />
            <Stat label="On trial" value={d.firms.trial} />
            <Stat
              label="Paying"
              value={d.firms.paying}
              hint={d.enterprise ? `${d.enterprise} on Enterprise (not in MRR)` : undefined}
            />
            <Stat
              label="MRR"
              value={naira(d.mrrKobo)}
              hint={
                d.atRiskKobo
                  ? `${naira(d.atRiskKobo)} at risk (grace)`
                  : 'Founding firms at half price'
              }
            />
            <Stat label="Trials ending in 7 days" value={d.trialsEnding.length} />
            <Stat
              label="Failed payments"
              value={d.failedPayments.inGrace}
              hint={`In grace now · ${d.failedPayments.failedCheckouts30d} failed checkouts in 30 days`}
            />
            <Stat label="Sign-ups, last 30 days" value={d.signups30d} />
            <Stat
              label="Emails today"
              value={`${d.email.sent} / ${d.email.limit}`}
              hint={
                d.email.sent >= d.email.limit
                  ? 'Past the daily limit'
                  : d.email.level === 'high'
                    ? 'Over 90% of the daily limit'
                    : d.email.level === 'warn'
                      ? 'Over 70% of the daily limit'
                      : 'Within the daily limit'
              }
            />
          </div>

          <Card className="mt-6">
            <CardHeader title="Trials ending in the next 7 days" />
            {d.trialsEnding.length ? (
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
                      {t.slug} · ends {formatDate(t.trialEndsAt)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 py-4 text-sm text-muted-foreground sm:px-6">None this week.</p>
            )}
          </Card>
        </>
      )}
    </>
  );
}
