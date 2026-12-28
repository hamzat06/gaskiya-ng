'use client';
import { formatDateKey, type OpsOperations } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { EmailBanner } from '@/components/ops/email-banner';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api, errorText } from '@/lib/api';
import { formatBytes, formatDateTime } from '@/lib/format';

const BACKUP: Record<string, { label: string; tone: BadgeTone }> = {
  ok: { label: 'Stored', tone: 'success' },
  skipped: { label: 'Already taken today', tone: 'neutral' },
  running: { label: 'Running', tone: 'info' },
  failed: { label: 'Failed', tone: 'danger' },
};

export default function OperationsPage() {
  const q = useQuery({
    queryKey: ['operations'],
    queryFn: () => api<OpsOperations>('/operations'),
    refetchInterval: 60_000,
  });
  const o = q.data;
  const top = o ? Math.max(o.email.limit, ...o.email.days.map((d) => d.sent)) : 1;
  return (
    <>
      <PageHeader title="Operations" description="Emails, failed jobs and backups." />
      {q.error ? <Alert>{errorText(q.error)}</Alert> : null}
      {!o ? (
        <ListSkeleton rows={6} />
      ) : (
        <div className="space-y-6">
          <EmailBanner email={o.email} link={false} />
          <Card>
            <CardHeader
              title="Emails per day"
              description={`Last 30 days (Lagos). Daily limit ${o.email.limit} (EMAIL_DAILY_LIMIT); today ${o.email.sent}.`}
            />
            <CardContent>
              <div
                className="relative flex h-40 items-end gap-[3px]"
                role="img"
                aria-label={`Emails per day for 30 days. Highest ${Math.max(...o.email.days.map((d) => d.sent))}, limit ${o.email.limit}.`}
              >
                <div
                  className="absolute inset-x-0 border-t-2 border-dashed border-destructive/70"
                  style={{ bottom: `${(o.email.limit / top) * 100}%` }}
                  aria-hidden
                >
                  <span className="absolute -top-5 right-0 text-[0.6875rem] font-semibold text-destructive">
                    Limit {o.email.limit}
                  </span>
                </div>
                {o.email.days.map((d) => (
                  <div
                    key={d.date}
                    title={`${formatDateKey(d.date)}: ${d.sent} sent, ${d.failed} failed`}
                    className={
                      d.sent >= o.email.limit * 0.9
                        ? 'flex-1 rounded-t bg-destructive'
                        : d.sent >= o.email.limit * 0.7
                          ? 'flex-1 rounded-t bg-champagne'
                          : 'flex-1 rounded-t bg-emerald'
                    }
                    style={{ height: `${Math.max(2, (d.sent / top) * 100)}%` }}
                    aria-hidden
                  />
                ))}
              </div>
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer font-medium text-emerald-strong">
                  Show the numbers
                </summary>
                <table className="mt-2 w-full text-left">
                  <thead className="text-[0.75rem] text-muted-foreground">
                    <tr>
                      <th scope="col" className="py-1 font-semibold">
                        Day
                      </th>
                      <th scope="col" className="py-1 font-semibold">
                        Sent
                      </th>
                      <th scope="col" className="py-1 font-semibold">
                        Failed
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {[...o.email.days].reverse().map((d) => (
                      <tr key={d.date}>
                        <td className="py-1">{formatDateKey(d.date)}</td>
                        <td className="py-1">{d.sent}</td>
                        <td className="py-1">{d.failed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </CardContent>
          </Card>

          <Card>
            <CardHeader
              title="Failed jobs"
              description="Jobs that used up their retries. Errors show their first line, with emails, numbers and tokens hidden."
            />
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {o.failedJobCounts.map((c) => (
                  <Badge key={c.queue} tone={c.count ? 'danger' : 'neutral'}>
                    {c.queue}: {c.count}
                  </Badge>
                ))}
              </div>
              {o.failedJobs.length ? (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {o.failedJobs.map((j) => (
                    <li key={`${j.queue}:${j.id}`} className="px-4 py-3 text-sm">
                      <p className="font-medium">
                        {j.queue} · {j.name}
                        {j.firmSlug ? (
                          <span className="font-normal text-muted-foreground"> · {j.firmSlug}</span>
                        ) : null}
                      </p>
                      <p className="text-[0.8125rem] text-muted-foreground">
                        {j.failedAt ? formatDateTime(j.failedAt) : 'Unknown time'} · {j.attempts}{' '}
                        attempt{j.attempts === 1 ? '' : 's'}
                      </p>
                      <p className="mt-1 font-mono text-[0.75rem] break-words">
                        {j.error || 'No message'}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No failed jobs.</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader title="Backups" description="Nightly at 02:00 Lagos, kept 14 days." />
            <CardContent>
              {o.backups.length ? (
                <ul className="divide-y divide-border">
                  {o.backups.map((b) => (
                    <li
                      key={b.startedAt}
                      className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                    >
                      <span className="font-mono text-[0.8125rem]">{b.name}</span>
                      <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
                        {formatDateTime(b.startedAt)}
                        {b.bytes ? ` · ${formatBytes(b.bytes)}` : ''}
                        <Badge tone={BACKUP[b.status]!.tone}>{BACKUP[b.status]!.label}</Badge>
                      </span>
                      {b.error ? (
                        <p className="w-full font-mono text-[0.75rem] text-destructive">
                          {b.error}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <Alert tone="info">
                  No backup recorded yet. The first runs tonight at 02:00, or now with backup:now.
                </Alert>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
