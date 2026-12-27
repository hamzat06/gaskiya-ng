'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { ClientForm } from '@/components/clients/client-form';

export default function NewClientPage() {
  const router = useRouter();
  // "then=case" comes from the case form: go back to it with the new client picked.
  const thenCase = useSearchParams().get('then') === 'case';
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="font-display text-2xl font-semibold text-evergreen">Add client</h1>
      <ClientForm
        onSaved={(c) => router.push(thenCase ? `/cases/new?clientId=${c.id}` : `/clients/${c.id}`)}
        onCancel={() => router.back()}
      />
    </div>
  );
}
