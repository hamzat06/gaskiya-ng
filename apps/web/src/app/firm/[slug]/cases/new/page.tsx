'use client';
import type { ClientDetail } from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { CaseForm } from '@/components/cases/case-form';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { useLeaveForm } from '@/lib/navigation';
import { ReadOnlyGate } from '@/components/firm/read-only-gate';

export default function NewCasePage() {
  const router = useRouter();
  const leave = useLeaveForm();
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
    <div className="mx-auto max-w-2xl">
      <PageHeader
        back={{ href: '/cases', label: 'Cases' }}
        title="Add case"
        description="Only the title and client are needed now. Fill in the rest when you have it."
      />
      <ReadOnlyGate>
        {ready ? (
          <CaseForm
            initialClient={client.data ?? null}
            onSaved={(c) => {
              void qc.invalidateQueries({ queryKey: ['cases'] });
              void qc.invalidateQueries({ queryKey: ['client'] });
              void qc.invalidateQueries({ queryKey: ['clients'] });
              toast.success('Case added');
              leave(`/cases/${c.id}`);
            }}
            onCancel={() => router.back()}
          />
        ) : (
          <div role="status" aria-label="Loading" className="space-y-4">
            <Skeleton className="h-64 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        )}
      </ReadOnlyGate>
    </div>
  );
}
