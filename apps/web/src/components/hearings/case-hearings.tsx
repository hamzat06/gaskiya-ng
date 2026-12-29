'use client';
import { type CaseHearingsResponse, formatDateTime, type Hearing } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { CalendarPlus, ClipboardCheck, Gavel, Pencil, Undo2 } from 'lucide-react';
import { errorText } from '@/components/cases/data';
import { useReadOnly } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  hearingLabel,
  HearingStateBadge,
  HearingTile,
  purposeText,
  whenText,
} from './hearing-bits';
import {
  DeleteHearing,
  HearingFormDialog,
  OutcomeDialog,
  useRefreshHearings,
} from './hearing-dialogs';
import { TellClientButton } from './tell-client';

/**
 * A case's hearings as a timeline, newest first, with the one that needs attention (outcome
 * missing, or the next upcoming) pinned on top.
 */
export function CaseHearings({ caseId }: { caseId: string }) {
  const readOnly = useReadOnly();
  const q = useQuery({
    queryKey: ['case-hearings', caseId],
    queryFn: () => api<CaseHearingsResponse>(`/cases/${caseId}/hearings`),
  });
  const all = q.data?.hearings ?? [];
  const missing = all.filter((h) => h.state === 'MISSING');
  const upcoming = all.filter((h) => h.state === 'UPCOMING');
  const focus = missing.at(-1) ?? upcoming.at(-1) ?? null; // oldest missing, else the soonest upcoming
  const rest = all.filter((h) => h !== focus);

  return (
    <section aria-labelledby="hearings-heading">
      <Card className="overflow-hidden">
        <CardHeader
          id="hearings-heading"
          title="Hearings"
          description="Everyone assigned gets an email reminder the day before."
          action={
            readOnly ? null : (
              <HearingFormDialog
                caseId={caseId}
                trigger={
                  <Button size="sm">
                    <CalendarPlus aria-hidden /> Add hearing
                  </Button>
                }
              />
            )
          }
        />
        {q.error ? (
          <div className="p-5">
            <Alert>{errorText(q.error, 'Could not load hearings.')}</Alert>
          </div>
        ) : null}
        {q.isLoading ? (
          <div className="p-5">
            <ListSkeleton rows={2} />
          </div>
        ) : null}
        {q.data && !all.length ? (
          <div className="p-5">
            <EmptyState
              icon={Gavel}
              className="border-0 bg-transparent py-6"
              title="No hearings yet"
              hint={readOnly ? undefined : 'Add the next date the court has given.'}
            />
          </div>
        ) : null}

        {focus ? <FocusHearing h={focus} /> : null}

        {rest.length ? (
          <ol aria-label="All hearings" className="relative px-5 py-4 sm:px-6">
            {rest.map((h, i) => (
              <TimelineItem key={h.id} h={h} last={i === rest.length - 1} />
            ))}
          </ol>
        ) : null}
      </Card>
    </section>
  );
}

/** The hearing that needs attention now, with its main action as a full button. */
function FocusHearing({ h }: { h: Hearing }) {
  const missing = h.state === 'MISSING';
  const refresh = useRefreshHearings();
  const actions = (
    <>
      {h.canRecordOutcome ? (
        <OutcomeDialog
          hearing={h}
          trigger={
            <Button>
              <ClipboardCheck aria-hidden /> Record outcome
            </Button>
          }
        />
      ) : null}
      {h.canEdit ? (
        <HearingFormDialog
          caseId={h.caseId}
          hearing={h}
          trigger={
            <Button variant="outline" aria-label={`Change hearing: ${hearingLabel(h)}`}>
              <Pencil aria-hidden /> Change
            </Button>
          }
        />
      ) : null}
    </>
  );
  // Laid out by the card's own width (container queries), not the window's: the case page puts
  // this card in a narrow column on mid-size screens. Date box and details stay side by side;
  // the actions sit beside them only when the card has room (40rem), else on their own row
  // below, left-aligned and wrapping. "Tell the client" always takes its own full-width row
  // under the actions.
  return (
    <div
      data-part="hearing-card"
      className={cn(
        '@container border-b border-border px-5 py-5 sm:px-6',
        missing ? 'bg-danger-bg/50' : 'bg-success-bg/40',
      )}
    >
      <div className="flex flex-col gap-4 @[40rem]:flex-row @[40rem]:items-center">
        <div data-part="hearing-main" className="flex min-w-0 flex-1 items-center gap-4">
          <HearingTile h={h} className="w-16 shrink-0 py-2" />
          <div data-part="hearing-details" className="min-w-[11rem] flex-1">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {missing ? 'Needs an outcome' : 'Next hearing'}
            </p>
            <p className="mt-0.5 flex flex-wrap items-center gap-2 text-base font-semibold">
              {purposeText(h)} <HearingStateBadge h={h} />
            </p>
            <p className="text-sm text-muted-foreground">{whenText(h)}</p>
            {h.clientToldAt ? (
              <p className="mt-0.5 text-xs text-muted-foreground">
                Client told{h.clientToldByName ? ` by ${h.clientToldByName}` : ''},{' '}
                {formatDateTime(h.clientToldAt)}
              </p>
            ) : null}
          </div>
        </div>
        {h.canRecordOutcome || h.canEdit ? (
          <div data-part="hearing-actions" className="flex shrink-0 flex-wrap gap-2">
            {actions}
          </div>
        ) : null}
      </div>
      <div data-part="hearing-tell" className="empty:hidden mt-3 w-full">
        <TellClientButton hearing={h} onDone={() => refresh(h.caseId)} />
      </div>
    </div>
  );
}

