'use client';
import { CLIENT_TYPE_LABEL, type ClientDetail } from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { CaseRow } from '@/components/cases/case-row';
import { errorText, isNotFound } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

export default function ClientPage() {
  const { id } = useParams<{ id: string }>();
  const { firm } = useFirm();
  const isAdmin = firm.membership.role === 'ADMIN';
  const router = useRouter();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const client = useQuery({ queryKey: ['client', id], queryFn: () => api<ClientDetail>(`/clients/${id}`) });
  const trash = useMutation({
    mutationFn: () => api(`/clients/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      qc.removeQueries({ queryKey: ['client', id] });
      await qc.invalidateQueries({ queryKey: ['clients'] });
      router.push('/clients');
    },
  });

  if (client.error)
    return (
      <Alert className="mx-auto max-w-3xl">
        {isNotFound(client.error) ? 'This client is not here. It may have been moved to trash.' : errorText(client.error, 'Could not load this client.')}
      </Alert>
    );
  const c = client.data;
  if (!c) return <p role="status" className="text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <p className="text-sm">
        <Link href="/clients" className="text-emerald-strong hover:underline">
          ← Clients
        </Link>
      </p>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-evergreen">{c.name}</h1>
          <p className="text-sm text-muted-foreground">{CLIENT_TYPE_LABEL[c.type]}</p>
        </div>
        <Button asChild variant="outline">
          <Link href={`/clients/${id}/edit`}>Edit</Link>
        </Button>
      </header>

      <section className="rounded-lg border bg-white p-5">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <Detail label="Phone" value={c.phone} />
          <Detail label="Email" value={c.email} />
          <Detail label="Address" value={c.address} />
        </dl>
        {c.notes ? (
          <div className="mt-4 text-sm">
            <p className="text-muted-foreground">Notes</p>
            <p className="whitespace-pre-wrap">{c.notes}</p>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="cases-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="cases-heading" className="font-semibold">
            Cases
          </h2>
          <Button asChild size="sm">
            <Link href={`/cases/new?clientId=${id}`}>Add case</Link>
          </Button>
        </div>
        {c.cases.length ? (
          <ul className="divide-y rounded-lg border bg-white">
            {c.cases.map((k) => (
              <CaseRow key={k.id} c={k} showClient={false} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {isAdmin ? 'No cases for this client yet.' : 'No cases for this client that you are assigned to.'}
          </p>
        )}
      </section>

      {isAdmin ? (
        <section className="rounded-lg border bg-white p-5">
          <h2 className="font-semibold">Move to trash</h2>
          <p className="mb-3 text-sm text-muted-foreground">
            Admins can restore it from Trash for 30 days. After that it is deleted for good.
          </p>
          {trash.error ? <Alert className="mb-3">{errorText(trash.error, 'Could not move this client to trash.')}</Alert> : null}
          {confirming ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="destructive" disabled={trash.isPending} onClick={() => trash.mutate()}>
                {trash.isPending ? 'Moving…' : `Move ${c.name} to trash`}
              </Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button variant="outline" onClick={() => setConfirming(true)}>
              Move to trash
            </Button>
          )}
        </section>
      ) : null}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value ?? 'Not given'}</dd>
    </div>
  );
}
