'use client';
import {
  type ExportAccess,
  type ExportKind,
  type ExportLinkResponse,
  type ExportSummary,
  type ExportsResponse,
} from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { errorText } from '@/components/cases/data';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toaster';
import { api, ApiError } from '@/lib/api';
import { API_URL } from '@/lib/urls';

const WORKING = new Set(['QUEUED', 'RUNNING']);
const NOUN: Record<ExportKind, [string, string]> = {
  CLIENTS: ['client', 'clients'],
  CASES: ['case', 'cases'],
  HEARINGS: ['hearing', 'hearings'],
  INVOICES: ['invoice', 'invoices'],
  EVERYTHING: ['row', 'rows'],
};
/** A failure with words meant for the person (the export's own error, or a time-out). */
class ExportFailed extends Error {}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What this person may export (and the Admin's clients setting). */
export function useExportAccess() {
  return useQuery({
    queryKey: ['export-access'],
    queryFn: () => api<ExportAccess>('/exports/access'),
    staleTime: 60_000,
  });
}

/** Downloads a finished export through a fresh 5-minute link. */
export async function downloadExport(id: string) {
  const { path } = await api<ExportLinkResponse>(`/exports/${id}/link`, { method: 'POST' });
  // The file is sent as an attachment: the page stays where it is.
  window.location.assign(`${API_URL}${path}`);
}

/**
 * Starts an export (or picks up the one already being made), follows it, and downloads it when
 * it's ready. `progress` is 0–100 while it runs, null otherwise.
 */
export function useRunExport() {
  const qc = useQueryClient();
  const [progress, setProgress] = useState<number | null>(null);

  const run = async (body: { kind: ExportKind; filters?: Record<string, string> }) => {
    setProgress(0);
    try {
      let e: ExportSummary;
      try {
        e = await api<ExportSummary>('/exports', { body });
      } catch (err) {
        // One at a time: follow the one already being made.
        if (!(err instanceof ApiError && err.status === 409)) throw err;
        const open = (await api<ExportsResponse>('/exports')).exports.find((x) =>
          WORKING.has(x.status),
        );
        if (!open) throw err;
        e = open;
      }
      const started = Date.now();
      while (WORKING.has(e.status)) {
        setProgress(e.progress);
        if (Date.now() - started > 10 * 60_000)
          throw new ExportFailed('This export is taking a long time. Try again in a few minutes.');
        await wait(1000);
        e = await api<ExportSummary>(`/exports/${e.id}`);
      }
      if (e.status !== 'READY')
        throw new ExportFailed(e.error ?? 'The export didn’t work. Try again.');
      setProgress(100);
      await downloadExport(e.id);
      const [one, many] = NOUN[e.kind];
      const n = e.rowCount ?? 0;
      toast.success(
        e.kind === 'EVERYTHING'
          ? 'Your firm’s data is downloading.'
          : `Exported ${n.toLocaleString('en-NG')} ${n === 1 ? one : many} to Excel.`,
      );
      await qc.invalidateQueries({ queryKey: ['exports'] });
      return e;
    } catch (err) {
      toast.error(
        err instanceof ExportFailed
          ? err.message
          : errorText(err, 'The export didn’t work. Try again.'),
      );
      await qc.invalidateQueries({ queryKey: ['exports'] });
      return null;
    } finally {
      setProgress(null);
    }
  };
  return { run, progress, running: progress !== null };
}

/**
 * "Export" on a list: the rows as the list is filtered, limited to what this person can see.
 * Hidden when their role can't export this list. Works while the firm is read-only.
 */
export function ExportButton({
  kind,
  filters,
}: {
  kind: Exclude<ExportKind, 'EVERYTHING'>;
  /** The list's own query (its page is ignored). */
  filters: URLSearchParams;
}) {
  const access = useExportAccess();
  const { run, progress, running } = useRunExport();
  const allowed =
    access.data?.[kind.toLowerCase() as 'clients' | 'cases' | 'hearings' | 'invoices'];
  if (!allowed) return null;
  const f = Object.fromEntries([...filters].filter(([k, v]) => k !== 'page' && v !== ''));
  return (
    <Button
      variant="outline"
      disabled={running}
      onClick={() => void run({ kind, filters: f })}
      aria-live="polite"
    >
      <Download aria-hidden />
      {running ? `Exporting ${progress ?? 0}%` : 'Export'}
    </Button>
  );
}
