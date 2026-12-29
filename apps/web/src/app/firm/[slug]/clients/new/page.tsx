'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { ClientForm } from '@/components/clients/client-form';
import { PageHeader } from '@/components/ui/page-header';
import { toast } from '@/components/ui/toaster';
import { useLeaveForm } from '@/lib/navigation';
import { ReadOnlyGate } from '@/components/firm/read-only-gate';

export default function NewClientPage() {
  const router = useRouter();
  const leave = useLeaveForm();
  // "then=case" comes from the case form: go back to it with the new client picked.
  const thenCase = useSearchParams().get('then') === 'case';
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        back={thenCase ? undefined : { href: '/clients', label: 'Clients' }}
        title="Add client"
        description={
          thenCase ? 'Then carry on adding the case.' : 'A person or a company the firm acts for.'
        }
      />
      <ReadOnlyGate>
        <ClientForm
          onSaved={(c) => {
            toast.success(`${c.name} added`);
            leave(thenCase ? `/cases/new?clientId=${c.id}` : `/clients/${c.id}`);
          }}
          onCancel={() => router.back()}
        />
      </ReadOnlyGate>
    </div>
  );
}
