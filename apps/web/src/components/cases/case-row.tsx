import type { CaseSummary } from '@gaskiya/shared';
import Link from 'next/link';
import { AvatarStack } from '@/components/ui/avatar';
import { DateBlock } from './date-block';
import { nextHearingText } from './hearing-status';
import { StatusBadge } from './status-badge';

/** One case in a list. The whole row is the link; it reads well on a phone and on a laptop. */
export function CaseRow({
  c,
  showClient = true,
  detail,
}: {
  c: CaseSummary;
  showClient?: boolean;
  /** Replaces the next-hearing line. */
  detail?: string;
}) {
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
          <p className="mt-0.5 text-xs text-muted-foreground">{detail ?? nextHearingText(c)}</p>
        </div>
        {c.assignees.length ? (
          <AvatarStack
            className="hidden sm:flex"
            people={c.assignees.map((a) => ({ id: a.membershipId, name: a.name }))}
          />
        ) : null}
      </Link>
    </li>
  );
}
