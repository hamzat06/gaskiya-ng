'use client';
import { ExportPanel } from '@/components/exports/export-panel';
import { useFirm } from '@/components/firm/firm-context';
import { ImportPanel } from '@/components/imports/import-panel';
import { Alert } from '@/components/ui/alert';

/** Settings → Import and export (Admins): Excel import, export everything, who may export clients. */
export default function ImportExportPage() {
  const { firm } = useFirm();
  if (firm.membership.role !== 'ADMIN')
    return <Alert>Only Admins can import and export the firm’s data here.</Alert>;
  return (
    <div className="space-y-6">
      <ImportPanel />
      <ExportPanel />
    </div>
  );
}
