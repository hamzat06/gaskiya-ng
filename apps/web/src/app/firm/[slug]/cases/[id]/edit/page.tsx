'use client';
import type { CaseDetail } from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { CaseForm } from '@/components/cases/case-form';
import { errorText } from '@/components/cases/data';
import { Alert } from '@/components/ui/alert';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { useLeaveForm } from '@/lib/navigation';
import { ReadOnlyGate } from '@/components/firm/read-only-gate';

export default function EditCasePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const leave = useLeaveForm();
  const qc = useQueryClient();
  const kase = useQuery({ queryKey: ['case', id], queryFn: () => api<CaseDetail>(`/cases/${id}`) });
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        back={{ href: `/cases/${id}`, label: kase.data?.title ?? 'Case' }}
        title="Edit case"
      />
      <ReadOnlyGate>
        {kase.error ? <Alert>{errorText(kase.error, 'Could not load this case.')}</Alert> : null}
        {kase.isLoading ? <Skeleton className="h-96 w-full" /> : null}
        {kase.data ? (
          <CaseForm
            existing={kase.data}
            onSaved={(c) => {
              qc.setQueryData(['case', id], c);
              void qc.invalidateQueries({ queryKey: ['cases'] });
              void qc.invalidateQueries({ queryKey: ['client'] });
              toast.success('Case saved');
              leave(`/cases/${id}`, { backIfPossible: true });
            }}
            onCancel={() => router.back()}
          />
        ) : null}
      </ReadOnlyGate>
    </div>
  );
}
