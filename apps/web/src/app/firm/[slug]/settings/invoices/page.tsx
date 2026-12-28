'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { type InvoiceSettings, InvoiceSettingsBody } from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';
import { errorText } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { WriteArea } from '@/components/firm/write-area';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ListSkeleton } from '@/components/ui/skeleton';
import { SwitchRow } from '@/components/ui/switch-row';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

const KEY = ['invoice-settings'];
type Values = z.input<typeof InvoiceSettingsBody>;

/** Settings → Invoices (Admins): what's printed on every invoice, and the two switches. */
export default function InvoiceSettingsPage() {
  const { firm } = useFirm();
  const settings = useQuery({
    queryKey: KEY,
    queryFn: () => api<InvoiceSettings>('/invoices/settings'),
    enabled: firm.membership.role === 'ADMIN',
  });
  if (firm.membership.role !== 'ADMIN')
    return <Alert>Only Admins can change invoice settings.</Alert>;
  if (settings.error)
    return <Alert>{errorText(settings.error, 'Could not load the invoice settings.')}</Alert>;
  if (!settings.data) return <ListSkeleton rows={4} />;
  return (
    <WriteArea>
      <div className="space-y-6">
        <Details s={settings.data} />
        <Switches s={settings.data} />
      </div>
    </WriteArea>
  );
}

const toValues = (s: InvoiceSettings): Values => ({
  prefix: s.prefix,
  bankName: s.bankName ?? '',
  bankAccountName: s.bankAccountName ?? '',
  bankAccountNumber: s.bankAccountNumber ?? '',
  taxId: s.taxId ?? '',
  dueDays: s.dueDays,
  vatDefault: s.vatDefault,
  footer: s.footer ?? '',
  reminders: s.reminders,
  staffInvoices: s.staffInvoices,
});

function Details({ s }: { s: InvoiceSettings }) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState('');
  const { register, control, handleSubmit, setError, reset, formState } = useForm<Values>({
    resolver: zodResolver(InvoiceSettingsBody),
    defaultValues: toValues(s),
  });
  const { errors, isSubmitting, isDirty } = formState;
  const prefix = (useWatch({ control, name: 'prefix' }) ?? '').toUpperCase();
  const example = s.nextNumber.replace(
    /^[A-Z0-9]+-/,
    `${/^[A-Z0-9]{2,6}$/.test(prefix) ? prefix : s.prefix}-`,
  );
  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      // The switches save on their own: keep what's stored.
      const saved = await api<InvoiceSettings>('/invoices/settings', {
        method: 'PUT',
        body: { ...values, reminders: s.reminders, staffInvoices: s.staffInvoices },
      });
      qc.setQueryData(KEY, saved);
      reset(toValues(saved));
      toast.success('Invoice settings saved');
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      {formError ? <Alert>{formError}</Alert> : null}
      <Card>
        <CardHeader
          title="Bank details"
          description="Printed on every invoice and in the email, so clients know where to pay. Online payment comes later."
        />
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <Field id="set-bank" label="Bank" optional error={errors.bankName?.message}>
            <Input id="set-bank" placeholder="Guaranty Trust Bank" {...register('bankName')} />
          </Field>
          <Field
            id="set-acct-name"
            label="Account name"
            optional
            error={errors.bankAccountName?.message}
          >
            <Input id="set-acct-name" {...register('bankAccountName')} />
          </Field>
          <Field
            id="set-acct-no"
            label="Account number"
            optional
            error={errors.bankAccountNumber?.message}
          >
            <Input
              id="set-acct-no"
              inputMode="numeric"
              autoComplete="off"
              placeholder="0123456789"
              aria-invalid={!!errors.bankAccountNumber}
              {...register('bankAccountNumber')}
            />
          </Field>
          <Field id="set-tin" label="TIN / VAT number" optional error={errors.taxId?.message}>
            <Input id="set-tin" {...register('taxId')} />
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardHeader title="Numbers and defaults" />
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <Field
            id="set-prefix"
            label="Invoice number prefix"
            hint={`2 to 6 letters or digits. The next sent invoice will be ${example}. Numbers restart at 0001 each year.`}
            error={errors.prefix?.message}
          >
            <Input
              id="set-prefix"
              className="uppercase"
              maxLength={6}
              autoComplete="off"
              aria-invalid={!!errors.prefix}
              {...register('prefix')}
            />
          </Field>
          <Field
            id="set-due"
            label="Days to pay"
            hint="New invoices are due this many days after the issue date."
            error={errors.dueDays?.message}
          >
            <Input
              id="set-due"
              inputMode="numeric"
              aria-invalid={!!errors.dueDays}
              {...register('dueDays')}
            />
          </Field>
          <div className="sm:col-span-2">
            <label className="flex items-center gap-3 text-sm font-medium">
              <input
                type="checkbox"
                className="size-4 accent-emerald-strong"
                {...register('vatDefault')}
              />
              Tick “Add VAT (7.5%)” on new invoices
            </label>
          </div>
          <div className="sm:col-span-2">
            <Field
              id="set-footer"
              label="Footer"
              optional
              hint="A line at the bottom of every invoice, like your NBA or registration details."
              error={errors.footer?.message}
            >
              <Textarea id="set-footer" rows={2} {...register('footer')} />
            </Field>
          </div>
        </CardContent>
      </Card>
      <div className="flex justify-end">
        <Button type="submit" disabled={isSubmitting || !isDirty}>
          {isSubmitting ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  );
}

function Switches({ s }: { s: InvoiceSettings }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (change: Partial<Pick<InvoiceSettings, 'reminders' | 'staffInvoices'>>) =>
      api<InvoiceSettings>('/invoices/settings', {
        method: 'PUT',
        body: { ...toValues(s), ...change },
      }),
    onSuccess: (saved, change) => {
      qc.setQueryData(KEY, saved);
      toast.success(
        'reminders' in change
          ? change.reminders
            ? 'Overdue reminders switched on'
            : 'Overdue reminders switched off'
          : change.staffInvoices
            ? 'Staff can now view invoices on their cases and record payments'
            : 'Staff can no longer see invoices',
      );
    },
    onError: (err) => toast.error(errorText(err, 'Could not save. Try again.')),
  });
  return (
    <Card>
      <CardHeader title="Reminders and access" />
      <ul className="divide-y divide-border border-t border-border">
        <SwitchRow
          id="inv-reminders"
          label="Email overdue reminders to clients"
          hint="The day after the due date, then 7 and 14 days later, with the invoice attached. Each invoice can stop its own."
          checked={s.reminders}
          disabled={save.isPending}
          onChange={(v) => save.mutate({ reminders: v })}
        />
        <SwitchRow
          id="inv-staff"
          label="Staff can view invoices and record payments"
          hint="Sent invoices on cases they’re assigned to. Staff never create, send or cancel invoices."
          checked={s.staffInvoices}
          disabled={save.isPending}
          onChange={(v) => save.mutate({ staffInvoices: v })}
        />
      </ul>
    </Card>
  );
}
