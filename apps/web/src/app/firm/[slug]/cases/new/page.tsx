'use client';
import type { ClientDetail } from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { CaseForm } from '@/components/cases/case-form';
import { api } from '@/lib/api';

export default function NewCasePage() {
  const router = useRouter();
  const qc = useQueryClient();
  const clientId = useSearchParams().get('clientId');
  const client = useQuery({
    queryKey: ['client', clientId],
    queryFn: () => api<ClientDetail>(`/clients/${clientId}`),
    enabled: !!clientId,
    retry: false,
  });
  const ready = !clientId || client.isFetched;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="font-display text-2xl font-semibold text-evergreen">Add case</h1>
      {ready ? (
        <CaseForm
          initialClient={client.data ?? null}
          onSaved={(c) => {
            void qc.invalidateQueries({ queryKey: ['cases'] });
            void qc.invalidateQueries({ queryKey: ['client'] });
            void qc.invalidateQueries({ queryKey: ['clients'] });
            router.push(`/cases/${c.id}`);
          }}
          onCancel={() => router.back()}
        />
      ) : (
        <p role="status" className="text-sm text-muted-foreground">Loading…</p>
      )}
    </div>
  );
}
