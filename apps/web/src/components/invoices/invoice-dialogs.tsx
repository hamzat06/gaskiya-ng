'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CancelInvoiceBody,
  formatAmount,
  type InvoiceDetail,
  type InvoicePayment,
  koboToNaira,
  lagosDateKey,
  ManualPaymentMethod,
  PAYMENT_METHOD_LABEL,
  RecordPaymentBody,
  ReversePaymentBody,
} from '@gaskiya/shared';
import Link from 'next/link';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

interface DialogProps {
  inv: InvoiceDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (inv: InvoiceDetail) => void;
}

/** Send: number it and lock it, then email it with the PDF, or mark it as handed over. */
export function SendDialog({ inv, open, onOpenChange, onDone }: DialogProps) {
  const { firm } = useFirm();
  const email = inv.billTo.email;
  const [how, setHow] = useState<'email' | 'mark'>(email ? 'email' : 'mark');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const noBank = !inv.issuer.bankAccountNumber;
  const send = async () => {
    setBusy(true);
    setError('');
    try {
      const sent = await api<InvoiceDetail>(`/invoices/${inv.id}/send`, {
        method: 'POST',
        body: { email: how === 'email' },
      });
      onDone(sent);
      onOpenChange(false);
    } catch (e) {
      setError(applyApiError(e, () => undefined));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader
          title="Send this invoice?"
          description="It gets the next invoice number and can’t be changed afterwards. To change it later, cancel it and make a copy."
        />
        <DialogBody className="space-y-4">
          {error ? <Alert>{error}</Alert> : null}
          <fieldset className="min-w-0 space-y-2">
            <legend className="mb-2 text-sm font-semibold">How will the client get it?</legend>
            <label className="flex items-start gap-3 rounded-lg border border-border p-3 has-[:checked]:border-emerald-strong has-[:disabled]:opacity-60">
              <input
                type="radio"
                name="send-how"
                className="mt-1 size-4 accent-emerald-strong"
                checked={how === 'email'}
                disabled={!email}
                onChange={() => setHow('email')}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">Email it with the PDF</span>
                <span className="block text-[0.8125rem] wrap-break-word text-muted-foreground">
                  {email
                    ? `To ${email}. Replies come to ${inv.issuer.email}.`
                    : 'This client has no email address.'}
                </span>
              </span>
            </label>
            <label className="flex items-start gap-3 rounded-lg border border-border p-3 has-[:checked]:border-emerald-strong">
              <input
                type="radio"
                name="send-how"
                className="mt-1 size-4 accent-emerald-strong"
                checked={how === 'mark'}
                onChange={() => setHow('mark')}
              />
              <span>
                <span className="block text-sm font-medium">Mark as sent</span>
                <span className="block text-[0.8125rem] text-muted-foreground">
                  You’ll hand over or send the PDF yourself.
                </span>
              </span>
            </label>
          </fieldset>
          {noBank ? (
            <p className="rounded-lg bg-warning-bg px-3 py-2 text-[0.8125rem] text-warning-fg">
              There are no bank details on this invoice, so the client won’t see where to pay.{' '}
              {firm.membership.role === 'ADMIN' ? (
                <Link href="/settings/invoices" className="font-medium underline">
                  Add them in Settings → Invoices
                </Link>
              ) : (
                'Ask an Admin to add them in Settings → Invoices.'
              )}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Not yet
          </Button>
          <Button onClick={send} disabled={busy}>
            {busy ? 'Sending…' : how === 'email' ? 'Send by email' : 'Mark as sent'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type PaymentValues = z.input<typeof RecordPaymentBody>;

/** A payment recorded by hand. Withholding tax needs its receipt number. */
export function PaymentDialog({ inv, open, onOpenChange, onDone }: DialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? <PaymentForm inv={inv} onClose={() => onOpenChange(false)} onDone={onDone} /> : null}
    </Dialog>
  );
}

function PaymentForm({
  inv,
  onClose,
  onDone,
}: {
  inv: InvoiceDetail;
  onClose: () => void;
  onDone: (inv: InvoiceDetail) => void;
}) {
  const [formError, setFormError] = useState('');
  const { register, control, handleSubmit, setError, getValues, formState } =
    useForm<PaymentValues>({
      resolver: zodResolver(RecordPaymentBody),
      defaultValues: {
        method: 'BANK_TRANSFER',
        amount: koboToNaira(inv.balanceKobo),
        paidOn: lagosDateKey(),
        reference: '',
        note: '',
      },
    });
  const method = useWatch({ control, name: 'method' });
  const { errors, isSubmitting } = formState;
  const wht = method === 'WITHHOLDING_TAX';
  const onSubmit = handleSubmit(async () => {
    setFormError('');
    try {
      const saved = await api<InvoiceDetail>(`/invoices/${inv.id}/payments`, {
        method: 'POST',
        body: getValues(),
      });
      onDone(saved);
      onClose();
    } catch (e) {
      setFormError(applyApiError(e, setError));
    }
  });
  return (
    <DialogContent>
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogHeader
          title="Record a payment"
          description={`Balance ${formatAmount(inv.balanceKobo)}. A payment can’t be more than that.`}
        />
        <DialogBody className="space-y-4">
          {formError ? <Alert>{formError}</Alert> : null}
          <Field id="pay-method" label="How was it paid?" error={errors.method?.message}>
            <Select id="pay-method" {...register('method')}>
              {ManualPaymentMethod.options.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABEL[m]}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="pay-amount"
              label="Amount (₦)"
              hint={wht ? 'The tax the client deducted.' : undefined}
              error={errors.amount?.message}
            >
              <Input
                id="pay-amount"
                inputMode="decimal"
                aria-invalid={!!errors.amount}
                {...register('amount')}
              />
            </Field>
            <Field
              id="pay-date"
              label={wht ? 'Date on the receipt' : 'Date paid'}
              error={errors.paidOn?.message}
            >
              <Input
                id="pay-date"
                type="date"
                max={lagosDateKey()}
                aria-invalid={!!errors.paidOn}
                {...register('paidOn')}
              />
            </Field>
          </div>
          <Field
            id="pay-ref"
            label={wht ? 'Withholding tax receipt number' : 'Reference'}
            optional={!wht}
            hint={wht ? undefined : 'The bank or USSD reference, if there is one.'}
            error={errors.reference?.message}
          >
            <Input id="pay-ref" aria-invalid={!!errors.reference} {...register('reference')} />
          </Field>
          <Field id="pay-note" label="Note" optional error={errors.note?.message}>
            <Textarea id="pay-note" rows={2} {...register('note')} />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Saving…' : 'Record payment'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** A wrong payment is reversed with a reason, never deleted. */
export function ReverseDialog({
  inv,
  payment,
  onClose,
  onDone,
}: {
  inv: InvoiceDetail;
  payment: InvoicePayment | null;
  onClose: () => void;
  onDone: (inv: InvoiceDetail) => void;
}) {
  return (
    <Dialog open={!!payment} onOpenChange={(o) => !o && onClose()}>
      {payment ? (
        <ReverseForm inv={inv} payment={payment} onClose={onClose} onDone={onDone} />
      ) : null}
    </Dialog>
  );
}

function ReverseForm({
  inv,
  payment,
  onClose,
  onDone,
}: {
  inv: InvoiceDetail;
  payment: InvoicePayment;
  onClose: () => void;
  onDone: (inv: InvoiceDetail) => void;
}) {
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState } = useForm<
    z.input<typeof ReversePaymentBody>
  >({
    resolver: zodResolver(ReversePaymentBody),
    defaultValues: { note: '' },
  });
  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      onDone(
        await api<InvoiceDetail>(`/invoices/${inv.id}/payments/${payment.id}/reverse`, {
          method: 'POST',
          body: values,
        }),
      );
      onClose();
    } catch (e) {
      setFormError(applyApiError(e, setError));
    }
  });
  return (
    <DialogContent>
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogHeader
          title={`Reverse this ${formatAmount(payment.amountKobo)} payment?`}
          description="It stays on the invoice, crossed out, with your reason. The balance goes back up."
        />
        <DialogBody className="space-y-4">
          {formError ? <Alert>{formError}</Alert> : null}
          <Field id="rev-note" label="Why?" error={formState.errors.note?.message}>
            <Textarea
              id="rev-note"
              rows={3}
              placeholder="For example: recorded against the wrong invoice"
              aria-invalid={!!formState.errors.note}
              {...register('note')}
            />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Keep it
          </Button>
          <Button type="submit" variant="destructive" disabled={formState.isSubmitting}>
            {formState.isSubmitting ? 'Reversing…' : 'Reverse payment'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** Cancel keeps the invoice and its number; nothing is due afterwards. */
export function CancelDialog({ inv, open, onOpenChange, onDone }: DialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? <CancelForm inv={inv} onClose={() => onOpenChange(false)} onDone={onDone} /> : null}
    </Dialog>
  );
}

function CancelForm({
  inv,
  onClose,
  onDone,
}: {
  inv: InvoiceDetail;
  onClose: () => void;
  onDone: (inv: InvoiceDetail) => void;
}) {
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState } = useForm<
    z.input<typeof CancelInvoiceBody>
  >({
    resolver: zodResolver(CancelInvoiceBody),
    defaultValues: { reason: '' },
  });
  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      onDone(
        await api<InvoiceDetail>(`/invoices/${inv.id}/cancel`, { method: 'POST', body: values }),
      );
      onClose();
    } catch (e) {
      setFormError(applyApiError(e, setError));
    }
  });
  return (
    <DialogContent>
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogHeader
          title={`Cancel ${inv.number}?`}
          description="The invoice and its number stay on record, marked Cancelled. Nothing is due and no more reminders go out. To bill again, make a copy."
        />
        <DialogBody className="space-y-4">
          {formError ? <Alert>{formError}</Alert> : null}
          <Field
            id="cancel-reason"
            label="Reason"
            optional
            error={formState.errors.reason?.message}
          >
            <Textarea
              id="cancel-reason"
              rows={2}
              placeholder="For example: wrong amount"
              {...register('reason')}
            />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Keep it
          </Button>
          <Button type="submit" variant="destructive" disabled={formState.isSubmitting}>
            {formState.isSubmitting ? 'Cancelling…' : 'Cancel invoice'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
