'use client';
import { formatDate, type TrashItem, type TrashResponse } from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorText } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

export default function TrashPage() {
  const { firm } = useFirm();
  const isAdmin = firm.membership.role === 'ADMIN';
  const trash = useQuery({ queryKey: ['trash'], queryFn: () => api<TrashResponse>('/trash'), enabled: isAdmin });

  if (!isAdmin) return <Alert className="mx-auto max-w-3xl">Only Admins can see the trash.</Alert>;
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="font-display text-2xl font-semibold text-evergreen">Trash</h1>
        <p className="text-sm text-muted-foreground">Items stay here for 30 days, then they are deleted for good.</p>
      </header>
      {trash.error ? <Alert>{errorText(trash.error, 'Could not load the trash.')}</Alert> : null}
      {trash.data ? (
        <>
          <Section title="Cases" kind="cases" items={trash.data.cases} />
          <Section title="Clients" kind="clients" items={trash.data.clients} />
        </>
      ) : null}
    </div>
  );
}

function Section({ title, kind, items }: { title: string; kind: 'cases' | 'clients'; items: TrashItem[] }) {
  return (
    <section aria-labelledby={`${kind}-heading`} className="space-y-3">
      <h2 id={`${kind}-heading`} className="font-semibold">
        {title}
      </h2>
      {items.length ? (
        <ul className="divide-y rounded-lg border bg-white">
          {items.map((i) => (
            <Row key={i.id} item={i} kind={kind} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No {title.toLowerCase()} in trash.</p>
      )}
    </section>
  );
}

function Row({ item, kind }: { item: TrashItem; kind: 'cases' | 'clients' }) {
  const qc = useQueryClient();
  const restore = useMutation({
    mutationFn: () => api(`/trash/${kind}/${item.id}/restore`, { method: 'POST' }),
    onSuccess: async () => {
      await Promise.all(['trash', 'cases', 'clients', 'client'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="min-w-0 text-sm">
        <p className="font-medium">{item.name}</p>
        {item.detail ? <p className="text-muted-foreground">{item.detail}</p> : null}
        <p className="text-muted-foreground">
          Moved to trash {formatDate(item.deletedAt)}
          {item.deletedByName ? ` by ${item.deletedByName}` : ''}. Deleted for good on {formatDate(item.purgeOn)}.
        </p>
        {kind === 'cases' ? <p className="text-muted-foreground">Restoring a case also restores its client.</p> : null}
        {restore.error ? <p className="text-destructive">{errorText(restore.error, 'Could not restore.')}</p> : null}
      </div>
      <Button variant="outline" disabled={restore.isPending} onClick={() => restore.mutate()}>
        {restore.isPending ? 'Restoring…' : 'Restore'}
      </Button>
    </li>
  );
}
