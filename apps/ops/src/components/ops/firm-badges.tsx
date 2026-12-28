import type { OpsFirmStatus } from '@gaskiya/shared';
import { Badge } from '@/components/ui/badge';
import { STATUS } from '@/lib/format';

export function StatusBadge({ status }: { status: OpsFirmStatus }) {
  return <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>;
}

export function FoundingBadge() {
  return (
    <Badge tone="outline" className="border-champagne text-[#6b4a07]">
      Founding
    </Badge>
  );
}
