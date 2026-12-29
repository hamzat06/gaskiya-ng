'use client';
import {
  EXPORT_KEEP_HOURS,
  type ExportAccess,
  type ExportsResponse,
  type ExportStatus,
  formatDateTime,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileDown } from 'lucide-react';
import { errorText } from '@/components/cases/data';
import { useReadOnly } from '@/components/firm/firm-context';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { SwitchRow } from '@/components/ui/switch-row';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { downloadExport, useExportAccess, useRunExport } from './export-button';

const STATUS: Record<ExportStatus, [string, BadgeTone]> = {
  QUEUED: ['Waiting', 'info'],
  RUNNING: ['Being made', 'info'],
  READY: ['Ready', 'success'],
  FAILED: ['Didn’t work', 'danger'],
  EXPIRED: ['Deleted after 24 hours', 'neutral'],
};

/** Settings → Import and export, for Admins: export everything, the clients setting, your files. */
export function ExportPanel() {
  const qc = useQueryClient();
  const readOnly = useReadOnly();
  const access = useExportAccess();
  const { run, progress, running } = useRunExport();
  const mine = useQuery({
    queryKey: ['exports'],
    queryFn: () => api<ExportsResponse>('/exports'),
  });
  const setting = useMutation({
    mutationFn: (on: boolean) =>
      api<ExportAccess>('/exports/settings', {
        method: 'PUT',
        body: { lawyersExportClients: on },
      }),
    onSuccess: (a) => {
      qc.setQueryData(['export-access'], a);
      toast.success(
        a.lawyersExportClients
          ? 'Lawyers can now export the client list.'
          : 'Only Admins can export the client list now.',
      );
    },
    onError: (e) => toast.error(errorText(e, 'Could not change the setting.')),
  });
  const download = useMutation({
    mutationFn: downloadExport,
    onError: (e) => toast.error(errorText(e, 'Could not download the export.')),
  });

  const files = (mine.data?.exports ?? []).filter((e) => e.status !== 'EXPIRED');
  return (
    <Card className="overflow-hidden">
      <CardHeader
        title="Export to Excel"
        description="Your firm’s data is yours: take a copy whenever you like, even after a subscription ends."
      />
      <CardContent className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm">
            <p className="font-medium">Export everything</p>
            <p className="text-muted-foreground">
              Clients, cases, parties, hearings, notes, the list of documents, invoices, invoice
              items, payments and members, a sheet each, in one file. Document files themselves
              aren’t included.
            </p>
          </div>
          <Button
            className="shrink-0"
            disabled={running}
            onClick={() => void run({ kind: 'EVERYTHING' })}
            aria-live="polite"
          >
            <FileDown aria-hidden />
            {running ? `Exporting ${progress ?? 0}%` : 'Export everything'}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Each list (Clients, Cases, Hearings, Invoices) has its own Export button that exports it
          as filtered. Everyone exports only what they can see. When someone who isn’t an Admin
          exports more than 50 rows, the Admins get an email saying so.
        </p>
      </CardContent>
      {access.data ? (
        <ul className="border-t border-border">
          <SwitchRow
            id="lawyers-export-clients"
            label="Lawyers can export the client list"
            hint="Off: only Admins can. Staff never can."
            checked={access.data.lawyersExportClients}
            disabled={setting.isPending || readOnly}
            onChange={(v) => setting.mutate(v)}
          />
        </ul>
      ) : null}
      <div className="border-t border-border">
        <p className="px-5 pt-4 text-sm font-medium sm:px-6">Your exports</p>
        {files.length ? (
          <ul className="divide-y divide-border">
            {files.map((e) => {
              const [label, tone] = STATUS[e.status];
              const ready = e.status === 'READY' && new Date(e.expiresAt) > new Date();
              return (
                <li
                  key={e.id}
                  className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                >
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium break-all">{e.fileName}</span>
                      <Badge tone={tone}>{label}</Badge>
                    </p>
                    <p className="text-[0.8125rem] text-muted-foreground">
                      {formatDateTime(e.createdAt)}
                      {e.rowCount !== null ? ` · ${e.rowCount.toLocaleString('en-NG')} rows` : ''}
                      {ready ? ` · kept until ${formatDateTime(e.expiresAt)}` : ''}
                    </p>
                    {e.error ? <p className="text-sm text-destructive">{e.error}</p> : null}
                  </div>
                  {ready ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="self-start sm:self-auto"
                      disabled={download.isPending}
                      onClick={() => download.mutate(e.id)}
                    >
                      <Download aria-hidden />
                      Download
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-5 pt-1 pb-4 text-sm text-muted-foreground sm:px-6">
            None in the last {EXPORT_KEEP_HOURS} hours. Files are deleted 24 hours after they’re
            made.
          </p>
        )}
      </div>
    </Card>
  );
}
