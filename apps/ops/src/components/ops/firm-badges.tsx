import { OPS_HEALTH_LABEL, type OpsFirmStatus, type OpsHealth } from '@gaskiya/shared';
import { Badge, type BadgeTone } from '@/components/ui/badge';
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

const HEALTH_TONE: Record<OpsHealth, BadgeTone> = {
  HEALTHY: 'success',
  QUIET: 'warning',
  AT_RISK: 'danger',
};

/** Health in a word; a firm that isn't open has none (its status says why). */
export function HealthBadge({ health }: { health: OpsHealth | null }) {
  if (!health)
    return (
      <span className="text-muted-foreground">
        <span aria-hidden>–</span>
        <span className="sr-only">Not open</span>
      </span>
    );
  return <Badge tone={HEALTH_TONE[health]}>{OPS_HEALTH_LABEL[health]}</Badge>;
}
