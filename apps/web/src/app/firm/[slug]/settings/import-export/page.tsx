'use client';
import { useFirm } from '@/components/firm/firm-context';
import { ImportPanel } from '@/components/imports/import-panel';
import { Alert } from '@/components/ui/alert';

/** Settings → Import and export (Admins): Excel import now; export controls join it in step 6. */
export default function ImportExportPage() {
  const { firm } = useFirm();
  if (firm.membership.role !== 'ADMIN')
    return <Alert>Only Admins can import clients and cases.</Alert>;
  return <ImportPanel />;
}
