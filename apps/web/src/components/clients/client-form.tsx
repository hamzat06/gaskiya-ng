'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { ClientBody, CLIENT_TYPE_LABEL, type ClientDetail, ClientType } from '@gaskiya/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConflictCheckButton } from '@/components/conflicts/conflict-check-button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

type Values = z.input<typeof ClientBody>;

/** Add or edit a client. `existing` switches it to edit mode. */
export function ClientForm({
  existing,
  onSaved,
  onCancel,
}: {
  existing?: ClientDetail;
  onSaved: (c: ClientDetail) => void;
  onCancel: () => void;
}) {
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState, watch } = useForm<Values>({
    resolver: zodResolver(ClientBody),
    defaultValues: {
      type: existing?.type ?? 'INDIVIDUAL',
      name: existing?.name ?? '',
      phone: existing?.phone ?? '',
      email: existing?.email ?? '',
      address: existing?.address ?? '',
      notes: existing?.notes ?? '',
      agreedToUpdates: existing?.updates.agreed ?? false,
    },
  });
  const { errors, isSubmitting } = formState;
  const corporate = watch('type') === 'CORPORATE';

  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      const saved = await api<ClientDetail>(existing ? `/clients/${existing.id}` : '/clients', {
        method: existing ? 'PUT' : 'POST',
        body: values,
      });
      onSaved(saved);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-card sm:p-6"
    >
      {formError ? <Alert>{formError}</Alert> : null}
      <Field id="type" label="Client type" error={errors.type?.message}>
        <Select id="type" {...register('type')}>
          {ClientType.options.map((t) => (
            <option key={t} value={t}>
              {CLIENT_TYPE_LABEL[t]}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        id="name"
        label={corporate ? 'Company or organisation name' : 'Full name'}
        error={errors.name?.message}
      >
        <Input
          placeholder={
            corporate ? 'Enter company or organisation name' : "Enter client's full name"
          }
          id="name"
          autoComplete="off"
          aria-invalid={!!errors.name}
          {...register('name')}
        />
      </Field>
      {existing ? null : (
        <div className="-mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <ConflictCheckButton name={watch('name') ?? ''} />
          <span className="text-[0.8125rem] text-muted-foreground">
            Is this person or company already in a case?
          </span>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="phone" label="Phone" optional error={errors.phone?.message}>
          <Input
            placeholder="Enter client's phone number"
            id="phone"
            type="tel"
            inputMode="tel"
            aria-invalid={!!errors.phone}
            {...register('phone')}
          />
        </Field>
        <Field id="email" label="Email" optional error={errors.email?.message}>
          <Input
            placeholder="Enter client's email"
            id="email"
            type="email"
            inputMode="email"
            aria-invalid={!!errors.email}
            {...register('email')}
          />
        </Field>
      </div>
      <Field id="address" label="Address" optional error={errors.address?.message}>
        <Input placeholder="Enter client's address" id="address" {...register('address')} />
      </Field>
      <Field id="notes" label="Notes" optional error={errors.notes?.message}>
        <Textarea placeholder="Enter notes" id="notes" {...register('notes')} />
      </Field>
      <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5">
        <label className="flex min-h-9 cursor-pointer items-center gap-3 text-sm font-medium">
          <input
            type="checkbox"
            className="size-4 accent-emerald-strong"
            aria-describedby="agreed-hint"
            {...register('agreedToUpdates')}
          />
          Agreed to receive updates
        </label>
        <p id="agreed-hint" className="mt-0.5 pl-7 text-[0.8125rem] text-muted-foreground">
          Tick only if the client said yes to hearing dates by email or text. Your name and the date
          are recorded.
        </p>
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Saving…' : existing ? 'Save changes' : 'Add client'}
        </Button>
      </div>
    </form>
  );
}
