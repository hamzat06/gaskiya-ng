'use client';
import {
  ALLOWED_UPLOADS,
  type CaseDocument,
  type CaseDocumentsResponse,
  DOCUMENT_TYPE_LABEL,
  DocumentType,
  formatBytes,
  formatDate,
  MAX_UPLOAD_BYTES,
  SCAN_STATUS_LABEL,
  UPLOAD_ACCEPT,
} from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Camera,
  Download,
  Eye,
  File as FileIcon,
  FileImage,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Pencil,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { errorText } from '@/components/cases/data';
import { useReadOnly } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Select } from '@/components/ui/select';
import { ListSkeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { ApiError, api, openDocument, uploadForm } from '@/lib/api';
import { cn } from '@/lib/utils';
import { EditDocumentDialog } from './edit-document-dialog';

const EXTS = new Set<string>([...ALLOWED_UPLOADS.map((a) => a.ext), 'jpeg']);
const INLINE = /^(application\/pdf|image\/(jpeg|png)|text\/plain)$/;
/** Files sent at once: quicker than one by one, without choking a slow court-side connection. */
const PARALLEL_UPLOADS = 3;

interface Pending {
  key: string;
  file: File;
  docType: DocumentType | '';
  progress: number;
  status: 'ready' | 'uploading' | 'error';
  error?: string;
}

/** Quick check before sending, so a wrong file fails at once; the API checks again properly. */
function precheck(file: File): string | undefined {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!EXTS.has(ext))
    return 'This kind of file can’t be uploaded. Use PDF, Word, Excel, text or a photo.';
  if (file.size > MAX_UPLOAD_BYTES) return `Files can be up to ${formatBytes(MAX_UPLOAD_BYTES)}.`;
  return undefined;
}

