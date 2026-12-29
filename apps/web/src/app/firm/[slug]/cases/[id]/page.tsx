'use client';
import {
  CASE_TYPE_LABEL,
  type CaseDetail,
  COURT_TYPE_LABEL,
  formatDate,
  PARTY_ROLE_LABEL,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  Gavel,
  History,
  Landmark,
  Pencil,
  Scale,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { AssigneePicker } from '@/components/cases/case-form';
import { ClientLinkCard } from '@/components/cases/client-link-card';
import { CaseDocuments } from '@/components/documents/case-documents';
import { CaseHearings } from '@/components/hearings/case-hearings';
import { CaseNotes } from '@/components/notes/case-notes';
import { InvoicesSection } from '@/components/invoices/invoice-rows';
import { errorText, isNotFound } from '@/components/cases/data';
import { StatusBadge } from '@/components/cases/status-badge';
import { useFirm, useReadOnly } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { useLeaveForm } from '@/lib/navigation';

export default function CasePage() {
  const { id } = useParams<{ id: string }>();
  const { firm } = useFirm();
  const role = firm.membership.role;
  const readOnly = useReadOnly();
  const leave = useLeaveForm();
  const qc = useQueryClient();
  const kase = useQuery({
    queryKey: ['case', id],
    queryFn: () => api<CaseDetail>(`/cases/${id}`),
    retry: false,
  });
  const trash = useMutation({
    mutationFn: () => api(`/cases/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      qc.removeQueries({ queryKey: ['case', id] });
      await qc.invalidateQueries({ queryKey: ['cases'] });
      toast.success('Case moved to trash', {
        description: 'Admins can restore it from Trash for 30 days.',
      });
      leave('/cases');
    },
  });

  if (kase.error)
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Case" back={{ href: '/cases', label: 'Cases' }} />
        <Alert>
          {isNotFound(kase.error)
            ? "This case isn't available. It may be in trash, or you may not be assigned to it."
            : errorText(kase.error, 'Could not load this case.')}
        </Alert>
      </div>
    );
  const c = kase.data;
  if (!c)
    return (
      <div className="mx-auto max-w-5xl space-y-4" role="status" aria-label="Loading case">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-48 w-full" />
      </div>
    );

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        back={{ href: '/cases', label: 'Cases' }}
        title={c.title}
        meta={<StatusBadge status={c.status} />}
        description={
          c.suitNumber ? (
            <span className="font-mono text-[0.8125rem]">{c.suitNumber}</span>
          ) : (
            'No suit number yet'
          )
        }
        actions={
          <>
            {role === 'ADMIN' ? (
              // The audit log filtered to this case, its hearings, notes and documents.
              <Button asChild variant="ghost">
                <Link href={`/settings/audit?record=case&recordId=${id}`}>
                  <History aria-hidden /> History
                </Link>
              </Button>
            ) : null}
            {readOnly ? null : (
              <>
                <Button asChild variant="outline">
                  <Link href={`/cases/${id}/edit`}>
                    <Pencil aria-hidden /> Edit
                  </Link>
                </Button>
                {role === 'ADMIN' ? (
                  <ConfirmDialog
                    trigger={
                      <Button variant="destructive-outline">
                        <Trash2 aria-hidden /> Move to trash
                      </Button>
                    }
                    title="Move this case to trash?"
                    description="It disappears for everyone. Admins can restore it from Trash for 30 days, then it is deleted for good."
                    confirmLabel="Move to trash"
                    pendingLabel="Moving…"
                    destructive
                    onConfirm={() => trash.mutateAsync()}
                  />
                ) : null}
              </>
            )}
          </>
        }
      />

      {/* Two columns by the page's own width (52rem), not the window's: beside the sidebar on
          a 1024px screen the side column would be too narrow to read. */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-6 @[52rem]:grid-cols-3">
          <div className="space-y-6 @[52rem]:col-span-2">
            <CaseHearings caseId={c.id} />
            <CaseDocuments caseId={c.id} />
            <CaseNotes caseId={c.id} />
            <InvoicesSection clientId={c.client.id} caseId={c.id} />
          </div>

          <div className="space-y-6">
            <Card>
              <CardHeader title="Details" />
              <CardContent>
                <dl className="grid gap-y-5 text-sm">
                  <Detail icon={User} label="Client">
                    <Link
                      href={`/clients/${c.client.id}`}
                      className="font-medium text-emerald-strong hover:underline"
                    >
                      {c.client.name}
                    </Link>
                  </Detail>
                  <Detail icon={Scale} label="Case type">
                    {CASE_TYPE_LABEL[c.caseType]}
                    {c.caseTypeDetail ? `: ${c.caseTypeDetail}` : ''}
                  </Detail>
                  <Detail icon={Landmark} label="Court">
                    {c.court ? (
                      `${COURT_TYPE_LABEL[c.court.courtType]}, ${c.court.division} (${c.court.state})`
                    ) : (
                      <Muted>Not chosen yet</Muted>
                    )}
                  </Detail>
                  <Detail icon={Gavel} label="Judge">
                    {c.judge?.name ?? <Muted>Not chosen yet</Muted>}
                  </Detail>
                  <Detail icon={CalendarDays} label="Opened">
                    {formatDate(c.createdAt)}
                    {c.createdByName ? <Muted> by {c.createdByName}</Muted> : null}
                  </Detail>
                </dl>
              </CardContent>
            </Card>

            <Assignees c={c} canEdit={role !== 'STAFF' && !readOnly} />

            <ClientLinkCard caseId={c.id} clientId={c.client.id} readOnly={readOnly} />

            <Card>
              <CardHeader id="parties-heading" title="Parties" />
              {c.parties.length ? (
                <ul aria-labelledby="parties-heading" className="divide-y divide-border">
                  {c.parties.map((p) => (
                    <li
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm sm:px-6"
                    >
                      <span className="font-medium">{p.name}</span>
                      <span className="text-muted-foreground">{PARTY_ROLE_LABEL[p.role]}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <CardContent>
                  <p className="text-sm text-muted-foreground">No parties added yet.</p>
                </CardContent>
              )}
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

function Assignees({ c, canEdit }: { c: CaseDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const save = useMutation({
    mutationFn: () =>
      api(`/cases/${c.id}/assignees`, { method: 'PUT', body: { membershipIds: ids } }),
    onSuccess: async () => {
      setEditing(false);
      await qc.invalidateQueries({ queryKey: ['case', c.id] });
      await qc.invalidateQueries({ queryKey: ['cases'] });
      toast.success('Assigned people saved');
    },
  });

  return (
    <section aria-labelledby="assigned-heading">
      <Card>
        <CardHeader
          id="assigned-heading"
          title="Assigned"
          description="Lawyers and Staff see only cases they're assigned to."
          action={
            canEdit && !editing ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setIds(c.assignees.map((a) => a.membershipId));
                  save.reset();
                  setEditing(true);
                }}
              >
                <Users aria-hidden /> Change
              </Button>
            ) : null
          }
        />
        <CardContent>
          {editing ? (
            <div className="space-y-3">
              <AssigneePicker value={ids} onChange={setIds} framed={false} />
              {save.error ? <Alert>{errorText(save.error, 'Could not save.')}</Alert> : null}
              <div className="flex gap-2">
                <Button disabled={save.isPending} onClick={() => save.mutate()}>
                  {save.isPending ? 'Saving…' : 'Save'}
                </Button>
                <Button variant="ghost" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : c.assignees.length ? (
            <ul className="space-y-3">
              {c.assignees.map((a) => (
                <li key={a.membershipId} className="flex items-center gap-3 text-sm">
                  <Avatar name={a.name} size="sm" />
                  <span className="font-medium">{a.name}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              Nobody yet. Only Admins can see this case.
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

function Detail({
  icon: Icon,
  label,
  children,
}: {
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-emerald-strong">
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0">
        <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
        <dd className="mt-0.5 text-foreground">{children}</dd>
      </div>
    </div>
  );
}

function Muted({ children }: { children: React.ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}
