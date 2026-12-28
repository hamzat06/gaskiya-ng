'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  type CaseLinkStatus,
  addDays,
  formatDateKey,
  type Hearing,
  HEARING_PURPOSE_LABEL,
  HearingBody,
  HearingPurpose,
  OutcomeBody,
  type OutcomeResponse,
} from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { type FieldValues, useForm, type UseFormRegister } from 'react-hook-form';
import type { z } from 'zod';
import { caseLinkKey } from '@/components/cases/client-link-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { cn } from '@/lib/utils';
import { purposeText, whenText } from './hearing-bits';
import { TellClientTick, tellClient, useClientUpdate } from './tell-client';
import { useWeekendCheck } from './weekend-check';

/** Everything that shows hearings, notes or a case's next hearing date. */
export function useRefreshHearings() {
  const qc = useQueryClient();
  return async (caseId: string) => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['hearings'] }),
      qc.invalidateQueries({ queryKey: ['case-hearings', caseId] }),
      qc.invalidateQueries({ queryKey: ['notes', caseId] }),
      qc.invalidateQueries({ queryKey: ['case', caseId] }),
      qc.invalidateQueries({ queryKey: ['cases'] }),
    ]);
  };
}

// ───────────── Schedule or reschedule ─────────────

type HearingValues = z.input<typeof HearingBody>;

