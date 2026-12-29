'use client';
import type { ClientDetail, InvoiceDetail, InvoiceSettings } from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { errorText } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { InvoiceForm, newValues } from '@/components/invoices/invoice-form';
import { Alert } from '@/components/ui/alert';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { useGoBack, useLeaveForm } from '@/lib/navigation';
import { ReadOnlyGate } from '@/components/firm/read-only-gate';

export default function NewInvoicePage() {
  const { firm } = useFirm();
  const goBack = useGoBack();
  const leave = useLeaveForm();
  const qc = useQueryClient();
  const params = useSearchParams();
  const clientId = params.get('clientId') ?? undefined;
  const caseId = params.get('caseId') ?? undefined;
  const settings = useQuery({
    queryKey: ['invoice-settings'],
    queryFn: () => api<InvoiceSettings>('/invoices/settings'),
  });
  const client = useQuery({
    queryKey: ['client', clientId],
    queryFn: () => api<ClientDetail>(`/clients/${clientId}`),
    enabled: !!clientId,
  });
  const back = clientId
    ? { href: `/clients/${clientId}`, label: 'Client' }
    : { href: '/invoices', label: 'Invoices' };

  if (firm.invoiceAccess !== 'FULL')
    return (
      <div className="mx-auto max-w-4xl">
        <PageHeader title="New invoice" back={back} />
        <Alert>An Admin or a Lawyer can write invoices.</Alert>
      </div>
    );
  const ready = settings.data && (!clientId || client.data || client.error);
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="New invoice"
        description="It stays a draft, with no number, until you send it."
        back={back}
      />
      <ReadOnlyGate>
        {settings.error ? (
          <Alert>{errorText(settings.error, 'Could not load the invoice settings.')}</Alert>
        ) : null}
        {!ready ? <ListSkeleton rows={4} /> : null}
        {ready ? (
          <InvoiceForm
            initial={newValues({
              clientId: client.data ? clientId : undefined,
              caseId: client.data ? caseId : undefined,
              dueDays: settings.data!.dueDays,
              vat: settings.data!.vatDefault,
            })}
            initialClient={client.data ? { id: client.data.id, name: client.data.name } : null}
            dueDays={settings.data!.dueDays}
            submitLabel="Save draft"
            save={(body) => api<InvoiceDetail>('/invoices', { method: 'POST', body })}
            onCancel={() => goBack(back.href)}
            onSaved={async (inv, then) => {
              await qc.invalidateQueries({ queryKey: ['invoices'] });
              leave(`/invoices/${inv.id}${then === 'send' ? '?send=1' : ''}`);
            }}
          />
        ) : null}
      </ReadOnlyGate>
    </div>
  );
}
