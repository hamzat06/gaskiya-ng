'use client';
import type { ClientDetail } from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { errorText } from '@/components/cases/data';
import { ClientForm } from '@/components/clients/client-form';
import { Alert } from '@/components/ui/alert';
import { api } from '@/lib/api';

export default function EditClientPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const client = useQuery({ queryKey: ['client', id], queryFn: () => api<ClientDetail>(`/clients/${id}`) });
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="font-display text-2xl font-semibold text-evergreen">Edit client</h1>
      {client.error ? <Alert>{errorText(client.error, 'Could not load this client.')}</Alert> : null}
      {client.data ? (
        <ClientForm
          existing={client.data}
          onSaved={(c) => {
            qc.setQueryData(['client', id], c);
            void qc.invalidateQueries({ queryKey: ['clients'] });
            router.push(`/clients/${id}`);
          }}
          onCancel={() => router.back()}
        />
      ) : null}
    </div>
  );
}
