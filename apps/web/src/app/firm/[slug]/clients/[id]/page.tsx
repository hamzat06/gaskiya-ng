'use client';
import { CLIENT_TYPE_LABEL, type ClientDetail, formatDate } from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BellRing,
  Briefcase,
  History,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { CaseRow } from '@/components/cases/case-row';
import { errorText, isNotFound } from '@/components/cases/data';
import { ClientAvatar } from '@/components/clients/client-avatar';
import { InvoicesSection } from '@/components/invoices/invoice-rows';
import { useFirm, useReadOnly } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, Eyebrow } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ListCard } from '@/components/ui/list';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { useLeaveForm } from '@/lib/navigation';

export default function ClientPage() {
  const { id } = useParams<{ id: string }>();
  const { firm } = useFirm();
  const readOnly = useReadOnly();
  const isAdmin = firm.membership.role === 'ADMIN';
  const leave = useLeaveForm();
  const qc = useQueryClient();
  const client = useQuery({
    queryKey: ['client', id],
    queryFn: () => api<ClientDetail>(`/clients/${id}`),
  });
  const trash = useMutation({
    mutationFn: () => api(`/clients/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      qc.removeQueries({ queryKey: ['client', id] });
      await qc.invalidateQueries({ queryKey: ['clients'] });
      toast.success('Client moved to trash', {
        description: 'Admins can restore it from Trash for 30 days.',
      });
      leave('/clients');
    },
  });

  if (client.error)
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Client" back={{ href: '/clients', label: 'Clients' }} />
        <Alert>
          {isNotFound(client.error)
            ? 'This client is not here. It may have been moved to trash.'
            : errorText(client.error, 'Could not load this client.')}
        </Alert>
      </div>
    );
  const c = client.data;
  if (!c)
    return (
      <div className="mx-auto max-w-5xl space-y-4" role="status" aria-label="Loading client">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-40 w-full" />
      </div>
    );

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        back={{ href: '/clients', label: 'Clients' }}
        title={
          <span className="flex items-center gap-3">
            <ClientAvatar name={c.name} type={c.type} size="lg" />
            <span className="min-w-0">{c.name}</span>
          </span>
        }
        meta={<Badge tone="neutral">{CLIENT_TYPE_LABEL[c.type]}</Badge>}
        actions={
          <>
            {isAdmin ? (
              <Button asChild variant="ghost">
                <Link href={`/settings/audit?record=client&recordId=${id}`}>
                  <History aria-hidden /> History
                </Link>
              </Button>
            ) : null}
            {readOnly ? null : (
              <>
                <Button asChild variant="outline">
                  <Link href={`/clients/${id}/edit`}>
                    <Pencil aria-hidden /> Edit
                  </Link>
                </Button>
                {isAdmin ? (
                  <ConfirmDialog
                    trigger={
                      <Button variant="destructive-outline">
                        <Trash2 aria-hidden /> Move to trash
                      </Button>
                    }
                    title={`Move ${c.name} to trash?`}
                    description="Admins can restore it from Trash for 30 days. After that it is deleted for good. A client with cases can't be moved until those cases are in trash."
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="self-start">
          <CardHeader title="Contact" />
          <CardContent className="space-y-5">
            <dl className="space-y-3 text-sm">
              <Detail
                icon={Phone}
                label="Phone"
                value={c.phone}
                href={c.phone ? `tel:${c.phone}` : undefined}
              />
              <Detail
                icon={Mail}
                label="Email"
                value={c.email}
                href={c.email ? `mailto:${c.email}` : undefined}
              />
              <Detail icon={MapPin} label="Address" value={c.address} />
              <Detail
                icon={BellRing}
                label="Updates about their matter"
                value={
                  c.updates.agreed
                    ? `Agreed${c.updates.byName ? `, recorded by ${c.updates.byName}` : ''}${c.updates.at ? ` on ${formatDate(c.updates.at)}` : ''}`
                    : 'Not agreed yet'
                }
              />
            </dl>
            {c.notes ? (
              <div className="border-t border-border pt-4">
                <Eyebrow>Notes</Eyebrow>
                <p className="mt-1.5 text-sm whitespace-pre-wrap">{c.notes}</p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <div className="space-y-6 lg:col-span-2">
          <section aria-labelledby="cases-heading">
            <Card className="overflow-hidden">
              <CardHeader
                id="cases-heading"
                title="Cases"
                description={isAdmin ? undefined : 'Only cases you are assigned to.'}
                action={
                  readOnly ? null : (
                    <Button asChild size="sm">
                      <Link href={`/cases/new?clientId=${id}`}>
                        <Plus aria-hidden /> Add case
                      </Link>
                    </Button>
                  )
                }
              />
              {c.cases.length ? (
                <ListCard className="rounded-none border-0 shadow-none">
                  {c.cases.map((k) => (
                    <CaseRow key={k.id} c={k} showClient={false} />
                  ))}
                </ListCard>
              ) : (
                <CardContent>
                  <EmptyState
                    icon={Briefcase}
                    className="border-0 bg-transparent py-8"
                    title="No cases yet"
                    hint={
                      isAdmin
                        ? 'No cases for this client yet.'
                        : 'No cases for this client that you are assigned to.'
                    }
                  />
                </CardContent>
              )}
            </Card>
          </section>
          <InvoicesSection clientId={id} />
        </div>
      </div>
    </div>
  );
}

function Detail({
  icon: Icon,
  label,
  value,
  href,
}: {
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  label: string;
  value: string | null;
  href?: string;
}) {
  return (
    <div className="flex gap-3">
      <Icon className="mt-0.5 size-4 shrink-0 text-emerald-strong" aria-hidden />
      <div className="min-w-0">
        <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
        <dd className="wrap-break-word">
          {value ? (
            href ? (
              <a href={href} className="text-emerald-strong hover:underline">
                {value}
              </a>
            ) : (
              value
            )
          ) : (
            <span className="text-muted-foreground">Not given</span>
          )}
        </dd>
      </div>
    </div>
  );
}
