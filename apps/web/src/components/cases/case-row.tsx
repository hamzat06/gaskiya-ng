import { type CaseSummary, formatDate } from '@gaskiya/shared';
import Link from 'next/link';
import { Avatar } from '@/components/ui/avatar';
import { DateBlock } from './date-block';
import { StatusBadge } from './status-badge';

/** One case in a list. The whole row is the link; it reads well on a phone and on a laptop. */
export function CaseRow({ c, showClient = true }: { c: CaseSummary; showClient?: boolean }) {
  const meta = [showClient ? c.client.name : null, c.court?.name].filter(Boolean).join(' · ');
  return (
    <li>
      <Link
        href={`/cases/${c.id}`}
        className="flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none sm:px-6"
      >
        <DateBlock iso={c.nextHearingAt} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-semibold text-foreground">{c.title}</span>
            <StatusBadge status={c.status} />
          </p>
          <p className="mt-0.5 truncate text-[0.8125rem] text-muted-foreground">
            {c.suitNumber ? (
              <span className="font-mono text-xs">{c.suitNumber}</span>
            ) : (
              'No suit number yet'
            )}
            {meta ? ` · ${meta}` : ''}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {c.nextHearingAt ? `Next hearing ${formatDate(c.nextHearingAt)}` : 'No hearing yet'}
          </p>
        </div>
        <div
          className="hidden shrink-0 items-center -space-x-1 sm:flex"
          aria-label={
            c.assignees.length
              ? `Assigned: ${c.assignees.map((a) => a.name).join(', ')}`
              : 'Nobody assigned'
          }
        >
          {c.assignees.slice(0, 3).map((a) => (
            <span key={a.membershipId} title={a.name} className="rounded-full ring-2 ring-card">
              <Avatar name={a.name} size="sm" />
            </span>
          ))}
          {c.assignees.length > 3 ? (
            <span className="inline-flex size-7 items-center justify-center rounded-full bg-muted text-[0.6875rem] font-semibold ring-2 ring-card">
              +{c.assignees.length - 3}
            </span>
          ) : null}
        </div>
      </Link>
    </li>
  );
}
