'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CASE_STATUS_LABEL,
  CASE_TYPE_LABEL,
  type CaseDetail,
  CaseStatus,
  CaseType,
  type ClientDetail,
  COURT_TYPE_LABEL,
  type CourtInfo,
  CreateCaseBody,
  type JudgeInfo,
  type JudgesResponse,
  PARTY_ROLE_LABEL,
  PartyRole,
  ROLE_LABEL,
} from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { ClientPicker, type PickedClient } from '@/components/clients/client-picker';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { errorText, useCourts, useDirectory } from './data';

type Values = z.input<typeof CreateCaseBody>;

/** True when the firm may assign colleagues (Firm plan and up, or the trial). */
export function canAssignOthers(firm: { plan: string | null; subscriptionStatus: string }) {
  return firm.subscriptionStatus === 'TRIAL' || firm.plan !== 'SOLO';
}

/**
 * Add or edit a case. On add it also picks who is assigned; on edit, assignees are changed on the
 * case page (they have their own permission: Admins and Lawyers only).
 */
export function CaseForm({
  existing,
  initialClient,
  onSaved,
  onCancel,
}: {
  existing?: CaseDetail;
  initialClient?: ClientDetail | null;
  onSaved: (c: CaseDetail) => void;
  onCancel: () => void;
}) {
  const { firm } = useFirm();
  const me = firm.membership;
  const [formError, setFormError] = useState('');
  const [client, setClient] = useState<PickedClient | null>(
    existing
      ? existing.client
      : initialClient
        ? { id: initialClient.id, name: initialClient.name }
        : null,
  );
  const { register, handleSubmit, setError, formState, watch, setValue, control, clearErrors } =
    useForm<Values>({
      resolver: zodResolver(CreateCaseBody),
      defaultValues: {
        title: existing?.title ?? '',
        suitNumber: existing?.suitNumber ?? '',
        caseType: existing?.caseType ?? 'CIVIL',
        caseTypeDetail: existing?.caseTypeDetail ?? '',
        status: existing?.status ?? 'ACTIVE',
        clientId: client?.id ?? '',
        courtId: existing?.court?.id ?? null,
        judgeId: existing?.judge?.id ?? null,
        parties: existing?.parties.map((p) => ({ name: p.name, role: p.role })) ?? [],
        // Decision 2: the creator starts ticked (and Lawyers/Staff stay on it).
        assigneeIds: existing ? [] : [me.id],
      },
    });
  const { errors, isSubmitting } = formState;
  const parties = useFieldArray({ control, name: 'parties' });
  const caseType = watch('caseType');
  const courtId = watch('courtId') ?? null;

  const pickClient = (c: PickedClient | null) => {
    setClient(c);
    setValue('clientId', c?.id ?? '');
    if (c) clearErrors('clientId');
  };

  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      const body = existing ? { ...values, assigneeIds: undefined } : values;
      const saved = await api<CaseDetail>(existing ? `/cases/${existing.id}` : '/cases', {
        method: existing ? 'PUT' : 'POST',
        body,
      });
      onSaved(saved);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      {formError ? <Alert>{formError}</Alert> : null}

      <section className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-card sm:p-6">
        <h2 className="text-[0.9375rem] font-semibold">The case</h2>
        <Field
          id="title"
          label="Title"
          hint="For example: Adeyemi v. Okafor"
          error={errors.title?.message}
        >
          <Input id="title" aria-invalid={!!errors.title} {...register('title')} />
        </Field>
        <Field
          id="suitNumber"
          label="Suit number"
          optional
          hint="Leave blank if it hasn't been filed yet."
          error={errors.suitNumber?.message}
        >
          <Input
            id="suitNumber"
            autoCapitalize="characters"
            aria-invalid={!!errors.suitNumber}
            {...register('suitNumber')}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="caseType" label="Case type" error={errors.caseType?.message}>
            <Select id="caseType" {...register('caseType')}>
              {CaseType.options.map((t) => (
                <option key={t} value={t}>
                  {CASE_TYPE_LABEL[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="status" label="Status" error={errors.status?.message}>
            <Select id="status" {...register('status')}>
              {CaseStatus.options.map((s) => (
                <option key={s} value={s}>
                  {CASE_STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {caseType === 'OTHER' ? (
          <Field
            id="caseTypeDetail"
            label="What kind of case?"
            error={errors.caseTypeDetail?.message}
          >
            <Input
              id="caseTypeDetail"
              aria-invalid={!!errors.caseTypeDetail}
              {...register('caseTypeDetail')}
            />
          </Field>
        ) : null}
        <Field
          id="client-search"
          label="Client"
          error={errors.clientId?.message ? 'Pick a client from the list' : undefined}
          hint={
            client ? undefined : (
              <a href="/clients/new?then=case" className="text-emerald-strong hover:underline">
                New client? Add them first
              </a>
            )
          }
        >
          <ClientPicker
            id="client-search"
            value={client}
            onChange={pickClient}
            invalid={!!errors.clientId}
          />
        </Field>
      </section>

      <section className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-card sm:p-6">
        <h2 className="text-[0.9375rem] font-semibold">Court and judge</h2>
        <Controller
          control={control}
          name="courtId"
          render={({ field }) => (
            <CourtPicker
              value={field.value ?? null}
              onChange={(id) => {
                field.onChange(id);
                setValue('judgeId', null);
              }}
              error={errors.courtId?.message}
            />
          )}
        />
        {courtId ? (
          <Controller
            control={control}
            name="judgeId"
            render={({ field }) => (
              <JudgePicker
                courtId={courtId}
                value={field.value ?? null}
                onChange={field.onChange}
                error={errors.judgeId?.message}
              />
            )}
          />
        ) : null}
      </section>

      <section
        className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-card sm:p-6"
        aria-labelledby="parties-heading"
      >
        <div>
          <h2 id="parties-heading" className="text-[0.9375rem] font-semibold">
            Parties
          </h2>
          <p className="text-sm text-muted-foreground">
            Everyone in the suit. The conflict check searches these names.
          </p>
        </div>
        {parties.fields.map((f, i) => (
          <fieldset
            key={f.id}
            className="grid gap-3 rounded-md border p-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end"
          >
            <legend className="sr-only">Party {i + 1}</legend>
            <Field id={`party-${i}-name`} label="Name" error={errors.parties?.[i]?.name?.message}>
              <Input
                id={`party-${i}-name`}
                aria-invalid={!!errors.parties?.[i]?.name}
                {...register(`parties.${i}.name`)}
              />
            </Field>
            <Field id={`party-${i}-role`} label="Role">
              <Select id={`party-${i}-role`} {...register(`parties.${i}.role`)}>
                {PartyRole.options.map((r) => (
                  <option key={r} value={r}>
                    {PARTY_ROLE_LABEL[r]}
                  </option>
                ))}
              </Select>
            </Field>
            <Button type="button" variant="ghost" onClick={() => parties.remove(i)}>
              Remove
            </Button>
          </fieldset>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => parties.append({ name: '', role: 'CLAIMANT' })}
          >
            Add party
          </Button>
          {client && !watch('parties')?.some((p) => p.name.trim() === client.name) ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => parties.append({ name: client.name, role: 'CLAIMANT' })}
            >
              Add {client.name} as a party
            </Button>
          ) : null}
        </div>
      </section>

      {existing ? null : (
        <Controller
          control={control}
          name="assigneeIds"
          render={({ field }) => (
            <AssigneePicker
              value={field.value ?? []}
              onChange={field.onChange}
              error={errors.assigneeIds?.message}
            />
          )}
        />
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Saving…' : existing ? 'Save changes' : 'Add case'}
        </Button>
      </div>
    </form>
  );
}

// ───────────── Court: state → court → division ─────────────

function CourtPicker({
  value,
  onChange,
  error,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  error?: string;
}) {
  const courts = useCourts();
  const all = courts.data?.courts ?? [];
  const current = all.find((c) => c.id === value);
  const [state, setState] = useState(current?.state ?? '');
  const [type, setType] = useState(current?.courtType ?? '');
  useEffect(() => {
    if (current) {
      setState(current.state);
      setType(current.courtType);
    }
  }, [current]);

  const states = useMemo(() => [...new Set(all.map((c) => c.state))], [all]);
  const types = useMemo(
    () => [...new Set(all.filter((c) => c.state === state).map((c) => c.courtType))],
    [all, state],
  );
  const divisions: CourtInfo[] = all.filter((c) => c.state === state && c.courtType === type);

  if (courts.error)
    return <Alert>{errorText(courts.error, 'Could not load the court list.')}</Alert>;
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field
        id="court-state"
        label="State"
        hint={state ? undefined : 'Leave blank if not yet known.'}
      >
        <Select
          id="court-state"
          value={state}
          onChange={(e) => {
            setState(e.target.value);
            setType('');
            onChange(null);
          }}
        >
          <option value="">No court yet</option>
          {states.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
      </Field>
      {state ? (
        <Field id="court-type" label="Court">
          <Select
            id="court-type"
            value={type}
            onChange={(e) => {
              setType(e.target.value as typeof type);
              const only = all.filter((c) => c.state === state && c.courtType === e.target.value);
              onChange(only.length === 1 ? only[0]!.id : null);
            }}
          >
            <option value="">Choose…</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {COURT_TYPE_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {state && type ? (
        <Field id="courtId" label="Division" error={error}>
          <Select
            id="courtId"
            value={value ?? ''}
            onChange={(e) => onChange(e.target.value || null)}
            aria-invalid={!!error}
          >
            <option value="">Choose…</option>
            {divisions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.division}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
    </div>
  );
}

// ───────────── Judge: pick, or add one to this firm's list ─────────────

function JudgePicker({
  courtId,
  value,
  onChange,
  error,
}: {
  courtId: string;
  value: string | null;
  onChange: (id: string | null) => void;
  error?: string;
}) {
  const qc = useQueryClient();
  const judges = useQuery({
    queryKey: ['judges', courtId],
    queryFn: () => api<JudgesResponse>(`/courts/${courtId}/judges`),
  });
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [addError, setAddError] = useState('');

  const add = async () => {
    setAddError('');
    try {
      const judge = await api<JudgeInfo>(`/courts/${courtId}/judges`, { body: { name } });
      await qc.invalidateQueries({ queryKey: ['judges', courtId] });
      onChange(judge.id);
      setAdding(false);
      setName('');
    } catch (err) {
      setAddError(errorText(err, 'Could not add the judge.'));
    }
  };

  return (
    <div className="space-y-3">
      <Field id="judgeId" label="Judge" optional error={error}>
        <Select
          id="judgeId"
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value || null)}
          aria-invalid={!!error}
        >
          <option value="">Not chosen</option>
          {judges.data?.judges.map((j) => (
            <option key={j.id} value={j.id}>
              {j.name}
              {j.addedByYourFirm ? ' (added by your firm)' : ''}
            </option>
          ))}
        </Select>
      </Field>
      {adding ? (
        <div className="space-y-2 rounded-md border p-3">
          <Label htmlFor="new-judge">Judge’s name</Label>
          <Input
            id="new-judge"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Hon. Justice …"
          />
          {addError ? <p className="text-sm text-destructive">{addError}</p> : null}
          <p className="text-sm text-muted-foreground">Only your firm sees judges you add.</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={name.trim().length < 3} onClick={add}>
              Add judge
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="link" onClick={() => setAdding(true)}>
          Judge not on the list? Add them
        </Button>
      )}
    </div>
  );
}

// ───────────── Assignees ─────────────

/** Checkbox list of active colleagues. Shared by the case form and the case page. */
export function AssigneePicker({
  value,
  onChange,
  error,
  legend = 'Assigned to',
  framed = true,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  error?: string;
  legend?: string;
  /** False when it already sits inside a card (the case page). */
  framed?: boolean;
}) {
  const box = framed ? 'rounded-xl border border-border bg-card p-5 shadow-card sm:p-6' : '';
  const { firm } = useFirm();
  const me = firm.membership;
  const directory = useDirectory();

  if (me.role === 'STAFF') {
    return (
      <section className={`${box} text-sm`}>
        {framed ? <h2 className="text-[0.9375rem] font-semibold">{legend}</h2> : null}
        <p className="text-muted-foreground">
          You’ll be assigned to this case. An Admin or Lawyer can add others.
        </p>
      </section>
    );
  }
  const others = canAssignOthers(firm);
  const people = (directory.data?.members ?? []).filter((m) => others || m.isYou);
  return (
    <fieldset className={`space-y-2 ${box}`}>
      <legend className="sr-only">{legend}</legend>
      {framed ? (
        <h2 className="text-[0.9375rem] font-semibold" aria-hidden>
          {legend}
        </h2>
      ) : null}
      <p className="text-sm text-muted-foreground">
        {me.role === 'ADMIN'
          ? 'Admins see every case. Lawyers and Staff only see cases they are assigned to.'
          : 'You stay on cases you create. Lawyers and Staff only see cases they are assigned to.'}
      </p>
      {directory.error ? (
        <Alert>{errorText(directory.error, 'Could not load your colleagues.')}</Alert>
      ) : null}
      {people.map((m) => {
        const checked = value.includes(m.membershipId);
        const locked = m.isYou && me.role !== 'ADMIN' && checked;
        return (
          <label key={m.membershipId} className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              className="size-5 accent-[#047857]"
              checked={checked}
              disabled={locked}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...value, m.membershipId]
                    : value.filter((id) => id !== m.membershipId),
                )
              }
            />
            <span>
              {m.fullName}
              {m.isYou ? ' (you)' : ''}{' '}
              <span className="text-muted-foreground">· {ROLE_LABEL[m.role]}</span>
            </span>
          </label>
        );
      })}
      {!others ? (
        <p className="text-sm text-muted-foreground">
          Assigning colleagues comes with the Firm plan.
        </p>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </fieldset>
  );
}
