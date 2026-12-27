'use client';
import {
  CASE_STATUS_LABEL,
  CLIENT_TYPE_LABEL,
  CLOSENESS_LABEL,
  type Closeness,
  type ConflictMatch,
  type ConflictResponse,
  PARTY_ROLE_LABEL,
} from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { Briefcase, Lock, ShieldCheck, User } from 'lucide-react';
import Link from 'next/link';
import { errorText } from '@/components/cases/data';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';

export const CLOSENESS_TONE: Record<Closeness, BadgeTone> = {
  EXACT: 'danger',
  VERY_CLOSE: 'warning',
  POSSIBLE: 'neutral',
};

export function useConflicts(name: string) {
  const q = name.trim();
  return useQuery({
    queryKey: ['conflicts', q],
    queryFn: () => api<ConflictResponse>(`/conflicts?name=${encodeURIComponent(q)}`),
    enabled: q.length >= 2,
  });
}

/**
 * Everyone in the firm's clients and case parties with a name like `name`: closed cases and
 * trash included, closest first. Used on the Conflict check page and in the one-click check.
 */
export function ConflictResults({ name, compact = false }: { name: string; compact?: boolean }) {
  const q = useConflicts(name);
  if (name.trim().length < 2) return null;
  if (q.error) return <Alert>{errorText(q.error, 'Could not run the conflict check.')}</Alert>;
  if (q.isLoading) return <ListSkeleton rows={3} />;
  const matches = q.data?.matches ?? [];
  const pad = compact ? 'px-4 py-3' : 'px-5 py-4 sm:px-6';

  if (!matches.length)
    return (
      <div
        role="status"
        className="flex items-start gap-3 rounded-xl border border-border bg-card p-4"
      >
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-success-bg text-emerald-strong">
          <ShieldCheck className="size-4" aria-hidden />
        </span>
        <div>
          <p className="text-sm font-semibold">No matches for “{name.trim()}”</p>
          <p className="text-[0.8125rem] text-muted-foreground">
            No client or case party in your firm has a name like this, including closed cases and
            Trash.
          </p>
        </div>
      </div>
    );

  return (
    <div className="space-y-3">
      <p role="status" className="text-sm text-muted-foreground">
        {matches.length}
        {q.data?.hasMore ? '+' : ''} {matches.length === 1 ? 'match' : 'matches'} for “{name.trim()}
        ”. Closest first; closed cases and Trash included.
      </p>
      <ul
        aria-label="Conflict check matches"
        className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
      >
        {matches.map((m) => (
          <li key={`${m.kind}-${m.id}`} className={`flex items-start gap-3 ${pad}`}>
            <span
              aria-hidden
              className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
            >
              {m.kind === 'CLIENT' ? <User className="size-4" /> : <Briefcase className="size-4" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-semibold wrap-break-word">{m.name}</span>
                <Badge tone={CLOSENESS_TONE[m.closeness]}>{CLOSENESS_LABEL[m.closeness]}</Badge>
              </div>
              <Detail m={m} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Detail({ m }: { m: ConflictMatch }) {
  const muted = 'mt-0.5 text-[0.8125rem] text-muted-foreground';
  if (m.kind === 'CLIENT')
    return (
      <p className={muted}>
        Client · {CLIENT_TYPE_LABEL[m.type]}
        {m.phone ? ` · ${m.phone}` : ''}
        {m.trashed ? (
          <>
            {' · '}
            <span className="font-medium text-foreground">In Trash</span>
          </>
        ) : (
          <>
            {' · '}
            <Link
              href={`/clients/${m.id}`}
              className="font-medium text-emerald-strong underline-offset-2 hover:underline"
            >
              Open client
            </Link>
          </>
        )}
      </p>
    );
  const role = PARTY_ROLE_LABEL[m.role];
  if (!m.case)
    return (
      <p className={`${muted} flex items-center gap-1.5`}>
        <Lock className="size-3.5 shrink-0" aria-hidden />
        <span>{role} on a case you’re not assigned to. Ask an Admin.</span>
      </p>
    );
  return (
    <p className={muted}>
      {role} in{' '}
      {m.case.trashed ? (
        <span className="font-medium text-foreground">{m.case.title}</span>
      ) : (
        <Link
          href={`/cases/${m.case.id}`}
          className="font-medium text-emerald-strong underline-offset-2 hover:underline"
        >
          {m.case.title}
        </Link>
      )}
      {m.case.suitNumber ? <span className="font-mono text-xs"> · {m.case.suitNumber}</span> : null}
      {' · '}
      {m.case.trashed ? 'In Trash' : CASE_STATUS_LABEL[m.case.status]}
    </p>
  );
}
