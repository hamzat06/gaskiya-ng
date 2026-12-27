import { CASE_STATUS_LABEL, type CaseStatus } from '@gaskiya/shared';
import { Badge, type BadgeTone } from '@/components/ui/badge';

const TONE: Record<CaseStatus, BadgeTone> = {
  ACTIVE: 'success',
  ADJOURNED: 'warning',
  PENDING: 'info',
  CLOSED: 'outline',
};

/** Case status: always the word, the colour is only a hint. */
export function StatusBadge({ status, className }: { status: CaseStatus; className?: string }) {
  return (
    <Badge tone={TONE[status]} className={className}>
      {CASE_STATUS_LABEL[status]}
    </Badge>
  );
}
