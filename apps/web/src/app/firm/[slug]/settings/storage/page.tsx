'use client';
import { DOCUMENT_TYPE_LABEL, formatBytes, type StorageUsage } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { errorText } from '@/components/cases/data';
import { StoragePacks } from '@/components/billing/storage-packs';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

/** Settings → Storage (Admins): how much of the plan's storage the firm's documents use. */
export default function StoragePage() {
  const { firm } = useFirm();
  const isAdmin = firm.membership.role === 'ADMIN';
  const usage = useQuery({
    queryKey: ['storage'],
    queryFn: () => api<StorageUsage>('/storage'),
    enabled: isAdmin,
  });
  if (!isAdmin) return <Alert>Only Admins can see storage use.</Alert>;
  if (usage.error) return <Alert>{errorText(usage.error, 'Could not load storage use.')}</Alert>;
  const u = usage.data;
  if (!u) return <ListSkeleton rows={3} />;

  const share = u.limitBytes ? Math.min(1, u.usedBytes / u.limitBytes) : 0;
  const tone =
    share >= 0.9 ? 'bg-destructive' : share >= 0.75 ? 'bg-champagne' : 'bg-emerald-strong';
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Document storage"
          description="Every file uploaded to a case, including files in Trash."
        />
        <CardContent className="space-y-4">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-display text-3xl font-semibold text-evergreen">
              {formatBytes(u.usedBytes)}
            </span>
            <span className="text-sm text-muted-foreground">
              {u.limitBytes
                ? `of ${formatBytes(u.limitBytes)} used`
                : 'used · no limit on your plan'}
            </span>
          </p>
          {u.limitBytes ? (
            <div
              role="progressbar"
              aria-label="Storage used"
              aria-valuenow={Math.round(share * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuetext={`${Math.round(share * 100)} percent used`}
              className="h-2.5 overflow-hidden rounded-full bg-muted"
            >
              <div
                className={cn('h-full rounded-full', tone)}
                style={{ width: `${Math.max(share * 100, u.usedBytes ? 1 : 0)}%` }}
              />
            </div>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {u.documents} document{u.documents === 1 ? '' : 's'}
            {u.trashBytes ? (
              <>
                {' · '}
                {formatBytes(u.trashBytes)} in{' '}
                <Link href="/trash" className="font-medium text-emerald-strong hover:underline">
                  Trash
                </Link>
                , freed when it is deleted for good (Delete forever or Empty Trash there)
              </>
            ) : null}
          </p>
          {share >= 0.9 ? (
            <Alert>
              {share >= 1
                ? 'Your firm’s storage is full: nobody can upload documents.'
                : 'Your firm is close to its storage limit.'}{' '}
              Free space by deleting documents for good in{' '}
              <Link href="/trash" className="font-medium underline">
                Trash
              </Link>{' '}
              (documents in Trash still count), add a storage pack below, or{' '}
              <Link href="/settings/billing" className="font-medium underline">
                move to a bigger plan
              </Link>
              .
            </Alert>
          ) : null}
          {u.limitBytes ? (
            <p className="text-[0.8125rem] text-muted-foreground">
              Admins get an email when the firm reaches 80% and 95% of its storage.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <StoragePacks />

      {u.byType.length ? (
        <Card>
          <CardHeader title="By document type" />
          <ul className="divide-y divide-border">
            {u.byType.map((t) => (
              <li key={t.docType} className="flex items-center gap-4 px-5 py-3 text-sm sm:px-6">
                <span className="w-32 shrink-0 font-medium">{DOCUMENT_TYPE_LABEL[t.docType]}</span>
                <span
                  className="hidden h-1.5 flex-1 overflow-hidden rounded-full bg-muted sm:block"
                  aria-hidden
                >
                  <span
                    className="block h-full rounded-full bg-emerald-strong/70"
                    style={{ width: `${u.usedBytes ? (t.bytes / u.usedBytes) * 100 : 0}%` }}
                  />
                </span>
                <span className="ml-auto text-muted-foreground tabular-nums sm:ml-0">
                  {formatBytes(t.bytes)} · {t.count} file{t.count === 1 ? '' : 's'}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
