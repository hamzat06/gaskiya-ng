'use client';
import { formatDateKey, type OpsOperations } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { EmailBanner } from '@/components/ops/email-banner';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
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
      <PageHeader
        title="Operations"
        description="Emails, failed jobs, backups and the storage check."
      />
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
                className="relative flex h-40 items-end gap-[3px] border-b border-border-strong"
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
                    // No bar on a day with no emails; the baseline stays.
                    style={{ height: d.sent ? `${Math.max(2, (d.sent / top) * 100)}%` : 0 }}
                    aria-hidden
                  />
                ))}
              </div>
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer font-medium text-emerald-strong">
                  Show the numbers
                </summary>
                <div className="mt-2">
                  <DataTable
                    bare
                    caption="Emails per day, last 30 days"
                    columns={[
                      {
                        key: 'day',
                        header: 'Day',
                        sortable: true,
                        firstDir: 'desc',
                        dirLabels: { asc: 'oldest first', desc: 'newest first' },
                        sortValue: (d) => d.date,
                        cell: (d) => (
                          <span className="whitespace-nowrap">{formatDateKey(d.date)}</span>
                        ),
                      },
                      {
                        key: 'sent',
                        header: 'Sent',
                        align: 'right',
                        sortable: true,
                        sortValue: (d) => d.sent,
                        cell: (d) => d.sent,
                      },
                      {
                        key: 'failed',
                        header: 'Failed',
                        align: 'right',
                        sortable: true,
                        sortValue: (d) => d.failed,
                        cell: (d) => d.failed,
                      },
                    ]}
                    rows={o.email.days}
                    rowKey={(d) => d.date}
                    defaultSort={{ key: 'day', dir: 'desc' }}
                    maxHeightClass="max-h-80"
                    empty={null}
                  />
                </div>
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
              <DataTable
                bare
                caption="Failed jobs"
                columns={[
                  {
                    key: 'job',
                    header: 'Job',
                    sortable: true,
                    sortValue: (j) => `${j.queue} ${j.name}`,
                    cell: (j) => (
                      <span className="font-medium whitespace-nowrap">
                        {j.queue} · {j.name}
                      </span>
                    ),
                  },
                  {
                    key: 'failedAt',
                    header: 'Failed',
                    sortable: true,
                    firstDir: 'desc',
                    dirLabels: { asc: 'oldest first', desc: 'newest first' },
                    sortValue: (j) => j.failedAt,
                    cell: (j) => (
                      <span className="whitespace-nowrap">
                        {j.failedAt ? formatDateTime(j.failedAt) : 'Unknown time'}
                      </span>
                    ),
                  },
                  {
                    key: 'firm',
                    header: 'Firm',
                    cell: (j) => j.firmSlug ?? <span className="text-muted-foreground">–</span>,
                  },
                  {
                    key: 'attempts',
                    header: 'Attempts',
                    align: 'right',
                    cell: (j) => j.attempts,
                  },
                  {
                    key: 'error',
                    header: 'Error',
                    className: 'font-mono text-[0.75rem] break-words md:min-w-[16rem]',
                    cell: (j) => j.error || 'No message',
                  },
                ]}
                rows={o.failedJobs}
                rowKey={(j) => `${j.queue}:${j.id}`}
                defaultSort={{ key: 'failedAt', dir: 'desc' }}
                empty={<p className="text-sm text-muted-foreground">No failed jobs.</p>}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader title="Backups" description="Nightly at 02:00 Lagos, kept 14 days." />
            <CardContent>
              {o.backups.length ? (
                <DataTable
                  bare
                  caption="Backups"
                  columns={[
                    {
                      key: 'startedAt',
                      header: 'Started',
                      sortable: true,
                      firstDir: 'desc',
                      dirLabels: { asc: 'oldest first', desc: 'newest first' },
                      sortValue: (b) => b.startedAt,
                      cell: (b) => (
                        <span className="whitespace-nowrap">{formatDateTime(b.startedAt)}</span>
                      ),
                    },
                    {
                      key: 'status',
                      header: 'Status',
                      cell: (b) => (
                        <Badge tone={BACKUP[b.status]!.tone}>{BACKUP[b.status]!.label}</Badge>
                      ),
                    },
                    {
                      key: 'bytes',
                      header: 'Size',
                      align: 'right',
                      sortable: true,
                      sortValue: (b) => b.bytes,
                      cell: (b) => (b.bytes ? formatBytes(b.bytes) : '–'),
                    },
                    {
                      key: 'name',
                      header: 'File',
                      className: 'font-mono text-[0.8125rem] break-all',
                      cell: (b) => (
                        <>
                          {b.name}
                          {b.error ? (
                            <span className="mt-1 block text-[0.75rem] text-destructive">
                              {b.error}
                            </span>
                          ) : null}
                        </>
                      ),
                    },
                  ]}
                  rows={o.backups}
                  rowKey={(b) => b.startedAt}
                  defaultSort={{ key: 'startedAt', dir: 'desc' }}
                  maxHeightClass="max-h-96"
                  empty={null}
                />
              ) : (
                <Alert tone="info">
                  No backup recorded yet. The first runs tonight at 02:00, or now with backup:now.
                </Alert>
              )}
            </CardContent>
          </Card>

          <StorageCheckCard c={o.storageCheck} />
        </div>
      )}
    </>
  );
}

const KIND_LABEL = { DOCUMENT: 'Documents', LOGO: 'Logos', IMPORT: 'Imports', EXPORT: 'Exports' };

/** The weekly storage check: private storage against the database (counts only). */
function StorageCheckCard({ c }: { c: OpsOperations['storageCheck'] }) {
  return (
    <Card>
      <CardHeader
        title="Storage check"
        description="Sundays at 03:30 Lagos: files with no row (older than 24 hours) are deleted; rows missing their file are listed."
      />
      <CardContent className="space-y-3 text-sm">
        {!c ? (
          <Alert tone="info">No storage check yet. The first runs on Sunday at 03:30.</Alert>
        ) : (
          <>
            <p className="flex flex-wrap items-center gap-2">
              <Badge
                tone={c.status === 'failed' ? 'danger' : c.missingTotal ? 'warning' : 'success'}
              >
                {c.status === 'failed'
                  ? 'Failed'
                  : c.status === 'running'
                    ? 'Running'
                    : c.missingTotal
                      ? 'Files missing'
                      : 'All files accounted for'}
              </Badge>
              <span className="text-muted-foreground">
                {formatDateTime(c.startedAt)}
                {c.dryRun ? ' · dry run (nothing deleted)' : ''}
              </span>
            </p>
            {c.error ? <p className="text-destructive">{c.error}</p> : null}
            {c.status === 'ok' ? (
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4">
                <div>
                  <dt className="text-muted-foreground">Files checked</dt>
                  <dd className="font-medium tabular-nums">{c.objects.toLocaleString('en-NG')}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">With no row</dt>
                  <dd className="font-medium tabular-nums">
                    {c.orphans} ({formatBytes(c.orphanBytes)})
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Deleted</dt>
                  <dd className="font-medium tabular-nums">{c.deleted}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Rows missing their file</dt>
                  <dd className="font-medium tabular-nums">{c.missingTotal}</dd>
                </div>
              </dl>
            ) : null}
            {c.missing.length ? (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {c.missing.map((m, i) => (
                  <li key={i} className="flex justify-between gap-3 px-3 py-2">
                    <span>
                      {m.firmSlug ?? 'Deleted firm'} · {KIND_LABEL[m.kind]}
                    </span>
                    <span className="tabular-nums">{m.count}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
