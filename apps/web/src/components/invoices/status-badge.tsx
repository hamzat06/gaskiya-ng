import { INVOICE_STATUS_LABEL, type InvoiceStatus } from '@gaskiya/shared';
import { Badge, type BadgeTone } from '@/components/ui/badge';

const TONE: Record<InvoiceStatus, BadgeTone> = {
  DRAFT: 'neutral',
  SENT: 'info',
  PART_PAID: 'warning',
  PAID: 'success',
  OVERDUE: 'danger',
  CANCELLED: 'outline',
};

/** The invoice's status, always as a word. */
export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  return <Badge tone={TONE[status]}>{INVOICE_STATUS_LABEL[status]}</Badge>;
}
