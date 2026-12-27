import { type CaseSummary, formatDate } from '@gaskiya/shared';
import Link from 'next/link';
import { Avatar } from '@/components/ui/avatar';
import { StatusBadge } from './status-badge';

/**
 * Cases as a table, for laptops: faster to scan suit numbers, courts and dates side by side.
 * Phones keep the card rows. The title links to the case and covers the whole row.
 */
export function CaseTable({
  cases,
  label,
  busy,
}: {
  cases: CaseSummary[];
  label: string;
  busy?: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
      <table aria-label={label} aria-busy={busy} className="w-full table-fixed text-left text-sm">
        <thead className="border-b border-border bg-muted/40 text-xs font-semibold text-muted-foreground">
          <tr>
            <th scope="col" className="w-[34%] px-5 py-3">
              Case
            </th>
            <th scope="col" className="w-[16%] px-3 py-3">
              Suit number
            </th>
            <th scope="col" className="w-[18%] px-3 py-3">
              Court
            </th>
            <th scope="col" className="w-[14%] px-3 py-3">
              Next hearing
            </th>
            <th scope="col" className="w-[9%] px-3 py-3">
              Status
            </th>
            <th scope="col" className="w-[9%] px-5 py-3">
              Assigned
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {cases.map((c) => (
            <tr key={c.id} className="relative transition-colors hover:bg-muted/50">
              <td className="px-5 py-3">
                <Link
                  href={`/cases/${c.id}`}
                  className="block truncate font-semibold text-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                >
                  {c.title}
                </Link>
                <span className="block truncate text-[0.8125rem] text-muted-foreground">
                  {c.client.name}
                </span>
              </td>
              <td className="truncate px-3 py-3 font-mono text-xs">
                {c.suitNumber ?? <span className="font-sans text-muted-foreground">None yet</span>}
              </td>
              <td className="truncate px-3 py-3 text-[0.8125rem]" title={c.court?.name}>
                {c.court?.name ?? <span className="text-muted-foreground">Not chosen</span>}
              </td>
              <td className="px-3 py-3 text-[0.8125rem] whitespace-nowrap">
                {c.nextHearingAt ? (
                  <span className="font-medium text-emerald-strong">
                    {formatDate(c.nextHearingAt)}
                  </span>
                ) : (
                  <span className="text-muted-foreground">None</span>
                )}
              </td>
              <td className="px-3 py-3">
                <StatusBadge status={c.status} />
              </td>
              <td className="px-5 py-3">
                <span
                  className="flex -space-x-1"
                  aria-label={
                    c.assignees.length
                      ? `Assigned: ${c.assignees.map((a) => a.name).join(', ')}`
                      : 'Nobody assigned'
                  }
                >
                  {c.assignees.slice(0, 3).map((a) => (
                    <span
                      key={a.membershipId}
                      title={a.name}
                      className="rounded-full ring-2 ring-card"
                    >
                      <Avatar name={a.name} size="sm" />
                    </span>
                  ))}
                  {!c.assignees.length ? (
                    <span className="text-[0.8125rem] text-muted-foreground">—</span>
                  ) : null}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