/** A case's documents: upload (drop, pick or photograph), open, download, and (Admins) trash. */
export function CaseDocuments({ caseId }: { caseId: string }) {
  const qc = useQueryClient();
  const readOnly = useReadOnly();
  const q = useQuery({
    queryKey: ['documents', caseId],
    queryFn: () => api<CaseDocumentsResponse>(`/cases/${caseId}/documents`),
    // While a file is being checked for viruses, look again every few seconds.
    refetchInterval: (query) =>
      query.state.data?.documents.some((d) => d.scanStatus === 'PENDING') ? 5000 : false,
  });
  const [pending, setPending] = useState<Pending[]>([]);
  const [dragging, setDragging] = useState(false);
  const pickRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const busy = pending.some((p) => p.status === 'uploading');

  const add = (list: FileList | null) => {
    // Copy first: the FileList is live and empties when the input is reset below.
    const files = [...(list ?? [])];
    if (!files.length) return;
    setPending((prev) => [
      ...prev,
      ...files.map((file) => {
        const error = precheck(file);
        return {
          key: `${file.name}-${file.size}-${Math.random()}`,
          file,
          docType: '' as const,
          progress: 0,
          status: error ? ('error' as const) : ('ready' as const),
          error,
        };
      }),
    ]);
  };
  const update = (key: string, patch: Partial<Pending>) =>
    setPending((prev) => prev.map((p) => (p.key === key ? { ...p, ...patch } : p)));

  const uploadAll = async () => {
    const ready = pending.filter((p) => p.status === 'ready');
    if (ready.some((p) => !p.docType)) {
      for (const p of ready) if (!p.docType) update(p.key, { error: 'Choose a document type' });
      return;
    }
    let done = 0;
    const queue = [...ready];
    for (const p of queue) update(p.key, { status: 'uploading', error: undefined, progress: 0 });
    const send = async (p: Pending) => {
      const form = new FormData();
      form.append('docType', p.docType);
      form.append('file', p.file, p.file.name);
      try {
        await uploadForm(`/cases/${caseId}/documents`, form, (f) => update(p.key, { progress: f }));
        setPending((prev) => prev.filter((x) => x.key !== p.key));
        done++;
      } catch (e) {
        const msg =
          e instanceof ApiError
            ? (e.fields?.file?.[0] ?? e.message)
            : 'Upload failed. Please try again.';
        update(p.key, { status: 'error', error: msg });
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(PARALLEL_UPLOADS, queue.length) }, async () => {
        for (let p = queue.shift(); p; p = queue.shift()) await send(p);
      }),
    );
    await qc.invalidateQueries({ queryKey: ['documents', caseId] });
    await qc.invalidateQueries({ queryKey: ['case', caseId] });
    await qc.invalidateQueries({ queryKey: ['storage'] });
    if (done) toast.success(done === 1 ? 'Document uploaded' : `${done} documents uploaded`);
  };

  const docs = q.data?.documents ?? [];

  return (
    <section id="documents" aria-labelledby="documents-heading" className="scroll-mt-20">
      <Card className="overflow-hidden">
        <CardHeader
          id="documents-heading"
          title="Documents"
          description="Private to people who can see this case. Up to 50 MB each."
          action={docs.length ? <Badge tone="neutral">{docs.length}</Badge> : null}
        />

        {readOnly ? null : (
          <div className="border-b border-border px-5 py-4 sm:px-6">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                add(e.dataTransfer.files);
              }}
              className={cn(
                'flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-5 text-center transition-colors sm:flex-row sm:text-left',
                dragging
                  ? 'border-emerald-strong bg-success-bg/60'
                  : 'border-border-strong bg-muted/30',
              )}
            >
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-card text-emerald-strong shadow-card">
                <Upload className="size-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">
                  <span className="hidden sm:inline">Drop files here, or choose them</span>
                  <span className="sm:hidden">Add a document</span>
                </p>
                <p className="text-[0.8125rem] text-muted-foreground">
                  PDF, Word, Excel, text or photos
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => pickRef.current?.click()}
                >
                  <FolderOpen aria-hidden /> Choose files
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="sm:hidden"
                  onClick={() => cameraRef.current?.click()}
                >
                  <Camera aria-hidden /> Take photo
                </Button>
              </div>
              <input
                ref={pickRef}
                type="file"
                multiple
                accept={UPLOAD_ACCEPT}
                className="sr-only"
                tabIndex={-1}
                aria-label="Choose files to upload"
                onChange={(e) => {
                  add(e.target.files);
                  e.target.value = '';
                }}
              />
              <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                tabIndex={-1}
                aria-label="Take a photo to upload"
                onChange={(e) => {
                  add(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>

            {pending.length ? (
              <div className="mt-4 space-y-3">
                <ul aria-label="Files to upload" className="space-y-2">
                  {pending.map((p) => (
                    <PendingRow
                      key={p.key}
                      p={p}
                      onType={(docType) =>
                        update(p.key, { docType, error: undefined, status: 'ready' })
                      }
                      onRemove={() => setPending((prev) => prev.filter((x) => x.key !== p.key))}
                    />
                  ))}
                </ul>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => setPending([])}
                  >
                    Clear
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || !pending.some((p) => p.status === 'ready')}
                    onClick={uploadAll}
                  >
                    {busy
                      ? 'Uploading…'
                      : `Upload ${pending.filter((p) => p.status === 'ready').length || ''}`.trim()}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        )}

        {q.error ? (
          <div className="p-5">
            <Alert>{errorText(q.error, 'Could not load documents.')}</Alert>
          </div>
        ) : null}
        {q.isLoading ? (
          <div className="p-5">
            <ListSkeleton rows={2} />
          </div>
        ) : null}
        {q.data && !docs.length ? (
          <p className="px-5 py-5 text-sm text-muted-foreground sm:px-6">No documents yet.</p>
        ) : null}
        {docs.length ? (
          <ul aria-label="Case documents" className="divide-y divide-border">
            {docs.map((d) => (
              <DocumentRow key={d.id} d={d} />
            ))}
          </ul>
        ) : null}
      </Card>
    </section>
  );
}

