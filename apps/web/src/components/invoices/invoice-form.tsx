'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  addDays,
  type ClientDetail,
  formatAmount,
  InvoiceBody,
  type InvoiceDetail,
  invoiceTotals,
  koboToNaira,
  lagosDateKey,
  MAX_INVOICE_ITEMS,
  NairaAmount,
  nairaToKobo,
  Quantity,
  VAT_LABEL,
} from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';
import { ClientPicker, type PickedClient } from '@/components/clients/client-picker';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

export type InvoiceValues = z.input<typeof InvoiceBody>;

const emptyItem = { description: '', quantity: '1', unitPrice: '' };

/** A draft's fields, for the edit form. */
export function valuesFrom(inv: InvoiceDetail): InvoiceValues {
  return {
    clientId: inv.client.id,
    caseId: inv.case?.id ?? '',
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
    vat: inv.vatRateBp > 0,
    note: inv.note ?? '',
    items: inv.items.map((i) => ({
      description: i.description,
      quantity: String(i.quantity),
      unitPrice: koboToNaira(i.unitPriceKobo),
    })),
  };
}

export function newValues(opts: {
  clientId?: string;
  caseId?: string;
  dueDays: number;
  vat: boolean;
}): InvoiceValues {
  const today = lagosDateKey();
  return {
    clientId: opts.clientId ?? '',
    caseId: opts.caseId ?? '',
    issueDate: today,
    dueDate: addDays(today, opts.dueDays),
    vat: opts.vat,
    note: '',
    items: [{ ...emptyItem }],
  };
}

/**
 * New invoice and Edit draft. Totals update as you type, with the same rules the API uses
 * (kobo, half up, VAT on the subtotal). "Save and send" saves the draft and opens Send.
 */
