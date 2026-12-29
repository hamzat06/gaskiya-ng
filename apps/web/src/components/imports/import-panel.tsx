'use client';
import {
  formatDateTime,
  IMPORT_MAX_BYTES,
  IMPORT_UNDO_DAYS,
  type ImportStatus,
  type ImportSummary,
  type ImportsResponse,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { errorText } from '@/components/cases/data';
import { useReadOnly } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ListSkeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api, ApiError, uploadForm } from '@/lib/api';
import { downloadFile } from '@/lib/download';
import { cn } from '@/lib/utils';
import { ImportPreview, listCounts } from './import-preview';

const OPEN: ImportStatus[] = ['CHECKING', 'READY', 'IMPORTING'];
const WORKING: ImportStatus[] = ['CHECKING', 'IMPORTING'];
const PAST_SHOWN = 5;

const STATUS: Record<ImportStatus, [string, BadgeTone]> = {
  CHECKING: ['Checking', 'info'],
  READY: ['Waiting for you', 'warning'],
  IMPORTING: ['Importing', 'info'],
  DONE: ['Imported', 'success'],
  FAILED: ['Not imported', 'danger'],
  CANCELLED: ['Cancelled', 'neutral'],
  EXPIRED: ['Not confirmed in time', 'neutral'],
  UNDONE: ['Undone', 'neutral'],
};

const savedText = (i: ImportSummary) => {
  const s = i.counts?.saved;
  return s
    ? listCounts([
        [s.clients, 'client'],
        [s.cases, 'case'],
        [s.parties, 'party', 'parties'],
        [s.hearings, 'hearing'],
      ])
    : '';
};

