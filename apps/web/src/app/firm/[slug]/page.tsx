'use client';
import { useFirm } from '@/components/firm/firm-context';
import { formatDate } from '@/lib/dates';

import type { SubscriptionStatus } from '@gaskiya/shared';

const STATUS: Record<SubscriptionStatus, string> = {
  TRIAL: 'Free trial',
  ACTIVE: 'Active',
  GRACE: 'Payment overdue (grace period)',
  EXPIRED: 'Expired',
  CANCELLED: 'Cancelled',
};

export default function DashboardPage() {
  const { firm, me } = useFirm();
  const first = me.user.fullName.split(' ')[0];
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="font-display text-2xl font-semibold text-evergreen">Welcome, {first}</h1>
        <p className="text-sm text-muted-foreground">{firm.name}</p>
      </header>
      <section className="rounded-lg border bg-white p-5">
        <h2 className="font-semibold">Your subscription</h2>
        <p className="mt-1 text-sm">
          Status: <span className="font-medium">{STATUS[firm.subscriptionStatus]}</span>
        </p>
        {firm.subscriptionStatus === 'TRIAL' ? (
          <p className="mt-1 text-sm text-muted-foreground">
            Trial ends {formatDate(firm.trialEndsAt)}.
          </p>
        ) : null}
      </section>
      <section className="rounded-lg border border-dashed bg-white/60 p-5 text-sm text-muted-foreground">
        Hearings, reminders and documents arrive in the next steps of the build.
      </section>
    </div>
  );
}
