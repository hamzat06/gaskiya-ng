'use client';
import type { InvoiceDetail, InvoiceSettings } from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { errorText } from '@/components/cases/data';
import { InvoiceForm, valuesFrom } from '@/components/invoices/invoice-form';
import { Alert } from '@/components/ui/alert';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { useGoBack, useLeaveForm } from '@/lib/navigation';
import { ReadOnlyGate } from '@/components/firm/read-only-gate';

export default function EditInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const goBack = useGoBack();
  const leave = useLeaveForm();
  const qc = useQueryClient();
  const inv = useQuery({
    queryKey: ['invoice', id],
    queryFn: () => api<InvoiceDetail>(`/invoices/${id}`),
    retry: false,
  });
  const settings = useQuery({
    queryKey: ['invoice-settings'],
    queryFn: () => api<InvoiceSettings>('/invoices/settings'),
  });
  const back = { href: `/invoices/${id}`, label: 'Invoice' };
  const err = inv.error ?? settings.error;
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Edit draft invoice" back={back} />
      <ReadOnlyGate>
        {err ? <Alert>{errorText(err, 'Could not load this invoice.')}</Alert> : null}
        {inv.data && !inv.data.can.edit ? (
          <Alert>
            This invoice has been sent, so it can’t be changed. Cancel it and make a copy instead.
          </Alert>
        ) : null}
        {!err && (!inv.data || !settings.data) ? <ListSkeleton rows={4} /> : null}
        {inv.data?.can.edit && settings.data ? (
          <InvoiceForm
            initial={valuesFrom(inv.data)}
            initialClient={inv.data.client}
            dueDays={settings.data.dueDays}
            submitLabel="Save draft"
            save={(body) => api<InvoiceDetail>(`/invoices/${id}`, { method: 'PUT', body })}
            onCancel={() => goBack(back.href)}
            onSaved={async (saved, then) => {
              qc.setQueryData(['invoice', id], saved);
              await qc.invalidateQueries({ queryKey: ['invoices'] });
              leave(`/invoices/${id}${then === 'send' ? '?send=1' : ''}`, {
                backIfPossible: then !== 'send',
              });
            }}
          />
        ) : null}
      </ReadOnlyGate>
    </div>
  );
}
