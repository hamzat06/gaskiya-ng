import {
  formatAmount,
  formatDate,
  formatDateTime,
  type OpsFirmStatus,
  PLAN_LABEL,
  type Plan,
} from '@gaskiya/shared';
import type { BadgeTone } from '@/components/ui/badge';

export { formatAmount, formatDate, formatDateTime };

export const STATUS: Record<OpsFirmStatus, { label: string; tone: BadgeTone }> = {
  TRIAL: { label: 'Trial', tone: 'info' },
  ACTIVE: { label: 'Paying', tone: 'success' },
  GRACE: { label: 'Grace (payment failed)', tone: 'warning' },
  EXPIRED: { label: 'Expired', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  CLOSED: { label: 'Closed', tone: 'outline' },
};

export function planText(plan: Plan | null, interval: 'MONTHLY' | 'ANNUAL' | null): string {
  if (!plan) return 'No plan yet';
  return `${PLAN_LABEL[plan]}${interval ? (interval === 'ANNUAL' ? ', yearly' : ', monthly') : ''}`;
}

export function formatBytes(n: number | null): string {
  if (n === null) return 'Unlimited';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/** "₦45,000" for whole naira (dashboard figures), the kobo kept elsewhere. */
export function naira(kobo: number): string {
  return formatAmount(kobo).replace(/\.00$/, '');
}
