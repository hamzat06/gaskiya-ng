import { CASE_STATUS_LABEL, type CaseStatus } from '@gaskiya/shared';
import { cn } from '@/lib/utils';

const TONE: Record<CaseStatus, string> = {
  ACTIVE: 'border-[#a9dcc4] bg-[#eef8f3] text-emerald-strong',
  ADJOURNED: 'border-[#e8d3a8] bg-[#fbf5e8] text-[#7a5410]',
  PENDING: 'border-border bg-muted text-foreground',
  CLOSED: 'border-border bg-white text-muted-foreground',
};

/** Case status: always the word, the colour is only a hint. */
export function StatusBadge({ status, className }: { status: CaseStatus; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium', TONE[status], className)}>
      {CASE_STATUS_LABEL[status]}
    </span>
  );
}