/** Add a hearing to a case, or change one with no outcome yet (and cancel or delete it from here). */
export function HearingFormDialog({
  caseId,
  hearing,
  trigger,
}: {
  caseId: string;
  hearing?: Hearing;
  trigger: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const refresh = useRefreshHearings();
  const [formError, setFormError] = useState('');
  const [tell, setTell] = useState(false);
  const clientUpdate = useClientUpdate(caseId, open && !hearing);
  const weekend = useWeekendCheck();
  const formRef = useRef<HTMLFormElement>(null);
  const form = useForm<HearingValues>({
    resolver: zodResolver(HearingBody),
    defaultValues: hearing
      ? {
          date: hearing.date,
          time: hearing.time ?? '',
          purpose: hearing.purpose,
          purposeDetail: hearing.purposeDetail ?? '',
        }
      : { date: '', time: '', purpose: 'MENTION', purposeDetail: '' },
    shouldUnregister: true,
  });
  const { register, handleSubmit, setError, formState, watch, reset, setFocus } = form;

  const submit = handleSubmit(async (values) => {
    setFormError('');
    // Only when the date is new: an unchanged weekend date was already kept once.
    if (values.date !== hearing?.date && weekend.needsAnswer(values.date)) return;
    try {
      const saved = await api<Hearing>(
        hearing ? `/hearings/${hearing.id}` : `/cases/${caseId}/hearings`,
        { method: hearing ? 'PUT' : 'POST', body: values },
      );
      const status = clientUpdate.data;
      if (!hearing && tell && status && !status.blocked)
        await tellClient(saved.id, status.client.name);
      await refresh(caseId);
      toast.success(hearing ? 'Hearing updated' : 'Hearing added', {
        description: hearing
          ? undefined
          : 'Everyone assigned gets an email reminder the day before.',
      });
      setOpen(false);
      setTell(false);
      if (!hearing) reset();
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          setFormError('');
          weekend.reset();
        }
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader
          title={hearing ? 'Change hearing' : 'Add a hearing'}
          description={
            hearing ? whenText(hearing) : 'Leave the time blank if the court hasn’t given one.'
          }
        />
        <form ref={formRef} onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="space-y-4">
            {formError ? <Alert>{formError}</Alert> : null}
            <ScheduleFields
              prefix=""
              register={register as unknown as UseFormRegister<FieldValues>}
              errors={formState.errors as ScheduleErrors}
              purpose={watch('purpose')}
              minDate={undefined}
            />
            {!hearing ? (
              <TellClientTick status={clientUpdate.data} checked={tell} onChange={setTell} />
            ) : null}
            {weekend.prompt(
              () => formRef.current?.requestSubmit(),
              () => setFocus('date'),
            )}
          </DialogBody>
          <DialogFooter className={cn(hearing && 'sm:justify-between')}>
            {hearing ? (
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                {hearing.canDelete ? (
                  <DeleteHearing hearing={hearing} onDone={() => setOpen(false)} />
                ) : null}
                {hearing.canCancel ? (
                  <CancelHearing hearing={hearing} onDone={() => setOpen(false)} />
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Close
              </Button>
              <Button type="submit" disabled={formState.isSubmitting}>
                {formState.isSubmitting ? 'Saving…' : hearing ? 'Save changes' : 'Add hearing'}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Takes the hearing off the list. It stays on the case as "Cancelled", with who, when and why,
 * and nobody is reminded about it.
 */
function CancelHearing({ hearing, onDone }: { hearing: Hearing; onDone: () => void }) {
  const refresh = useRefreshHearings();
  const [reason, setReason] = useState('');
  return (
    <ConfirmDialog
      trigger={
        <Button type="button" variant="destructive-outline">
          Cancel hearing
        </Button>
      }
      title="Cancel this hearing?"
      description={`The ${purposeText(hearing).toLowerCase()} on ${formatDateKey(hearing.date)} stays on the case as “Cancelled”, and nobody is reminded about it.`}
      confirmLabel="Cancel hearing"
      pendingLabel="Cancelling…"
      destructive
      onConfirm={async () => {
        await api(`/hearings/${hearing.id}/cancel`, { body: { reason } });
        await refresh(hearing.caseId);
        toast.success('Hearing cancelled');
        setReason('');
        onDone();
      }}
    >
      <Field id={`cancel-reason-${hearing.id}`} label="Reason" optional>
        <Textarea
          id={`cancel-reason-${hearing.id}`}
          rows={2}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Taken off the cause list"
        />
      </Field>
    </ConfirmDialog>
  );
}

/** Removes it completely, for one added by mistake. Whoever added it (24 hours) or an Admin. */
export function DeleteHearing({
  hearing,
  onDone,
  size,
}: {
  hearing: Hearing;
  onDone?: () => void;
  size?: 'sm';
}) {
  const refresh = useRefreshHearings();
  return (
    <ConfirmDialog
      trigger={
        <Button
          type="button"
          variant="ghost"
          size={size}
          aria-label={`Delete hearing: ${purposeText(hearing)}, ${formatDateKey(hearing.date)}`}
        >
          Delete
        </Button>
      }
      title="Delete this hearing?"
      description="Only for a hearing added by mistake: it disappears from the case completely. If it just won’t hold, cancel it instead so the case keeps a record."
      confirmLabel="Delete hearing"
      pendingLabel="Deleting…"
      destructive
      onConfirm={async () => {
        await api(`/hearings/${hearing.id}`, { method: 'DELETE' });
        await refresh(hearing.caseId);
        toast.success('Hearing deleted');
        onDone?.();
      }}
    />
  );
}

/** Date, time, purpose and (for "Other") what it's for. `prefix` is "" or "next.". */
function ScheduleFields({
  prefix,
  register,
  errors,
  purpose,
  minDate,
}: {
  prefix: '' | 'next.';
  /** The field names differ by prefix, so the form's own types can't follow them here. */
  register: UseFormRegister<FieldValues>;
  errors: ScheduleErrors;
  purpose: string | undefined;
  minDate: string | undefined;
}) {
  const e = errors;
  const id = (name: string) => `${prefix ? 'next-' : 'hearing-'}${name}`;
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field id={id('date')} label={prefix ? 'Next date' : 'Date'} error={e.date?.message}>
          <Input
            id={id('date')}
            type="date"
            min={minDate}
            aria-invalid={!!e.date}
            {...register(`${prefix}date`)}
          />
        </Field>
        <Field id={id('time')} label="Time" optional error={e.time?.message}>
          <Input
            id={id('time')}
            type="time"
            aria-invalid={!!e.time}
            {...register(`${prefix}time`)}
          />
        </Field>
      </div>
      <Field
        id={id('purpose')}
        label={prefix ? 'Next hearing is for' : 'Purpose'}
        error={e.purpose?.message}
      >
        <Select id={id('purpose')} {...register(`${prefix}purpose`)}>
          {HearingPurpose.options.map((p) => (
            <option key={p} value={p}>
              {HEARING_PURPOSE_LABEL[p]}
            </option>
          ))}
        </Select>
      </Field>
      {purpose === 'OTHER' ? (
        <Field id={id('purposeDetail')} label="What is it for?" error={e.purposeDetail?.message}>
          <Input
            placeholder="Enter what it is for"
            id={id('purposeDetail')}
            aria-invalid={!!e.purposeDetail}
            {...register(`${prefix}purposeDetail`)}
          />
        </Field>
      ) : null}
    </>
  );
}

type ScheduleErrors = Partial<
  Record<'date' | 'time' | 'purpose' | 'purposeDetail', { message?: string }>
>;

// ───────────── Outcome ─────────────

type OutcomeValues = z.input<typeof OutcomeBody>;

/** Common results, one tap to start the sentence. They only fill the box; it stays editable. */
const QUICK = [
  { label: 'Adjourned', text: 'Adjourned', adjourned: true },
  { label: 'Ruling delivered', text: 'Ruling delivered', adjourned: false },
  { label: 'Judgment delivered', text: 'Judgment delivered', adjourned: false },
  { label: 'Struck out', text: 'Matter struck out', adjourned: false },
  { label: 'Settled', text: 'Matter settled out of court', adjourned: false },
];

/** Record what happened, or (the recorder, within 24 hours) correct it. */
export function OutcomeDialog({
  hearing,
  trigger,
  mode = 'record',
}: {
  hearing: Hearing;
  trigger: React.ReactNode;
  mode?: 'record' | 'correct';
}) {
  const [open, setOpen] = useState(false);
  const refresh = useRefreshHearings();
  const [formError, setFormError] = useState('');
  const [tell, setTell] = useState(false);
  const correcting = mode === 'correct';
  const clientUpdate = useClientUpdate(hearing.caseId, open && !correcting);
  // The "Client update" box appears only while the case's client link is on.
  const link = useQuery({
    queryKey: caseLinkKey(hearing.caseId),
    queryFn: () => api<CaseLinkStatus>(`/cases/${hearing.caseId}/link`),
    enabled: open,
  });
  const linkOn = link.data?.state === 'ON' || !!hearing.clientUpdate;
  const weekend = useWeekendCheck();
  const formRef = useRef<HTMLFormElement>(null);
  const defaults = (): OutcomeValues =>
    correcting
      ? {
          outcome: hearing.outcome ?? '',
          adjourned: hearing.adjourned,
          adjournmentReason: hearing.adjournmentReason ?? '',
          clientUpdate: hearing.clientUpdate ?? '',
          next: hearing.nextHearing
            ? {
                date: hearing.nextHearing.date,
                time: hearing.nextHearing.time ?? '',
                purpose: hearing.nextHearing.purpose,
                purposeDetail: hearing.nextHearing.purposeDetail ?? '',
              }
            : { date: '', time: '', purpose: 'MENTION', purposeDetail: '' },
        }
      : {
          outcome: '',
          adjourned: false,
          adjournmentReason: '',
          clientUpdate: '',
          next: {
            date: '',
            time: hearing.time ?? '',
            purpose: hearing.purpose,
            purposeDetail: hearing.purposeDetail ?? '',
          },
        };
  const form = useForm<OutcomeValues>({
    resolver: zodResolver(OutcomeBody),
    defaultValues: defaults(),
    shouldUnregister: true,
  });
  const { register, handleSubmit, setError, setValue, formState, watch, reset, setFocus } = form;
  const adjourned = watch('adjourned');

  const submit = handleSubmit(async (values) => {
    setFormError('');
    const nextDate = values.adjourned ? values.next?.date : undefined;
    if (nextDate !== hearing.nextHearing?.date && weekend.needsAnswer(nextDate)) return;
    try {
      const res = await api<OutcomeResponse>(`/hearings/${hearing.id}/outcome`, {
        method: correcting ? 'PUT' : 'POST',
        body: values.adjourned
          ? values
          : { outcome: values.outcome, adjourned: false, clientUpdate: values.clientUpdate },
      });
      const status = clientUpdate.data;
      if (!correcting && tell && res.nextHearing && status && !status.blocked)
        await tellClient(res.nextHearing.id, status.client.name);
      await refresh(hearing.caseId);
      toast.success(correcting ? 'Outcome corrected' : 'Outcome recorded', {
        description: correcting
          ? res.nextHearing
            ? `Next hearing: ${whenText(res.nextHearing)}. The case note was updated.`
            : 'The case note was updated.'
          : res.nextHearing
            ? `Next hearing added: ${whenText(res.nextHearing)}. A note was added to the case.`
            : 'A note was added to the case.',
      });
      setOpen(false);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          reset(defaults());
          setTell(false);
        } else {
          setFormError('');
          weekend.reset();
        }
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader
          title={correcting ? 'Correct the outcome' : 'Record the outcome'}
          description={`${purposeText(hearing)} · ${whenText(hearing)}`}
        />
        <form ref={formRef} onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <DialogBody className="space-y-4">
            {formError ? <Alert>{formError}</Alert> : null}
            {!correcting ? (
              <div className="flex flex-wrap gap-2" role="group" aria-label="Quick outcomes">
                {QUICK.map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    className="min-h-9 rounded-lg border border-border-strong bg-card px-3 text-[0.8125rem] font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    onClick={() => {
                      setValue('outcome', q.text, { shouldValidate: false });
                      setValue('adjourned', q.adjourned);
                    }}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            ) : null}
            <Field id="outcome" label="What happened" error={formState.errors.outcome?.message}>
              <Textarea
                id="outcome"
                rows={3}
                aria-invalid={!!formState.errors.outcome}
                placeholder="For example: Plaintiff’s witness cross-examined; matter adjourned for defence."
                {...register('outcome')}
              />
            </Field>

            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 text-sm font-medium">
              <input
                type="checkbox"
                className="size-4 accent-emerald-strong"
                {...register('adjourned')}
              />
              Adjourned to another date
            </label>

            {linkOn ? (
              <Field
                id="clientUpdate"
                label="Client update"
                optional
                hint="Shown on the client's case update link. Write it for the client: the outcome above is never shown to them."
                error={formState.errors.clientUpdate?.message}
              >
                <Textarea
                  id="clientUpdate"
                  rows={3}
                  maxLength={1000}
                  aria-invalid={!!formState.errors.clientUpdate}
                  placeholder="For example: The court heard your witness. The next date is fixed."
                  {...register('clientUpdate')}
                />
              </Field>
            ) : null}

            {adjourned ? (
              <div className="space-y-4 rounded-xl border border-border p-4">
                <Field
                  id="adjournmentReason"
                  label="Reason for the adjournment"
                  error={formState.errors.adjournmentReason?.message}
                >
                  <Input
                    id="adjournmentReason"
                    aria-invalid={!!formState.errors.adjournmentReason}
                    placeholder="For example: Judge on annual leave"
                    {...register('adjournmentReason')}
                  />
                </Field>
                <ScheduleFields
                  prefix="next."
                  register={register as unknown as UseFormRegister<FieldValues>}
                  errors={(formState.errors.next ?? {}) as ScheduleErrors}
                  purpose={watch('next.purpose')}
                  minDate={addDays(hearing.date, 1)}
                />
                <p className="text-[0.8125rem] text-muted-foreground">
                  {correcting && hearing.nextHearing
                    ? 'The next hearing moves to this date.'
                    : 'The next hearing is added to the case, and everyone assigned is reminded the day before.'}
                </p>
                {!correcting ? (
                  <TellClientTick status={clientUpdate.data} checked={tell} onChange={setTell} />
                ) : null}
                {weekend.prompt(
                  () => formRef.current?.requestSubmit(),
                  () => setFocus('next.date'),
                )}
              </div>
            ) : correcting && hearing.nextHearing ? (
              <p className="text-[0.8125rem] text-muted-foreground">
                Saving without an adjournment removes the next hearing on{' '}
                {formatDateKey(hearing.nextHearing.date)}.
              </p>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Close
            </Button>
            <Button type="submit" disabled={formState.isSubmitting}>
              {formState.isSubmitting ? 'Saving…' : correcting ? 'Save correction' : 'Save outcome'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