function TimelineItem({ h, last }: { h: Hearing; last: boolean }) {
  const refresh = useRefreshHearings();
  return (
    <li className="relative flex items-start gap-4 pb-5 last:pb-0">
      {!last ? (
        <span aria-hidden className="absolute top-[4.25rem] bottom-1 left-7 w-px bg-border" />
      ) : null}
      <HearingTile h={h} />
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">{purposeText(h)}</span>
          <HearingStateBadge h={h} />
        </p>
        <p className="text-[0.8125rem] text-muted-foreground">{whenText(h)}</p>
        {h.outcome ? (
          <div className="mt-2 rounded-lg bg-muted/60 px-3 py-2 text-sm">
            <p className="whitespace-pre-wrap">{h.outcome}</p>
            {h.adjourned ? (
              <p className="mt-1 text-[0.8125rem] text-muted-foreground">
                Adjourned{h.nextHearing ? ` to ${whenText(h.nextHearing)}` : ''}
                {h.adjournmentReason ? `. Reason: ${h.adjournmentReason}` : ''}
              </p>
            ) : null}
            {h.clientUpdate ? (
              <p className="mt-1.5 border-l-2 border-emerald pl-2 text-[0.8125rem] whitespace-pre-wrap">
                <span className="font-medium">On the client link:</span> {h.clientUpdate}
              </p>
            ) : null}
            {h.recordedByName && h.outcomeRecordedAt ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Recorded by {h.recordedByName}, {formatDateTime(h.outcomeRecordedAt)}
              </p>
            ) : null}
          </div>
        ) : null}
        {h.clientToldAt && h.state !== 'CANCELLED' ? (
          <p className="mt-1 text-xs text-muted-foreground">
            Client told{h.clientToldByName ? ` by ${h.clientToldByName}` : ''},{' '}
            {formatDateTime(h.clientToldAt)}
          </p>
        ) : null}
        {h.state === 'CANCELLED' ? (
          <div className="mt-2 rounded-lg bg-muted/60 px-3 py-2 text-[0.8125rem] text-muted-foreground">
            <p>
              Cancelled{h.cancelledByName ? ` by ${h.cancelledByName}` : ''}
              {h.cancelledAt ? `, ${formatDateTime(h.cancelledAt)}` : ''}
            </p>
            {h.cancelReason ? <p className="mt-0.5">Reason: {h.cancelReason}</p> : null}
          </div>
        ) : null}
        {h.state === 'CANCELLED' && h.canDelete ? (
          <div className="mt-2">
            <DeleteHearing hearing={h} size="sm" />
          </div>
        ) : null}
        {h.canRecordOutcome || h.canEdit || h.canCorrectOutcome ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {h.canRecordOutcome ? (
              <OutcomeDialog
                hearing={h}
                trigger={
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Record outcome: ${hearingLabel(h)}`}
                  >
                    <ClipboardCheck aria-hidden /> Record outcome
                  </Button>
                }
              />
            ) : null}
            {h.canEdit ? (
              <HearingFormDialog
                caseId={h.caseId}
                hearing={h}
                trigger={
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Change hearing: ${hearingLabel(h)}`}
                  >
                    <Pencil aria-hidden /> Change
                  </Button>
                }
              />
            ) : null}
            {h.canCorrectOutcome ? (
              <OutcomeDialog
                hearing={h}
                mode="correct"
                trigger={
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Correct outcome: ${hearingLabel(h)}`}
                  >
                    <Undo2 aria-hidden /> Correct outcome
                  </Button>
                }
              />
            ) : null}
            <TellClientButton hearing={h} onDone={() => refresh(h.caseId)} />
          </div>
        ) : null}
      </div>
    </li>
  );
}
