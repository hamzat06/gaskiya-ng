'use client';
import {
  formatAmount,
  formatDate,
  formatDateKey,
  type InvoiceDetail,
  type InvoicePayment,
  PAYMENT_METHOD_LABEL,
  REMINDER_DAYS_OVERDUE,
  VAT_LABEL,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BellOff,
  BellRing,
  Copy,
  Download,
  Mail,
  MoreHorizontal,
  Pencil,
  Printer,
  Send,
  Trash2,
  Wallet,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { errorText, isNotFound } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import {
  CancelDialog,
  PaymentDialog,
  ReverseDialog,
  SendDialog,
} from '@/components/invoices/invoice-dialogs';
import { InvoiceStatusBadge } from '@/components/invoices/status-badge';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, Eyebrow } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api, apiBlob } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useLeaveForm } from '@/lib/navigation';

type Open = 'send' | 'pay' | 'cancel' | 'delete' | null;

export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const { firm } = useFirm();
  const router = useRouter();
  const leave = useLeaveForm();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [open, setOpen] = useState<Open>(null);
  const [reversing, setReversing] = useState<InvoicePayment | null>(null);
  const inv = useQuery({
    queryKey: ['invoice', id],
    queryFn: () => api<InvoiceDetail>(`/invoices/${id}`),
    retry: false,
  });

  // "Save and send" on the form lands here with ?send=1.
  useEffect(() => {
    if (params.get('send') === '1' && inv.data?.can.send) {
      setOpen('send');
      router.replace(`/invoices/${id}`);
    }
  }, [params, inv.data, id, router]);

  const done = (message: string, description?: string) => async (next: InvoiceDetail) => {
    qc.setQueryData(['invoice', id], next);
    await qc.invalidateQueries({ queryKey: ['invoices'] });
    toast.success(message, description ? { description } : undefined);
  };
  const act = useMutation({
    mutationFn: async (what: 'email' | 'duplicate' | 'reminders-off' | 'reminders-on') => {
      if (what === 'email') return api<InvoiceDetail>(`/invoices/${id}/email`, { method: 'POST' });
      if (what === 'duplicate')
        return api<InvoiceDetail>(`/invoices/${id}/duplicate`, { method: 'POST' });
      return api<InvoiceDetail>(`/invoices/${id}/reminders`, {
        method: 'PUT',
        body: { off: what === 'reminders-off' },
      });
    },
    onSuccess: async (next, what) => {
      if (what === 'duplicate') {
        await qc.invalidateQueries({ queryKey: ['invoices'] });
        toast.success('Copy made', {
          description: 'A new draft with the same items, dated today.',
        });
        router.push(`/invoices/${next.id}/edit`);
        return;
      }
      await done(
        what === 'email'
          ? `Emailing ${next.billTo.email}`
          : what === 'reminders-off'
            ? 'Reminders stopped for this invoice'
            : 'Reminders back on for this invoice',
      )(next);
    },
    onError: (e) => toast.error(errorText(e, 'That didn’t work. Please try again.')),
  });
  const pdf = useMutation({
    mutationFn: async (mode: 'download' | 'print') => {
      // Opened before the wait, or phones block the new tab.
      const tab = mode === 'print' ? window.open('', '_blank') : null;
      try {
        const blob = await apiBlob(`/invoices/${id}/pdf`);
        const url = URL.createObjectURL(blob);
        if (tab) tab.location.href = url;
        else {
          const a = document.createElement('a');
          a.href = url;
          a.download = `${inv.data?.number ?? 'draft-invoice'}.pdf`;
          a.click();
        }
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } catch (e) {
        tab?.close();
        throw e;
      }
    },
    onError: (e) => toast.error(errorText(e, 'Could not make the PDF.')),
  });

  if (inv.error)
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Invoice" back={{ href: '/invoices', label: 'Invoices' }} />
        <Alert>
          {isNotFound(inv.error)
            ? 'This invoice is not here. It may be a draft that was deleted, or on a case you’re not assigned to.'
            : errorText(inv.error, 'Could not load this invoice.')}
        </Alert>
      </div>
    );
  const d = inv.data;
  if (!d)
    return (
      <div className="mx-auto max-w-5xl space-y-4" role="status" aria-label="Loading invoice">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-96 w-full" />
      </div>
    );

  const can = d.can;
  const more =
    can.duplicate ||
    can.stopReminders ||
    can.cancel ||
    can.delete ||
    (can.email && !can.recordPayment);
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        back={{ href: '/invoices', label: 'Invoices' }}
        title={d.number ?? 'Draft invoice'}
        meta={<InvoiceStatusBadge status={d.status} />}
        description={
          <>
            <Link
              href={`/clients/${d.client.id}`}
              className="font-medium text-emerald-strong hover:underline"
            >
              {d.client.name}
            </Link>
            {d.case && can.openCase ? (
              <>
                {' · '}
                <Link href={`/cases/${d.case.id}`} className="text-emerald-strong hover:underline">
                  {d.case.title}
                </Link>
              </>
            ) : d.case ? (
              <>
                {' · '}
                {d.case.title}
                {d.case.trashed ? ' (in trash)' : ''}
              </>
            ) : d.caseTitle ? (
              ` · ${d.caseTitle}`
            ) : null}
          </>
        }
        actions={
          <>
            {can.edit ? (
              <Button asChild variant="outline">
                <Link href={`/invoices/${id}/edit`}>
                  <Pencil aria-hidden /> Edit
                </Link>
              </Button>
            ) : null}
            {can.send ? (
              <Button onClick={() => setOpen('send')}>
                <Send aria-hidden /> Send…
              </Button>
            ) : null}
            {can.recordPayment ? (
              <Button onClick={() => setOpen('pay')}>
                <Wallet aria-hidden /> Record payment
              </Button>
            ) : null}
            <Button
              variant="outline"
              disabled={pdf.isPending}
              onClick={() => pdf.mutate('download')}
            >
              <Download aria-hidden /> PDF
            </Button>
            <Button
              variant="outline"
              className="hidden sm:inline-flex"
              disabled={pdf.isPending}
              onClick={() => pdf.mutate('print')}
            >
              <Printer aria-hidden /> Print
            </Button>
            {more ? (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More actions">
                    <MoreHorizontal aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {can.email ? (
                    <DropdownMenuItem onSelect={() => act.mutate('email')}>
                      <Mail aria-hidden /> Email to client again
                    </DropdownMenuItem>
                  ) : null}
                  {can.duplicate ? (
                    <DropdownMenuItem onSelect={() => act.mutate('duplicate')}>
                      <Copy aria-hidden /> Make a copy
                    </DropdownMenuItem>
                  ) : null}
                  {can.stopReminders ? (
                    <DropdownMenuItem
                      onSelect={() => act.mutate(d.remindersOff ? 'reminders-on' : 'reminders-off')}
                    >
                      {d.remindersOff ? <BellRing aria-hidden /> : <BellOff aria-hidden />}
                      {d.remindersOff ? 'Turn reminders back on' : 'Stop reminders'}
                    </DropdownMenuItem>
                  ) : null}
                  {can.cancel || can.delete ? <DropdownMenuSeparator /> : null}
                  {can.cancel ? (
                    <DropdownMenuItem destructive onSelect={() => setOpen('cancel')}>
                      <XCircle aria-hidden /> Cancel invoice
                    </DropdownMenuItem>
                  ) : null}
                  {can.delete ? (
                    <DropdownMenuItem destructive onSelect={() => setOpen('delete')}>
                      <Trash2 aria-hidden /> Delete draft
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        }
      />

      {d.status === 'DRAFT' ? (
        <Alert tone="info" className="mb-6">
          This is a draft: it has no number and the client hasn’t seen it. Send it when it’s ready.
        </Alert>
      ) : null}
      {d.cancelled ? (
        <Alert tone="info" className="mb-6">
          Cancelled by {d.cancelled.byName} on {formatDate(d.cancelled.at)}
          {d.cancelled.reason ? `: ${d.cancelled.reason}` : '.'} Nothing is due.
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <InvoicePaper d={d} />
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Balance" />
            <CardContent>
              <dl className="space-y-2 text-sm">
                <Line label="Total" value={formatAmount(d.totalKobo)} />
                <Line label="Paid" value={formatAmount(d.paidKobo)} />
                <Line label="Balance" value={formatAmount(d.balanceKobo)} strong />
                <Line
                  label="Due"
                  value={formatDateKey(d.dueDate)}
                  danger={d.status === 'OVERDUE'}
                  note={d.status === 'OVERDUE' ? 'Overdue' : undefined}
                />
              </dl>
              {d.sent && d.status !== 'PAID' && d.status !== 'CANCELLED' ? (
                <p className="mt-4 border-t border-border pt-3 text-[0.8125rem] text-muted-foreground">
                  {reminderText(d)}
                </p>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader title="Payments" />
            <CardContent>
              {d.payments.length ? (
                <ul className="space-y-4">
                  {d.payments.map((p) => (
                    <li key={p.id} className="text-sm">
                      <div className="flex items-start justify-between gap-3">
                        <div className={cn('min-w-0', p.reversed && 'text-muted-foreground')}>
                          <p
                            className={cn(
                              'font-semibold tabular-nums',
                              p.reversed && 'line-through',
                            )}
                          >
                            {formatAmount(p.amountKobo)}
                          </p>
                          <p>
                            {PAYMENT_METHOD_LABEL[p.method]} · {formatDateKey(p.paidOn)}
                          </p>
                          {p.reference ? (
                            <p className="wrap-break-word text-muted-foreground">
                              {p.method === 'WITHHOLDING_TAX' ? 'Receipt' : 'Ref'}: {p.reference}
                            </p>
                          ) : null}
                          {p.note ? <p className="text-muted-foreground">{p.note}</p> : null}
                          <p className="text-[0.8125rem] text-muted-foreground">
                            Recorded by {p.recordedByName}
                          </p>
                          {p.reversed ? (
                            <p className="mt-1 text-[0.8125rem] font-medium text-destructive">
                              Reversed by {p.reversed.byName} on {formatDate(p.reversed.at)}:{' '}
                              {p.reversed.note}
                            </p>
                          ) : null}
                        </div>
                        {can.reversePayment && !p.reversed ? (
                          <Button size="sm" variant="ghost" onClick={() => setReversing(p)}>
                            Reverse
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {d.status === 'DRAFT'
                    ? 'Payments can be recorded once it’s sent.'
                    : 'No payments yet.'}
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader title="History" />
            <CardContent>
              <ul className="space-y-2 text-[0.8125rem] text-muted-foreground">
                <li>Written by {d.createdByName}</li>
                {d.sent ? (
                  <li>
                    Sent by {d.sent.byName} on {formatDate(d.sent.at)}
                  </li>
                ) : null}
                {d.emailedAt ? (
                  <li>Last emailed to the client on {formatDate(d.emailedAt)}</li>
                ) : null}
                {d.remindersSent ? (
                  <li>
                    {d.remindersSent} overdue {d.remindersSent === 1 ? 'reminder' : 'reminders'}{' '}
                    sent
                  </li>
                ) : null}
              </ul>
              {firm.membership.role === 'ADMIN' ? (
                <p className="mt-3 text-[0.8125rem]">
                  <Link
                    href="/settings/audit?area=invoices"
                    className="text-emerald-strong hover:underline"
                  >
                    See the audit log
                  </Link>
                </p>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>

      <SendDialog
        inv={d}
        open={open === 'send'}
        onOpenChange={(o) => setOpen(o ? 'send' : null)}
        onDone={async (next) => {
          await done(
            `Sent as ${next.number}`,
            next.emailedAt || next.billTo.email ? undefined : 'Marked as sent.',
          )(next);
        }}
      />
      <PaymentDialog
        inv={d}
        open={open === 'pay'}
        onOpenChange={(o) => setOpen(o ? 'pay' : null)}
        onDone={done('Payment recorded')}
      />
      <CancelDialog
        inv={d}
        open={open === 'cancel'}
        onOpenChange={(o) => setOpen(o ? 'cancel' : null)}
        onDone={done('Invoice cancelled')}
      />
      <ReverseDialog
        inv={d}
        payment={reversing}
        onClose={() => setReversing(null)}
        onDone={done('Payment reversed')}
      />
      {d.can.delete ? (
        <ConfirmDialog
          open={open === 'delete'}
          onOpenChange={(o) => setOpen(o ? 'delete' : null)}
          title="Delete this draft?"
          description="It goes to Trash, where Admins can restore it for 30 days."
          confirmLabel="Delete draft"
          pendingLabel="Deleting…"
          destructive
          onConfirm={async () => {
            await api(`/invoices/${id}`, { method: 'DELETE' });
            qc.removeQueries({ queryKey: ['invoice', id] });
            await qc.invalidateQueries({ queryKey: ['invoices'] });
            toast.success('Draft moved to trash');
            leave('/invoices');
          }}
        />
      ) : null}
    </div>
  );
}

function reminderText(d: InvoiceDetail): string {
  if (!d.firmReminders) return 'Overdue reminders are off for the firm (Settings → Invoices).';
  if (d.remindersOff) return 'Reminders are stopped for this invoice.';
  if (!d.billTo.email) return 'No reminders: the client has no email address.';
  if (d.remindersSent >= REMINDER_DAYS_OVERDUE.length)
    return 'All 3 overdue reminders have been sent.';
  return 'If it isn’t paid, the client is emailed a reminder the day after the due date, then 7 and 14 days later.';
}

function Line({
  label,
  value,
  strong,
  danger,
  note,
}: {
  label: string;
  value: string;
  strong?: boolean;
  danger?: boolean;
  note?: string;
}) {
  return (
    <div
      className={cn(
        'flex justify-between gap-4',
        strong && 'border-t border-border pt-2 text-base font-semibold',
      )}
    >
      <dt className={strong ? '' : 'text-muted-foreground'}>{label}</dt>
      <dd
        className={cn(
          'text-right whitespace-nowrap tabular-nums',
          danger && 'font-semibold text-destructive',
        )}
      >
        {value}
        {note ? <span className="block text-xs">{note}</span> : null}
      </dd>
    </div>
  );
}

/** The invoice as the client sees it (the PDF has the same parts). */
function InvoicePaper({ d }: { d: InvoiceDetail }) {
  const { issuer, billTo } = d;
  const live = d.payments.filter((p) => !p.reversed);
  return (
    <Card className="overflow-hidden">
      <div className="h-1.5 bg-evergreen" aria-hidden />
      <CardContent className="space-y-6 pt-6">
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="text-sm">
            <Eyebrow>From</Eyebrow>
            <p className="mt-1 font-semibold">{issuer.firmName}</p>
            {[issuer.address, issuer.email, issuer.phone].filter(Boolean).map((l) => (
              <p key={l} className="wrap-break-word text-muted-foreground">
                {l}
              </p>
            ))}
            {issuer.taxId ? (
              <p className="text-muted-foreground">TIN / VAT number: {issuer.taxId}</p>
            ) : null}
          </div>
          <div className="text-sm">
            <Eyebrow>Bill to</Eyebrow>
            <p className="mt-1 font-semibold">{billTo.name}</p>
            {[billTo.address, billTo.email].filter(Boolean).map((l) => (
              <p key={l} className="wrap-break-word text-muted-foreground">
                {l}
              </p>
            ))}
            {d.caseTitle ? <p className="text-muted-foreground">Matter: {d.caseTitle}</p> : null}
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted/60 p-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">Issue date</dt>
            <dd className="font-semibold">{formatDateKey(d.issueDate)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Due date</dt>
            <dd className="font-semibold">{formatDateKey(d.dueDate)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Amount due</dt>
            <dd className="font-semibold tabular-nums">{formatAmount(d.balanceKobo)}</dd>
          </div>
        </dl>

        {/* Items: a table on wider screens, stacked lines on a phone. */}
        <table className="hidden w-full text-sm sm:table">
          <thead>
            <tr className="border-b-2 border-evergreen text-left text-xs text-muted-foreground uppercase">
              <th className="py-2 font-semibold">Description</th>
              <th className="py-2 pl-4 text-right font-semibold whitespace-nowrap">Qty</th>
              <th className="py-2 pl-4 text-right font-semibold whitespace-nowrap">Unit price</th>
              <th className="py-2 pl-4 text-right font-semibold whitespace-nowrap">Amount</th>
            </tr>
          </thead>
          <tbody>
            {d.items.map((i) => (
              <tr key={i.id} className="border-b border-border align-top">
                <td className="py-2.5 pr-4">{i.description}</td>
                <td className="py-2.5 pl-4 text-right whitespace-nowrap tabular-nums">
                  {i.quantity}
                </td>
                <td className="py-2.5 pl-4 text-right whitespace-nowrap tabular-nums">
                  {formatAmount(i.unitPriceKobo)}
                </td>
                <td className="py-2.5 pl-4 text-right whitespace-nowrap tabular-nums">
                  {formatAmount(i.amountKobo)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <ul className="divide-y divide-border border-y border-border text-sm sm:hidden">
          {d.items.map((i) => (
            <li key={i.id} className="py-2.5">
              <p>{i.description}</p>
              <p className="flex justify-between text-muted-foreground tabular-nums">
                <span>
                  {i.quantity} × {formatAmount(i.unitPriceKobo)}
                </span>
                <span className="font-semibold text-foreground">{formatAmount(i.amountKobo)}</span>
              </p>
            </li>
          ))}
        </ul>

        <dl className="ml-auto max-w-sm space-y-1.5 text-sm">
          <Line label="Subtotal" value={formatAmount(d.subtotalKobo)} />
          {d.vatRateBp ? <Line label={VAT_LABEL} value={formatAmount(d.vatKobo)} /> : null}
          <Line label="Total" value={formatAmount(d.totalKobo)} strong />
          {live.map((p) => (
            <Line
              key={p.id}
              label={`${PAYMENT_METHOD_LABEL[p.method]}, ${formatDateKey(p.paidOn)}`}
              value={`-${formatAmount(p.amountKobo)}`}
            />
          ))}
          {live.length ? (
            <Line label="Balance due" value={formatAmount(d.balanceKobo)} strong />
          ) : null}
        </dl>

        {issuer.bankAccountNumber || issuer.bankName ? (
          <div className="text-sm">
            <Eyebrow>How to pay</Eyebrow>
            {issuer.bankName ? <p className="mt-1">Bank: {issuer.bankName}</p> : null}
            {issuer.bankAccountName ? <p>Account name: {issuer.bankAccountName}</p> : null}
            {issuer.bankAccountNumber ? (
              <p className="font-semibold">Account number: {issuer.bankAccountNumber}</p>
            ) : null}
            {d.number ? (
              <p className="text-muted-foreground">
                Please use {d.number} as the payment reference.
              </p>
            ) : null}
          </div>
        ) : null}
        {d.note ? (
          <div className="text-sm">
            <Eyebrow>Note</Eyebrow>
            <p className="mt-1 whitespace-pre-wrap">{d.note}</p>
          </div>
        ) : null}
        {issuer.footer ? <p className="text-xs text-muted-foreground">{issuer.footer}</p> : null}
      </CardContent>
    </Card>
  );
}
