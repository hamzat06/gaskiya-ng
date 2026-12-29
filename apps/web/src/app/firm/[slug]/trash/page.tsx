'use client';
import {
  formatBytes,
  formatDate,
  TRASH_DAYS,
  type TrashDeleteResult,
  type TrashItem,
  type TrashResponse,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Briefcase, FileText, ReceiptText, RotateCcw, Trash2, User } from 'lucide-react';
import { errorText } from '@/components/cases/data';
import { useFirm, useReadOnly } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';

export default function TrashPage() {
  const { firm } = useFirm();
  const isAdmin = firm.membership.role === 'ADMIN';
  const trash = useQuery({
    queryKey: ['trash'],
    queryFn: () => api<TrashResponse>('/trash'),
    enabled: isAdmin,
  });

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Trash"
        description={`Items stay here for ${TRASH_DAYS} days, then they are deleted for good.`}
      />
      {!isAdmin ? <Alert>Only Admins can see the trash.</Alert> : null}
      {trash.error ? <Alert>{errorText(trash.error, 'Could not load the trash.')}</Alert> : null}
      {trash.isLoading && isAdmin ? <ListSkeleton rows={3} /> : null}
      {trash.data && trash.data.documentBytes + trash.data.caseFileBytes ? (
        <p className="mb-4 text-sm text-muted-foreground">
          Files in Trash use {formatBytes(trash.data.documentBytes + trash.data.caseFileBytes)} of
          your firm’s storage until they are deleted for good.
        </p>
      ) : null}
      {trash.data ? (
        trash.data.cases.length +
          trash.data.clients.length +
          trash.data.documents.length +
          trash.data.invoices.length ===
        0 ? (
          <EmptyState
            icon={Trash2}
            title="Trash is empty"
            hint="Cases, clients, documents and draft invoices moved to trash show up here."
          />
        ) : (
          <div className="space-y-6">
            <Section title="Cases" kind="cases" items={trash.data.cases} />
            <Section
              title="Documents"
              kind="documents"
              items={trash.data.documents}
              bytes={trash.data.documentBytes}
            />
            <Section title="Clients" kind="clients" items={trash.data.clients} />
            {trash.data.invoices.length ? (
              <Section title="Draft invoices" kind="invoices" items={trash.data.invoices} />
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}

type Kind = 'cases' | 'clients' | 'documents' | 'invoices';

/** Everything a permanent delete changes: Trash, storage, and the case's documents. */
const AFTER_DELETE = ['trash', 'storage', 'documents'];

function Section({
  title,
  kind,
  items,
  bytes,
}: {
  title: string;
  kind: Kind;
  items: TrashItem[];
  bytes?: number;
}) {
  const readOnly = useReadOnly();
  const qc = useQueryClient();
  const emptyable = kind === 'documents' && items.length > 0 && !readOnly;
  return (
    <section aria-labelledby={`${kind}-heading`}>
      <Card>
        <CardHeader
          id={`${kind}-heading`}
          title={title}
          description={
            kind === 'cases'
              ? 'Restoring a case also restores its client and documents.'
              : kind === 'documents'
                ? 'A document comes back to its case.'
                : kind === 'invoices'
                  ? 'Only drafts are deleted. Sent invoices are cancelled instead.'
                  : undefined
          }
          action={
            <span className="flex items-center gap-2">
              {emptyable ? (
                <ConfirmDialog
                  trigger={
                    <Button variant="outline" size="sm">
                      <Trash2 aria-hidden className="text-destructive" />
                      Empty Trash
                    </Button>
                  }
                  title={`Delete ${items.length} document${items.length === 1 ? '' : 's'} for good?`}
                  description={`This can’t be undone. Every document in Trash is deleted now and frees ${formatBytes(bytes ?? 0)}. Cases, clients and draft invoices in Trash stay for their ${TRASH_DAYS} days.`}
                  confirmLabel="Delete for good"
                  pendingLabel="Deleting…"
                  destructive
                  onConfirm={async () => {
                    const r = await api<TrashDeleteResult>('/trash/documents', {
                      method: 'DELETE',
                    });
                    await Promise.all(
                      AFTER_DELETE.map((k) => qc.invalidateQueries({ queryKey: [k] })),
                    );
                    toast.success(
                      `${r.documents} document${r.documents === 1 ? '' : 's'} deleted for good`,
                      { description: `${formatBytes(r.bytes)} of storage freed.` },
                    );
                  }}
                />
              ) : null}
              <Badge tone="neutral">{items.length}</Badge>
            </span>
          }
        />
        {items.length ? (
          <ul className="divide-y divide-border">
            {items.map((i) => (
              <Row key={i.id} item={i} kind={kind} />
            ))}
          </ul>
        ) : (
          <p className="px-5 py-4 text-sm text-muted-foreground sm:px-6">
            No {title.toLowerCase()} in trash.
          </p>
        )}
      </Card>
    </section>
  );
}

function Row({ item, kind }: { item: TrashItem; kind: Kind }) {
  const readOnly = useReadOnly();
  const qc = useQueryClient();
  const Icon =
    kind === 'cases'
      ? Briefcase
      : kind === 'documents'
        ? FileText
        : kind === 'invoices'
          ? ReceiptText
          : User;
  const restore = useMutation({
    mutationFn: () => api(`/trash/${kind}/${item.id}/restore`, { method: 'POST' }),
    onSuccess: async () => {
      await Promise.all(
        ['trash', 'cases', 'clients', 'client', 'documents', 'storage', 'invoices'].map((k) =>
          qc.invalidateQueries({ queryKey: [k] }),
        ),
      );
      toast.success(`${item.name} restored`);
    },
  });
  return (
    <li className="flex flex-wrap items-start gap-3 px-5 py-4 sm:flex-nowrap sm:items-center sm:px-6">
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">{item.name}</p>
        {item.detail ? (
          <p className="text-[0.8125rem] text-muted-foreground">{item.detail}</p>
        ) : null}
        <p className="mt-0.5 text-xs text-muted-foreground">
          {item.sizeBytes !== null && (kind === 'documents' || item.sizeBytes > 0)
            ? `${kind === 'cases' ? 'Files: ' : ''}${formatBytes(item.sizeBytes)} · `
            : ''}
          Moved {formatDate(item.deletedAt)}
          {item.deletedByName ? ` by ${item.deletedByName}` : ''} · Deleted for good on{' '}
          {formatDate(item.purgeOn)}
        </p>
        {restore.error ? (
          <p className="mt-1 text-[0.8125rem] text-destructive">
            {errorText(restore.error, 'Could not restore.')}
          </p>
        ) : null}
      </div>
      {readOnly ? null : (
        // Own line on a phone, under the text, so the details keep the row's width.
        <div className="flex w-full flex-wrap gap-2 pl-12 sm:w-auto sm:shrink-0 sm:flex-nowrap sm:pl-0">
          <Button
            variant="outline"
            size="sm"
            disabled={restore.isPending}
            onClick={() => restore.mutate()}
          >
            <RotateCcw aria-hidden />
            {restore.isPending ? 'Restoring…' : 'Restore'}
          </Button>
          {kind === 'documents' ? (
            <ConfirmDialog
              trigger={
                <Button variant="ghost" size="sm" aria-label={`Delete ${item.name} forever`}>
                  <Trash2 aria-hidden className="text-destructive" />
                  Delete forever
                </Button>
              }
              title="Delete this document for good?"
              description={`This can’t be undone. ${item.name} is deleted now and frees ${formatBytes(item.sizeBytes ?? 0)}.`}
              confirmLabel="Delete for good"
              pendingLabel="Deleting…"
              destructive
              onConfirm={async () => {
                await api(`/trash/documents/${item.id}`, { method: 'DELETE' });
                await Promise.all(AFTER_DELETE.map((k) => qc.invalidateQueries({ queryKey: [k] })));
                toast.success(`${item.name} deleted for good`, {
                  description: `${formatBytes(item.sizeBytes ?? 0)} of storage freed.`,
                });
              }}
            />
          ) : null}
        </div>
      )}
    </li>
  );
}
