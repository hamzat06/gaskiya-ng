'use client';
import {
  CASE_TYPE_LABEL,
  type CaseDetail,
  COURT_TYPE_LABEL,
  formatDate,
  PARTY_ROLE_LABEL,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { AssigneePicker } from '@/components/cases/case-form';
import { errorText, isNotFound } from '@/components/cases/data';
import { StatusBadge } from '@/components/cases/status-badge';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

export default function CasePage() {
  const { id } = useParams<{ id: string }>();
  const { firm } = useFirm();
  const role = firm.membership.role;
  const router = useRouter();
  const qc = useQueryClient();
  const kase = useQuery({ queryKey: ['case', id], queryFn: () => api<CaseDetail>(`/cases/${id}`), retry: false });
  const [confirming, setConfirming] = useState(false);
  const trash = useMutation({
    mutationFn: () => api(`/cases/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      qc.removeQueries({ queryKey: ['case', id] });
      await qc.invalidateQueries({ queryKey: ['cases'] });
      router.push('/cases');
    },
  });

  if (kase.error)
    return (
      <Alert className="mx-auto max-w-3xl">
        {isNotFound(kase.error)
          ? "This case isn't available. It may be in trash, or you may not be assigned to it."
          : errorText(kase.error, 'Could not load this case.')}
      </Alert>
    );
  const c = kase.data;
  if (!c) return <p role="status" className="text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <p className="text-sm">
        <Link href="/cases" className="text-emerald-strong hover:underline">
          ← Cases
        </Link>
      </p>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold text-evergreen">{c.title}</h1>
          <p className="text-sm text-muted-foreground">{c.suitNumber ?? 'No suit number yet'}</p>
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge status={c.status} />
          <Button asChild variant="outline">
            <Link href={`/cases/${id}/edit`}>Edit</Link>
          </Button>
        </div>
      </header>

      <section className="rounded-lg border bg-white p-5">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <Detail label="Client">
            <Link href={`/clients/${c.client.id}`} className="text-emerald-strong hover:underline">
              {c.client.name}
            </Link>
          </Detail>
          <Detail label="Case type">
            {CASE_TYPE_LABEL[c.caseType]}
            {c.caseTypeDetail ? `: ${c.caseTypeDetail}` : ''}
          </Detail>
          <Detail label="Court">
            {c.court ? `${COURT_TYPE_LABEL[c.court.courtType]}, ${c.court.division} (${c.court.state})` : 'Not chosen yet'}
          </Detail>
          <Detail label="Judge">{c.judge?.name ?? 'Not chosen yet'}</Detail>
          <Detail label="Next hearing">{c.nextHearingAt ? formatDate(c.nextHearingAt) : 'No hearing yet'}</Detail>
          <Detail label="Opened">
            {formatDate(c.createdAt)}
            {c.createdByName ? ` by ${c.createdByName}` : ''}
          </Detail>
        </dl>
      </section>

      <section aria-labelledby="parties-heading" className="space-y-3">
        <h2 id="parties-heading" className="font-semibold">
          Parties
        </h2>
        {c.parties.length ? (
          <ul className="divide-y rounded-lg border bg-white">
            {c.parties.map((p) => (
              <li key={p.id} className="flex flex-wrap justify-between gap-2 px-4 py-3 text-sm">
                <span className="font-medium">{p.name}</span>
                <span className="text-muted-foreground">{PARTY_ROLE_LABEL[p.role]}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No parties added yet.</p>
        )}
      </section>

      <Assignees c={c} canEdit={role !== 'STAFF'} />

      {role === 'ADMIN' ? (
        <section className="rounded-lg border bg-white p-5">
          <h2 className="font-semibold">Move to trash</h2>
          <p className="mb-3 text-sm text-muted-foreground">
            It disappears for everyone. Admins can restore it from Trash for 30 days, then it is deleted for good.
          </p>
          {trash.error ? <Alert className="mb-3">{errorText(trash.error, 'Could not move this case to trash.')}</Alert> : null}
          {confirming ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="destructive" disabled={trash.isPending} onClick={() => trash.mutate()}>
                {trash.isPending ? 'Moving…' : 'Move this case to trash'}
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

function Assignees({ c, canEdit }: { c: CaseDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const save = useMutation({
    mutationFn: () => api(`/cases/${c.id}/assignees`, { method: 'PUT', body: { membershipIds: ids } }),
    onSuccess: async () => {
      setEditing(false);
      await qc.invalidateQueries({ queryKey: ['case', c.id] });
      await qc.invalidateQueries({ queryKey: ['cases'] });
    },
  });

  if (editing) {
    return (
      <section className="space-y-3">
        <AssigneePicker value={ids} onChange={setIds} />
        {save.error ? <Alert>{errorText(save.error, 'Could not save.')}</Alert> : null}
        <div className="flex gap-2">
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
          <Button variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      </section>
    );
  }
  return (
    <section aria-labelledby="assigned-heading" className="rounded-lg border bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="assigned-heading" className="font-semibold">
          Assigned
        </h2>
        {canEdit ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setIds(c.assignees.map((a) => a.membershipId));
              save.reset();
              setEditing(true);
            }}
          >
            Change
          </Button>
        ) : null}
      </div>
      <p className="mt-1 text-sm">{c.assignees.length ? c.assignees.map((a) => a.name).join(', ') : 'Nobody yet. Only Admins can see this case.'}</p>
    </section>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
