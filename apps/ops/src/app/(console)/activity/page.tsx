'use client';
import { OPS_ACTION_LABEL, type OpsAuditPage } from '@gaskiya/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Activity } from 'lucide-react';
import Link from 'next/link';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api, errorText } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';

function detailText(action: string, d: Record<string, unknown> | null): string | null {
  if (!d) return null;
  if (action === 'ops.trial_extended') {
    const t = d.trialEndsAt as { from: string; to: string } | undefined;
    return t ? `${d.days} days: ${formatDate(t.from)} → ${formatDate(t.to)}` : null;
  }
  if (action === 'ops.sign_in_failed')
    return d.step === 'code' ? 'Wrong code' : 'Wrong email or password';
  return null;
}

/** The operator audit log, read-only. Nothing here can be edited or deleted. */
export default function ActivityPage() {
  const q = useInfiniteQuery({
    queryKey: ['activity'],
    queryFn: ({ pageParam }) =>
      api<OpsAuditPage>(`/activity${pageParam ? `?before=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextBefore ?? undefined,
  });
  const entries = q.data?.pages.flatMap((p) => p.entries) ?? [];
  return (
    <>
      <PageHeader
        title="Activity"
        description="Every operator sign-in and action, newest first. It can’t be edited or deleted."
      />
      {q.error ? <Alert>{errorText(q.error)}</Alert> : null}
      {!q.data ? (
        <ListSkeleton rows={6} />
      ) : !entries.length ? (
        <EmptyState icon={Activity} title="Nothing yet" />
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {entries.map((e) => {
              const extra = detailText(e.action, e.detail);
              return (
                <li key={e.id} className="px-4 py-3 text-sm sm:px-5">
                  <p>
                    <span className="font-semibold">{e.operatorName}</span> ·{' '}
                    {OPS_ACTION_LABEL[e.action] ?? e.action}
                    {e.firm ? (
                      <>
                        {' · '}
                        <Link
                          href={`/firms/${e.firm.id}`}
                          className="font-medium text-emerald-strong hover:underline"
                        >
                          {e.firm.name}
                        </Link>
                      </>
                    ) : null}
                    {e.target && !e.target.startsWith('enquiry:') ? (
                      <span className="text-muted-foreground"> · {e.target}</span>
                    ) : null}
                  </p>
                  {e.reason ? <p className="mt-0.5">“{e.reason}”</p> : null}
                  {extra ? <p className="mt-0.5 text-muted-foreground">{extra}</p> : null}
                  <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                    {formatDateTime(e.createdAt)}
                    {e.ip ? ` · ${e.ip}` : ''}
                  </p>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {q.hasNextPage ? (
        <div className="mt-4 text-center">
          <Button
            variant="outline"
            disabled={q.isFetchingNextPage}
            onClick={() => void q.fetchNextPage()}
          >
            {q.isFetchingNextPage ? 'Loading…' : 'Older entries'}
          </Button>
        </div>
      ) : null}
    </>
  );
}