/** Settings → Import and export: bring clients and cases in from the Excel template (Admins). */
export function ImportPanel() {
  const qc = useQueryClient();
  const readOnly = useReadOnly();
  const list = useQuery({
    queryKey: ['imports'],
    queryFn: () => api<ImportsResponse>('/imports'),
    // Follow a check or a save while it runs.
    refetchInterval: (q) =>
      q.state.data?.imports.some((i) => WORKING.includes(i.status)) ? 1500 : false,
  });
  // The import started on this page: its result is shown at the top when it finishes.
  const [watching, setWatching] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  // The latest few; the rest on request.
  const [allPast, setAllPast] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const template = useMutation({
    mutationFn: () => downloadFile('/imports/template', 'Gaskiya import template.xlsx'),
    onError: (e) => toast.error(errorText(e, 'Could not download the template.')),
  });

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    if (!/\.xlsx$/i.test(file.name))
      return setError('Upload the template as an Excel workbook (.xlsx).');
    if (file.size > IMPORT_MAX_BYTES)
      return setError('This file is larger than 5 MB. Split it into smaller files.');
    const form = new FormData();
    form.append('file', file, file.name);
    setProgress(0);
    try {
      const imp = await uploadForm<ImportSummary>('/imports', form, setProgress);
      setWatching(imp.id);
      await qc.invalidateQueries({ queryKey: ['imports'] });
    } catch (e) {
      setError(
        e instanceof ApiError ? (e.fields?.file?.[0] ?? e.message) : 'Upload failed. Try again.',
      );
    } finally {
      setProgress(null);
      if (input.current) input.current.value = '';
    }
  };

  const undo = useMutation({
    mutationFn: (id: string) => api<ImportSummary>(`/imports/${id}/undo`, { method: 'POST' }),
    onSuccess: async () => {
      toast.success('Import undone. Its cases and clients are in Trash.');
      await qc.invalidateQueries({ queryKey: ['imports'] });
    },
  });

  if (list.error) return <Alert>{errorText(list.error, 'Could not load imports.')}</Alert>;
  if (!list.data) return <ListSkeleton rows={3} />;
  const imports = list.data.imports;
  const open = imports.find((i) => OPEN.includes(i.status));
  const watched = imports.find((i) => i.id === watching && !OPEN.includes(i.status));
  const past = imports.filter((i) => !OPEN.includes(i.status));

  return (
    <div className="space-y-6">
      {watched ? <Outcome imp={watched} onClose={() => setWatching(null)} /> : null}

      {open?.status === 'READY' ? (
        <ImportPreview imp={open} onCancelled={() => setWatching(null)} />
      ) : open ? (
        <Working imp={open} />
      ) : (
        <Card>
          <CardHeader
            title="Import clients and cases"
            description="From Excel, with each case’s parties and next hearing. You check every row before anything is saved."
          />
          <CardContent className="space-y-5">
            <ol className="grid gap-4 text-sm sm:grid-cols-3">
              {[
                [
                  'Download the template',
                  'It lists your courts, members and the words each column takes.',
                ],
                [
                  'Fill it in',
                  'One row per client and per case. Read the Instructions sheet first.',
                ],
                [
                  'Upload and check',
                  'See what each row becomes, answer any questions, then confirm.',
                ],
              ].map(([t, d], i) => (
                <li key={t} className="flex gap-3">
                  <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-emerald-strong/10 text-[0.8125rem] font-semibold text-emerald-strong">
                    {i + 1}
                  </span>
                  <span>
                    <span className="block font-medium">{t}</span>
                    <span className="text-muted-foreground">{d}</span>
                  </span>
                </li>
              ))}
            </ol>
            <Button
              variant="outline"
              disabled={template.isPending}
              onClick={() => template.mutate()}
            >
              <Download aria-hidden />
              {template.isPending ? 'Preparing…' : 'Download the template'}
            </Button>

            {readOnly ? (
              <Alert tone="info">
                Your firm’s subscription has ended, so imports are off until it’s renewed. You can
                still export your data.
              </Alert>
            ) : (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  void upload(e.dataTransfer.files[0]);
                }}
                className={cn(
                  'flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-5 text-center transition-colors sm:flex-row sm:text-left',
                  dragging
                    ? 'border-emerald-strong bg-success-bg/60'
                    : 'border-border-strong bg-muted/30',
                )}
              >
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-card text-emerald-strong shadow-card">
                  <FileSpreadsheet className="size-5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">Upload the filled-in template</p>
                  <p className="text-[0.8125rem] text-muted-foreground">
                    .xlsx, up to 5 MB and 5,000 rows a sheet. Drop it here or choose it.
                  </p>
                </div>
                <input
                  ref={input}
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="sr-only"
                  id="import-file"
                  onChange={(e) => void upload(e.target.files?.[0])}
                />
                <Button asChild disabled={progress !== null}>
                  <label
                    htmlFor="import-file"
                    aria-disabled={progress !== null}
                    className={cn(
                      'cursor-pointer',
                      progress !== null && 'pointer-events-none opacity-60',
                    )}
                  >
                    <Upload aria-hidden />
                    {progress !== null ? `Uploading ${Math.round(progress * 100)}%` : 'Choose file'}
                  </label>
                </Button>
              </div>
            )}
            {error ? <Alert>{error}</Alert> : null}
          </CardContent>
        </Card>
      )}

      <Card className="overflow-hidden">
        <CardHeader
          title="Past imports"
          description={`Undo an import for ${IMPORT_UNDO_DAYS} days after it finishes.`}
        />
        {past.length ? (
          <ul className="divide-y divide-border">
            {(allPast ? past : past.slice(0, PAST_SHOWN)).map((i) => (
              <PastImport
                key={i.id}
                imp={i}
                canUndo={!readOnly}
                onUndo={() => undo.mutateAsync(i.id)}
              />
            ))}
            {!allPast && past.length > PAST_SHOWN ? (
              <li className="px-5 py-2 sm:px-6">
                <Button variant="link" onClick={() => setAllPast(true)}>
                  Show {past.length - PAST_SHOWN} more
                </Button>
              </li>
            ) : null}
          </ul>
        ) : (
          <p className="px-5 py-4 text-sm text-muted-foreground sm:px-6">No imports yet.</p>
        )}
      </Card>
    </div>
  );
}

