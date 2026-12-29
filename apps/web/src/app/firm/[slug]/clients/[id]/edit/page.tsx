'use client';
import type { ClientDetail } from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { errorText } from '@/components/cases/data';
import { ClientForm } from '@/components/clients/client-form';
import { Alert } from '@/components/ui/alert';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { useLeaveForm } from '@/lib/navigation';
import { ReadOnlyGate } from '@/components/firm/read-only-gate';

export default function EditClientPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const leave = useLeaveForm();
  const qc = useQueryClient();
  const client = useQuery({
    queryKey: ['client', id],
    queryFn: () => api<ClientDetail>(`/clients/${id}`),
  });
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        back={{ href: `/clients/${id}`, label: client.data?.name ?? 'Client' }}
        title="Edit client"
      />
      <ReadOnlyGate>
        {client.error ? (
          <Alert>{errorText(client.error, 'Could not load this client.')}</Alert>
        ) : null}
        {client.isLoading ? <Skeleton className="h-96 w-full" /> : null}
        {client.data ? (
          <ClientForm
            existing={client.data}
            onSaved={(c) => {
              qc.setQueryData(['client', id], c);
              void qc.invalidateQueries({ queryKey: ['clients'] });
              toast.success('Client saved');
              leave(`/clients/${id}`, { backIfPossible: true });
            }}
            onCancel={() => router.back()}
          />
        ) : null}
      </ReadOnlyGate>
    </div>
  );
}
