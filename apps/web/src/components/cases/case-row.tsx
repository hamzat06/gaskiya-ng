import { type CaseSummary, formatDate } from '@gaskiya/shared';
import Link from 'next/link';
import { StatusBadge } from './status-badge';

/** One case in a list: works as a card on phones and a row on wider screens. */
export function CaseRow({ c, showClient = true }: { c: CaseSummary; showClient?: boolean }) {
  return (
    <li className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={`/cases/${c.id}`} className="font-medium text-emerald-strong hover:underline">
            {c.title}
          </Link>
          <p className="text-sm text-muted-foreground">
            {[c.suitNumber, showClient ? c.client.name : null, c.court?.name].filter(Boolean).join(' · ') || 'No suit number yet'}
          </p>
        </div>
        <StatusBadge status={c.status} />
      </div>
      <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <div className="flex gap-1">
          <dt className="text-muted-foreground">Next hearing:</dt>
          <dd className="font-medium">{c.nextHearingAt ? formatDate(c.nextHearingAt) : 'No hearing yet'}</dd>
        </div>
        <div className="flex min-w-0 gap-1">
          <dt className="shrink-0 text-muted-foreground">Assigned:</dt>
          <dd className="truncate">{c.assignees.length ? c.assignees.map((a) => a.name).join(', ') : 'Nobody yet'}</dd>
        </div>
      </dl>
    </li>
  );
}
