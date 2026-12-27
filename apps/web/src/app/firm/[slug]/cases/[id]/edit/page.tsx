'use client';
import type { CaseDetail } from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { CaseForm } from '@/components/cases/case-form';
import { errorText } from '@/components/cases/data';
import { Alert } from '@/components/ui/alert';
import { api } from '@/lib/api';

export default function EditCasePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const kase = useQuery({ queryKey: ['case', id], queryFn: () => api<CaseDetail>(`/cases/${id}`) });
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="font-display text-2xl font-semibold text-evergreen">Edit case</h1>
      {kase.error ? <Alert>{errorText(kase.error, 'Could not load this case.')}</Alert> : null}
      {kase.data ? (
        <CaseForm
          existing={kase.data}
          onSaved={(c) => {
            qc.setQueryData(['case', id], c);
            void qc.invalidateQueries({ queryKey: ['cases'] });
            void qc.invalidateQueries({ queryKey: ['client'] });
            router.push(`/cases/${id}`);
          }}
          onCancel={() => router.back()}
        />
      ) : null}
    </div>
  );
}
