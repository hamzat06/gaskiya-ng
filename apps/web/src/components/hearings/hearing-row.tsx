'use client';
import type { HearingListItem } from '@gaskiya/shared';
import { ClipboardCheck } from 'lucide-react';
import Link from 'next/link';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  hearingLabel,
  HearingStateBadge,
  HearingTile,
  purposeText,
  timeText,
} from './hearing-bits';
import { OutcomeDialog } from './hearing-dialogs';

/**
 * One hearing in a firm-wide list. The case title links to the case (the whole row is its hit
 * area); "Record outcome" sits above that link so it can be tapped on its own.
 */
export function HearingRow({ h, showDate = true }: { h: HearingListItem; showDate?: boolean }) {
  const meta = [h.case.suitNumber, h.case.court].filter(Boolean).join(' · ');
  return (
    // Sized by the row's own width: in the dashboard's narrow column the avatars go and the
    // button keeps only its icon, so the case title keeps its room.
    <li className="@container relative flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-muted/50 sm:px-6">
      {showDate ? (
        <HearingTile h={h} />
      ) : (
        <span
          aria-hidden
          className="inline-flex w-16 shrink-0 justify-center rounded-lg bg-emerald-strong/10 py-2 text-[0.8125rem] font-semibold text-emerald-strong"
        >
          {h.time ? timeText(h.time).replace(' ', ' ') : '—'}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[0.8125rem] font-semibold text-emerald-strong">
            {purposeText(h)}
          </span>
          <HearingStateBadge h={h} />
        </p>
        <Link
          href={`/cases/${h.case.id}`}
          aria-label={`${h.case.title}: ${hearingLabel(h)}`}
          className="mt-0.5 block truncate text-sm font-semibold text-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"
        >
          {h.case.title}
        </Link>
        <p className="truncate text-[0.8125rem] text-muted-foreground">
          {meta || 'No suit number or court yet'}
          {!h.time && !showDate ? ' · Time not set' : ''}
        </p>
        {h.state === 'DONE' && h.outcome ? (
          <p className="mt-1 line-clamp-2 text-[0.8125rem] text-foreground/80">{h.outcome}</p>
        ) : null}
      </div>
      <div className="relative z-10 flex shrink-0 items-center gap-3">
        <div className="hidden items-center -space-x-1 @[40rem]:flex" aria-hidden>
          {h.case.assignees.slice(0, 3).map((a) => (
            <span key={a.membershipId} title={a.name} className="rounded-full ring-2 ring-card">
              <Avatar name={a.name} size="sm" />
            </span>
          ))}
        </div>
        {h.canRecordOutcome ? (
          <OutcomeDialog
            hearing={h}
            trigger={
              <Button
                size="sm"
                variant={h.state === 'MISSING' ? 'default' : 'outline'}
                aria-label={`Record outcome: ${h.case.title}`}
              >
                <ClipboardCheck aria-hidden />
                <span className="sr-only @[34rem]:not-sr-only">Record outcome</span>
              </Button>
            }
          />
        ) : null}
      </div>
    </li>
  );
}
