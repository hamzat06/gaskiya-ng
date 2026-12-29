'use client';
import {
  type CasesAnalytics,
  type HearingsAnalytics,
  monthsOf,
  presetRange,
  previousRange,
} from '@gaskiya/shared';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { CasesSection, HearingsSection } from './sections';

/** Made-up figures for the preview behind the "Available on Pro" card. Never the firm's own. */
function samples(today: string): { cases: CasesAnalytics; hearings: HearingsAnalytics } {
  const period = presetRange('LAST_6_MONTHS', today);
  const previous = previousRange(period);
  const months = monthsOf(period);
  const opened = [9, 7, 11, 8, 6, 7];
  const closed = [4, 6, 5, 7, 3, 6];
  const hearings = [38, 31, 44, 41, 36, 24];
  const adjourned = [22, 19, 25, 26, 20, 13];
  const rank = (rows: [string, number][]) =>
    rows.map(([name, count], i) => ({ id: `sample-${i}`, name, count }));
  return {
    cases: {
      period,
      previous,
      months: months.map((month, i) => ({ month, opened: opened[i] ?? 0, closed: closed[i] ?? 0 })),
      opened: 48,
      previousOpened: 39,
      closed: 31,
      previousClosed: 35,
      closedEstimated: 0,
      imported: 0,
      openNow: 112,
      openAtStart: 95,
      averageDaysToClose: 225,
      averageBasis: 31,
      byType: [
        { id: 'COMMERCIAL', name: 'Commercial', count: 31 },
        { id: 'LAND_PROPERTY', name: 'Land and property', count: 24 },
        { id: 'CIVIL', name: 'Civil', count: 19 },
        { id: 'EMPLOYMENT', name: 'Employment', count: 11 },
      ],
      byCourt: rank([
        ['High Court, Ikeja', 34],
        ['High Court, Lagos Island', 27],
        ['Federal High Court, Lagos', 18],
        ['Magistrates’ Court, Yaba', 9],
      ]),
      byLawyer: rank([
        ['Lawyer A', 41],
        ['Lawyer B', 33],
        ['Lawyer C', 28],
        ['Lawyer D', 17],
      ]),
    },
    hearings: {
      period,
      previous,
      months: months.map((month, i) => ({
        month,
        hearings: hearings[i] ?? 0,
        withOutcome: hearings[i] ?? 0,
        adjourned: adjourned[i] ?? 0,
      })),
      hearings: 214,
      previousHearings: 196,
      withOutcome: 214,
      adjourned: 125,
      previousWithOutcome: 190,
      previousAdjourned: 116,
      missingNow: 3,
      next30Days: 52,
      busiestCourts: rank([
        ['High Court, Ikeja', 71],
        ['High Court, Lagos Island', 58],
        ['Federal High Court, Lagos', 39],
      ]),
    },
  };
}

/**
 * Firms on Solo, Chambers and Firm: sample charts, blurred and out of reach of keyboard and
 * screen readers, under a card naming what Pro adds.
 */
export function LockedPreview({ today, isAdmin }: { today: string; isAdmin: boolean }) {
  const s = samples(today);
  return (
    <div className="relative">
      <div
        aria-hidden
        inert
        className="pointer-events-none select-none opacity-55 blur-[3px] saturate-[.6]"
      >
        <CasesSection data={s.cases} linked={false} />
        <HearingsSection data={s.hearings} today={today} linked={false} />
      </div>
      <div className="absolute inset-x-0 top-10 z-10 mx-auto w-[min(30rem,94%)] rounded-2xl border border-border bg-card p-6 text-center shadow-lift sm:top-24">
        <span className="mx-auto mb-3 flex size-11 items-center justify-center rounded-full bg-success-bg text-emerald-strong">
          <Lock className="size-5" aria-hidden />
        </span>
        <h2 className="font-display text-[1.375rem] font-semibold text-evergreen">
          Available on Pro
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          See your firm’s figures over any period, compared with the period before.
        </p>
        <ul className="mt-4 mb-5 list-disc space-y-1 pl-5 text-left text-sm leading-relaxed">
          <li>New and closed cases, by type, court and lawyer</li>
          <li>Hearings per month and how often they’re adjourned</li>
          <li>Each lawyer’s open cases and coming hearings</li>
          <li>Billed, received and outstanding, with invoice ageing</li>
          <li>Every chart opens the list behind it; download it all as Excel</li>
        </ul>
        {isAdmin ? (
          <Button asChild>
            <Link href="/settings/billing">See plans</Link>
          </Button>
        ) : (
          <p className="text-sm font-medium">Ask an Admin about moving to Pro.</p>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          The figures behind this card are samples, not your firm’s.
        </p>
      </div>
    </div>
  );
}