export function InvoiceForm({
  initial,
  initialClient,
  dueDays,
  submitLabel,
  onSaved,
  onCancel,
  save,
}: {
  initial: InvoiceValues;
  initialClient: PickedClient | null;
  dueDays: number;
  submitLabel: string;
  onSaved: (inv: InvoiceDetail, then: 'view' | 'send') => void;
  onCancel: () => void;
  save: (body: unknown) => Promise<InvoiceDetail>;
}) {
  const [client, setClient] = useState<PickedClient | null>(initialClient);
  const [formError, setFormError] = useState('');
  const then = useRef<'view' | 'send'>('view');
  const dueTouched = useRef(initial.dueDate !== addDays(initial.issueDate, dueDays));
  const { register, control, handleSubmit, setValue, setError, getValues, formState } =
    useForm<InvoiceValues>({
      resolver: zodResolver(InvoiceBody),
      defaultValues: initial,
    });
  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  const { errors, isSubmitting } = formState;
  const items = useWatch({ control, name: 'items' });
  const vat = useWatch({ control, name: 'vat' });
  const clientId = useWatch({ control, name: 'clientId' });

  const cases = useQuery({
    queryKey: ['client', clientId],
    queryFn: () => api<ClientDetail>(`/clients/${clientId}`),
    enabled: !!clientId,
  });

  // Live totals: lines that aren't valid yet count as 0.
  const parsed = (items ?? []).map((i) => {
    const q = Quantity.safeParse(i?.quantity);
    const p = NairaAmount.safeParse(i?.unitPrice);
    return { quantity: q.success ? q.data : 0, unitPriceKobo: p.success ? nairaToKobo(p.data) : 0 };
  });
  const totals = invoiceTotals(parsed, !!vat);

  const onSubmit = handleSubmit(async () => {
    setFormError('');
    try {
      // The typed values: the API cleans amounts the same way the form checks them.
      const saved = await save(getValues());
      onSaved(saved, then.current);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      {formError ? <Alert>{formError}</Alert> : null}
      <Card>
        <CardHeader title="Who it’s for" />
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <Field id="inv-client" label="Client" error={errors.clientId?.message}>
            <ClientPicker
              id="inv-client"
              value={client}
              invalid={!!errors.clientId}
              onChange={(c) => {
                setClient(c);
                setValue('clientId', c?.id ?? '', { shouldValidate: !!c });
                setValue('caseId', '');
              }}
            />
          </Field>
          <Field
            id="inv-case"
            label="Case"
            optional
            hint={clientId ? undefined : 'Pick the client first.'}
            error={errors.caseId?.message}
          >
            <Select id="inv-case" disabled={!clientId} {...register('caseId')}>
              <option value="">No case</option>
              {cases.data?.cases.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.title}
                  {k.suitNumber ? ` (${k.suitNumber})` : ''}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="inv-issue" label="Issue date" error={errors.issueDate?.message}>
            <Input
              id="inv-issue"
              type="date"
              aria-invalid={!!errors.issueDate}
              {...register('issueDate', {
                onChange: (e) => {
                  const v = e.target.value as string;
                  if (!dueTouched.current && /^\d{4}-\d{2}-\d{2}$/.test(v))
                    setValue('dueDate', addDays(v, dueDays));
                },
              })}
            />
          </Field>
          <Field
            id="inv-due"
            label="Due date"
            hint={`${dueDays} days after the issue date unless you change it.`}
            error={errors.dueDate?.message}
          >
            <Input
              id="inv-due"
              type="date"
              aria-invalid={!!errors.dueDate}
              {...register('dueDate', { onChange: () => (dueTouched.current = true) })}
            />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Items" description="Fees and costs, one per line. Amounts in naira." />
        <CardContent className="space-y-4">
          {errors.items?.message || errors.items?.root?.message ? (
            <p className="text-sm text-destructive">
              {errors.items.message ?? errors.items.root?.message}
            </p>
          ) : null}
          <ol className="space-y-4">
            {fields.map((f, i) => {
              const e = errors.items?.[i];
              return (
                <li
                  key={f.id}
                  className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[1fr_6rem_9rem_8rem_auto] sm:items-start sm:border-0 sm:p-0"
                >
                  <Field
                    id={`item-${i}-desc`}
                    label={`Item ${i + 1}`}
                    error={e?.description?.message}
                  >
                    <Input
                      id={`item-${i}-desc`}
                      placeholder="For example: professional fees, filing of claim"
                      aria-invalid={!!e?.description}
                      {...register(`items.${i}.description`)}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-3 sm:contents">
                    <Field id={`item-${i}-qty`} label="Quantity" error={e?.quantity?.message}>
                      <Input
                        id={`item-${i}-qty`}
                        inputMode="decimal"
                        aria-invalid={!!e?.quantity}
                        {...register(`items.${i}.quantity`)}
                      />
                    </Field>
                    <Field
                      id={`item-${i}-price`}
                      label="Unit price (₦)"
                      error={e?.unitPrice?.message}
                    >
                      <Input
                        id={`item-${i}-price`}
                        inputMode="decimal"
                        placeholder="250,000"
                        aria-invalid={!!e?.unitPrice}
                        {...register(`items.${i}.unitPrice`)}
                      />
                    </Field>
                  </div>
                  <div className="flex items-end justify-between gap-2 sm:contents">
                    <div className="sm:pt-7 sm:text-right">
                      <p className="text-xs text-muted-foreground sm:sr-only">Amount</p>
                      <p className="text-sm font-semibold tabular-nums sm:leading-11">
                        {formatAmount(totals.lines[i] ?? 0)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="sm:mt-6"
                      disabled={fields.length === 1}
                      onClick={() => remove(i)}
                      aria-label={`Remove item ${i + 1}`}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ol>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={fields.length >= MAX_INVOICE_ITEMS}
            onClick={() => append({ ...emptyItem })}
          >
            <Plus aria-hidden /> Add item
          </Button>

          <div className="border-t border-border pt-4">
            <label className="flex items-center gap-3 text-sm font-medium">
              <input
                type="checkbox"
                className="size-4 accent-emerald-strong"
                {...register('vat')}
              />
              Add VAT (7.5%)
            </label>
            <dl className="mt-4 ml-auto max-w-xs space-y-1.5 text-sm">
              <Row label="Subtotal" value={formatAmount(totals.subtotalKobo)} />
              {vat ? <Row label={VAT_LABEL} value={formatAmount(totals.vatKobo)} /> : null}
              <Row label="Total" value={formatAmount(totals.totalKobo)} strong />
            </dl>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Note to the client" description="Printed on the invoice." />
        <CardContent>
          <Field id="inv-note" label="Note" optional error={errors.note?.message}>
            <Textarea
              id="inv-note"
              rows={3}
              placeholder="For example: thank you for your instructions."
              {...register('note')}
            />
          </Field>
        </CardContent>
      </Card>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="outline"
          disabled={isSubmitting}
          onClick={() => (then.current = 'view')}
        >
          {isSubmitting && then.current === 'view' ? 'Saving…' : submitLabel}
        </Button>
        <Button type="submit" disabled={isSubmitting} onClick={() => (then.current = 'send')}>
          {isSubmitting && then.current === 'send' ? 'Saving…' : 'Save and send…'}
        </Button>
      </div>
      <input type="hidden" {...register('clientId')} />
    </form>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={`flex justify-between gap-4 ${strong ? 'border-t border-border pt-1.5 text-base font-semibold' : ''}`}
    >
      <dt className={strong ? '' : 'text-muted-foreground'}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