/** Checking the file, or saving it: a progress bar that moves on its own. */
function Working({ imp }: { imp: ImportSummary }) {
  const qc = useQueryClient();
  const checking = imp.status === 'CHECKING';
  const cancel = useMutation({
    mutationFn: () => api(`/imports/${imp.id}/cancel`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['imports'] }),
    onError: (e) => toast.error(errorText(e, 'Could not cancel the import.')),
  });
  return (
    <Card>
      <CardHeader
        title={checking ? `Checking ${imp.fileName}` : `Importing ${imp.fileName}`}
        description={
          checking
            ? 'Reading every row and comparing it with your clients, cases and courts.'
            : 'Saving everything in one go. You can leave this page: we’ll email you when it’s done.'
        }
      />
      <CardContent className="space-y-3">
        <div
          role="progressbar"
          aria-label={checking ? 'Checking the file' : 'Importing'}
          aria-valuenow={imp.progress}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-2.5 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-emerald-strong transition-[width] duration-500"
            style={{ width: `${Math.max(imp.progress, 3)}%` }}
          />
        </div>
        <p className="flex justify-between text-sm text-muted-foreground" aria-live="polite">
          <span>{imp.stage ?? 'Starting…'}</span>
          <span className="tabular-nums">{imp.progress}%</span>
        </p>
        {checking ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            Cancel
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** How the import started on this page ended. */
function Outcome({ imp, onClose }: { imp: ImportSummary; onClose: () => void }) {
  if (imp.status === 'DONE')
    return (
      <Alert tone="success" className="flex flex-wrap items-center justify-between gap-2">
        <span>
          Imported {savedText(imp)}.{' '}
          <Link href="/cases" className="font-medium underline">
            Go to cases
          </Link>
        </span>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </Alert>
    );
  if (imp.status === 'FAILED')
    return (
      <Alert className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {imp.fileName}: {imp.error ?? 'Nothing was imported. Upload it again.'}
        </span>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </Alert>
    );
  return null;
}

function PastImport({
  imp: i,
  canUndo,
  onUndo,
}: {
  imp: ImportSummary;
  canUndo: boolean;
  onUndo: () => Promise<unknown>;
}) {
  const [label, tone] = STATUS[i.status];
  const undoable =
    canUndo && i.status === 'DONE' && i.undoUntil && new Date(i.undoUntil) > new Date();
  const saved = i.counts?.saved;
  return (
    <li className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-start sm:justify-between sm:px-6">
      <div className="min-w-0 space-y-0.5">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium break-all">{i.fileName}</span>
          <Badge tone={tone}>{label}</Badge>
        </p>
        <p className="text-[0.8125rem] text-muted-foreground">
          {i.createdByName} · {formatDateTime(i.createdAt)}
        </p>
        {i.status === 'DONE' || i.status === 'UNDONE' ? (
          <p className="text-sm">
            {i.status === 'UNDONE'
              ? `Undone by ${i.undoneByName ?? 'an Admin'}${i.undoneAt ? `, ${formatDateTime(i.undoneAt)}` : ''}. It had added ${savedText(i) || 'nothing'}.`
              : `Added ${savedText(i) || 'nothing'}.`}
          </p>
        ) : null}
        {i.error ? <p className="text-sm text-destructive">{i.error}</p> : null}
        {undoable ? (
          <p className="text-[0.8125rem] text-muted-foreground">
            Can be undone until {formatDateTime(i.undoUntil!)}
          </p>
        ) : null}
      </div>
      {undoable && saved ? (
        <ConfirmDialog
          trigger={
            <Button size="sm" variant="destructive-outline" className="self-start">
              Undo this import
            </Button>
          }
          title="Undo this import?"
          description={`Its ${listCounts([
            [saved.cases, 'case'],
            [saved.clients, 'client'],
          ])} move to Trash, with their parties and hearings. They can be restored from Trash for 30 days. A client who now has other cases stays.`}
          confirmLabel="Undo import"
          pendingLabel="Undoing…"
          destructive
          onConfirm={onUndo}
        >
          <p className="text-sm text-muted-foreground">
            While these cases are in Trash, their suit numbers stay taken. To bring them back,
            restore them from Trash rather than importing the file again.
          </p>
        </ConfirmDialog>
      ) : null}
    </li>
  );
}