function PendingRow({
  p,
  onType,
  onRemove,
}: {
  p: Pending;
  onType: (t: DocumentType) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const blocked = !!precheck(p.file);
  return (
    <li className="rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-center gap-3">
        <FileGlyph mime={p.file.type} name={p.file.name} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{p.file.name}</p>
          <p className="text-xs text-muted-foreground">{formatBytes(p.file.size)}</p>
        </div>
        {!blocked ? (
          <>
            <label htmlFor={id} className="sr-only">
              Document type for {p.file.name}
            </label>
            <Select
              id={id}
              value={p.docType}
              disabled={p.status === 'uploading'}
              aria-invalid={!!p.error && !p.docType}
              onChange={(e) => onType(e.target.value as DocumentType)}
              className="min-h-9 w-full sm:w-44"
            >
              <option value="">Document type…</option>
              {DocumentType.options.map((t) => (
                <option key={t} value={t}>
                  {DOCUMENT_TYPE_LABEL[t]}
                </option>
              ))}
            </Select>
          </>
        ) : null}
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          disabled={p.status === 'uploading'}
          onClick={onRemove}
          aria-label={`Remove ${p.file.name}`}
        >
          <X aria-hidden />
        </Button>
      </div>
      {p.status === 'uploading' ? (
        <div
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label={`Uploading ${p.file.name}`}
          aria-valuenow={Math.round(p.progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full bg-emerald-strong transition-[width]"
            style={{ width: `${p.progress * 100}%` }}
          />
        </div>
      ) : null}
      {p.error ? <p className="mt-2 text-[0.8125rem] text-destructive">{p.error}</p> : null}
    </li>
  );
}

function DocumentRow({ d }: { d: CaseDocument }) {
  const qc = useQueryClient();
  const [opening, setOpening] = useState<'inline' | 'attachment' | null>(null);
  const go = async (how: 'inline' | 'attachment') => {
    setOpening(how);
    try {
      await openDocument(d.id, how);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not open the document.');
    } finally {
      setOpening(null);
    }
  };
  const canView = INLINE.test(d.mimeType);
  // A file waiting for its virus check, or blocked by it, can't be opened (the API refuses too).
  const closed = d.scanStatus === 'PENDING' || d.scanStatus === 'INFECTED';
  return (
    <li className="flex flex-wrap items-center gap-3 px-5 py-3.5 sm:flex-nowrap sm:px-6">
      <FileGlyph mime={d.mimeType} name={d.fileName} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold" title={d.fileName}>
          {d.fileName}
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-muted-foreground">
          <Badge tone="outline">{DOCUMENT_TYPE_LABEL[d.docType]}</Badge>
          <span>
            {d.scanStatus === 'INFECTED' ? '' : `${formatBytes(d.sizeBytes)} · `}
            {d.uploadedByName} · {formatDate(d.createdAt)}
          </span>
          {d.scanStatus === 'PENDING' ? (
            <Badge tone="info" icon={<ShieldCheck aria-hidden />}>
              {SCAN_STATUS_LABEL.PENDING}…
            </Badge>
          ) : d.scanStatus === 'INFECTED' ? (
            <Badge tone="danger" icon={<ShieldAlert aria-hidden />}>
              {SCAN_STATUS_LABEL.INFECTED}
            </Badge>
          ) : null}
          {d.textStatus === 'NO_TEXT' && d.scanStatus !== 'INFECTED' ? (
            <span title="This file has no readable text (often a scan), so search won’t find words inside it.">
              No text found
            </span>
          ) : null}
        </p>
      </div>
      <div className="flex shrink-0 gap-1">
        {canView && !closed ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={!!opening}
            onClick={() => go('inline')}
            aria-label={`Open ${d.fileName}`}
          >
            <Eye aria-hidden /> <span className="hidden sm:inline">Open</span>
          </Button>
        ) : null}
        {!closed ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={!!opening}
            onClick={() => go('attachment')}
            aria-label={`Download ${d.fileName}`}
          >
            <Download aria-hidden /> <span className="hidden sm:inline">Download</span>
          </Button>
        ) : null}
        {d.canEdit && d.scanStatus !== 'INFECTED' ? (
          <EditDocumentDialog
            doc={d}
            trigger={
              <Button size="icon-sm" variant="ghost" aria-label={`Edit ${d.fileName}`}>
                <Pencil aria-hidden />
              </Button>
            }
          />
        ) : null}
        {d.canTrash ? (
          <ConfirmDialog
            trigger={
              <Button size="icon-sm" variant="ghost" aria-label={`Move ${d.fileName} to trash`}>
                <Trash2 aria-hidden className="text-destructive" />
              </Button>
            }
            title="Move this document to trash?"
            description={`${d.fileName} disappears for everyone. Admins can restore it from Trash for 30 days, then it is deleted for good.`}
            confirmLabel="Move to trash"
            pendingLabel="Moving…"
            destructive
            onConfirm={async () => {
              await api(`/documents/${d.id}`, { method: 'DELETE' });
              await qc.invalidateQueries({ queryKey: ['documents', d.caseId] });
              await qc.invalidateQueries({ queryKey: ['trash'] });
              toast.success('Document moved to trash', {
                description: 'Admins can restore it from Trash for 30 days.',
              });
            }}
          />
        ) : null}
      </div>
    </li>
  );
}

function FileGlyph({ mime, name }: { mime: string; name: string }) {
  const Icon = mime.startsWith('image/')
    ? FileImage
    : /sheet|excel/.test(mime) || name.endsWith('.xlsx')
      ? FileSpreadsheet
      : /pdf|word|text/.test(mime) || /\.(pdf|docx?|txt)$/i.test(name)
        ? FileText
        : FileIcon;
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-10 shrink-0 items-center justify-center rounded-lg',
        mime === 'application/pdf' ? 'bg-danger-bg text-danger-fg' : 'bg-info-bg text-info-fg',
        mime.startsWith('image/') && 'bg-warning-bg text-warning-fg',
        /sheet/.test(mime) && 'bg-success-bg text-success-fg',
      )}
    >
      <Icon className="size-5" />
    </span>
  );
}
