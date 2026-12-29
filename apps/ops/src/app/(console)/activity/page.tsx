'use client';
import {
  OPS_ACTION_LABEL,
  OpsActivityKind,
  type OpsAuditEntry,
  type OpsAuditPage,
} from '@gaskiya/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Activity } from 'lucide-react';
import Link from 'next/link';
import { Suspense } from 'react';
import { Alert } from '@/components/ui/alert';
import { type Column, DataTable } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { api, errorText } from '@/lib/api';
import { useListParams } from '@/lib/use-list-params';
import { cn } from '@/lib/utils';

const KINDS: { kind: OpsActivityKind; label: string }[] = [
  { kind: 'actions', label: 'Actions' },
  { kind: 'signins', label: 'Sign-ins' },
  { kind: 'all', label: 'All' },
];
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

const COLUMNS: Column<OpsAuditEntry>[] = [
  {
    key: 'what',
    header: 'What',
    cell: (e) => {
      const extra = detailText(e.action, e.detail);
      return (
        <div className="md:min-w-[14rem]">
          <p className="font-medium">{OPS_ACTION_LABEL[e.action] ?? e.action}</p>
          {e.target && !e.target.startsWith('enquiry:') ? (
            <p className="text-[0.8125rem] text-muted-foreground">{e.target}</p>
          ) : null}
          {extra ? <p className="text-[0.8125rem] text-muted-foreground">{extra}</p> : null}
        </div>
      );
    },
  },
  {
    key: 'when',
    header: 'When',
    cell: (e) => <span className="whitespace-nowrap">{formatDateTime(e.createdAt)}</span>,
  },
  {
    key: 'operator',
    header: 'Operator',
    cell: (e) => <span className="whitespace-nowrap">{e.operatorName}</span>,
  },
  {
    key: 'firm',
    header: 'Firm',
    cell: (e) =>
      e.firm ? (
        <Link
          href={`/firms/${e.firm.id}`}
          className="font-medium text-emerald-strong hover:underline"
        >
          {e.firm.name}
        </Link>
      ) : (
        <span className="text-muted-foreground">–</span>
      ),
  },
  {
    key: 'reason',
    header: 'Reason',
    cell: (e) =>
      e.reason ? (
        <span className="block md:min-w-[12rem]">“{e.reason}”</span>
      ) : (
        <span className="text-muted-foreground">–</span>
      ),
  },
  {
    key: 'ip',
    header: 'Address',
    className: 'font-mono text-[0.75rem] whitespace-nowrap',
    cell: (e) => e.ip ?? '–',
  },
];

export default function ActivityPage() {
  return (
    <Suspense>
      <ActivityList />
    </Suspense>
  );
}

/** The operator audit log, read-only and newest first. Nothing here can be edited or deleted. */
function ActivityList() {
  const { get, set, page, pageSize, query } = useListParams();
  const kind = OpsActivityKind.safeParse(get('kind')).data ?? 'actions';
  const qs = query({ kind });
  const q = useQuery({
    queryKey: ['activity', qs],
    queryFn: () => api<OpsAuditPage>(`/activity?${qs}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader
        title="Activity"
        description="Every operator action and sign-in, newest first. It can’t be edited or deleted."
      />
      {/* Filter chips (decided 29 Dec 2026): actions by default. */}
      <div role="group" aria-label="Show" className="mb-4 flex gap-2">
        {KINDS.map((k) => (
          <button
            key={k.kind}
            type="button"
            aria-pressed={kind === k.kind}
            onClick={() => set({ kind: k.kind === 'actions' ? null : k.kind })}
            className={cn(
              'min-h-10 rounded-full border px-4 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              kind === k.kind
                ? 'border-evergreen bg-evergreen text-white'
                : 'border-border-strong bg-card text-foreground hover:bg-muted',
            )}
          >
            {k.label}
          </button>
        ))}
      </div>
      {q.error ? <Alert>{errorText(q.error)}</Alert> : null}
      <DataTable
        caption="Operator activity"
        columns={COLUMNS}
        rows={q.data?.entries}
        rowKey={(e) => e.id}
        empty={
          <EmptyState
            icon={Activity}
            title={
              kind === 'signins'
                ? 'No sign-ins yet'
                : kind === 'actions'
                  ? 'No actions yet'
                  : 'Nothing yet'
            }
            hint={kind === 'actions' ? 'Sign-ins are under Sign-ins.' : undefined}
          />
        }
      />
      <Pagination
        page={page}
        pageSize={pageSize}
        total={q.data?.total}
        noun={['entry', 'entries']}
        onPage={(n) => set({ page: n })}
        onPageSize={(n) => set({ size: n })}
      />
    </>
  );
}
