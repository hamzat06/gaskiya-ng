'use client';
import {
  type OpsFirmDetail,
  type OpsResendResult,
  addDays,
  lagosDateKey,
  OPS_MAX_TRIAL_END_DAYS,
  ROLE_LABEL,
  STORAGE_PACKS,
  formatDateKey,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { FoundingBadge, HealthBadge, StatusBadge } from '@/components/ops/firm-badges';
import { ReasonDialog } from '@/components/ops/reason-dialog';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api, errorText } from '@/lib/api';
import { formatAmount, formatBytes, formatDate, formatDateTime, planText } from '@/lib/format';

/** "23–29 Dec", or "30 Nov – 6 Dec" across a month (Lagos dates). */
function weekText(from: string, to: string): string {
  const f = formatDateKey(from).split(' ');
  const t = formatDateKey(to).split(' ');
  return f[2] === t[2] ? `${f[1]}–${t[1]} ${t[2]}` : `${f[1]} ${f[2]} – ${t[1]} ${t[2]}`;
}

const KIND = {
  NEW_PLAN: 'New plan',
  UPGRADE: 'Upgrade',
  RENEWAL: 'Renewal',
  PACK_NEW: 'Storage pack',
  PACK_RENEWAL: 'Storage pack renewal',
} as const;
const PACK_STATUS = {
  PENDING: 'paying',
  ACTIVE: 'renews',
  NON_RENEWING: 'won’t renew',
  PAST_DUE: 'payment failed',
  ENDED: 'ended',
} as const;
const ALERT_LABEL: Record<string, string> = {
  'billing.double_renewal_stopped': 'A second Paystack renewal was found and stopped',
  'billing.unclear_subscription_owner':
    'A Paystack renewal on a billing email shared with another firm, on no firm’s record: not stopped, check it in Paystack',
  'billing.unclear_subscription_owner_cleared': 'The renewal with no clear owner was resolved',
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-3 py-1.5 text-sm sm:grid-cols-[11rem_1fr]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

export default function FirmPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['firm', id], queryFn: () => api<OpsFirmDetail>(`/firms/${id}`) });
  const f = q.data;
  // "Extend trial" (30 Dec 2026): the new last day, from tomorrow to 60 days from today.
  const today = lagosDateKey();
  const latest = addDays(today, OPS_MAX_TRIAL_END_DAYS);
  const [endsOn, setEndsOn] = useState('');
  const [email, setEmail] = useState('');
  const [resent, setResent] = useState<OpsResendResult | null>(null);
  const saved = (next: OpsFirmDetail) => {
    qc.setQueryData(['firm', id], next);
    void qc.invalidateQueries({ queryKey: ['firms'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const founding = useMutation({
    mutationFn: ({ on, reason }: { on: boolean; reason: string }) =>
      api<OpsFirmDetail>(`/firms/${id}/founding`, { method: 'PUT', body: { on, reason } }),
    onSuccess: (next) => {
      saved(next);
      toast.success(next.founding ? 'Marked as a founding firm' : 'No longer a founding firm');
    },
  });
  const extend = useMutation({
    mutationFn: (reason: string) =>
      api<OpsFirmDetail>(`/firms/${id}/extend-trial`, { body: { endsOn, reason } }),
    onSuccess: (next) => {
      saved(next);
      toast.success(`Trial now ends ${formatDate(next.trialEndsAt)}`);
    },
  });
  const resend = useMutation({
    mutationFn: (reason: string) =>
      api<OpsResendResult>(`/firms/${id}/resend`, { body: { email, reason } }),
    onSuccess: (r) => {
      setResent(r);
      setEmail('');
    },
  });

  if (q.error) return <Alert>{errorText(q.error, 'Could not load this firm.')}</Alert>;
  if (!f) return <ListSkeleton rows={6} />;

  return (
    <>
      <PageHeader
        back={{ href: '/firms', label: 'Firms' }}
        title={f.name}
        meta={
          <span className="flex flex-wrap gap-1.5">
            <StatusBadge status={f.status} />
            <HealthBadge health={f.health.status} />
            {f.founding ? <FoundingBadge /> : null}
          </span>
        }
        description={`${f.slug}.gaskiya.ng · ${f.signupType === 'SOLO' ? 'Just me' : 'Firm'} sign-up · created ${formatDate(f.createdAt)}`}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader title="Overview" />
            <CardContent>
              <dl>
                <Row label="Plan">{planText(f.plan, f.interval)}</Row>
                {f.status === 'TRIAL' || f.canExtendTrial ? (
                  <Row label="Trial ends">{formatDate(f.trialEndsAt)}</Row>
                ) : null}
                <Row label="Seats">
                  {f.seats.used} used of {f.seats.limit ?? 'unlimited'} (members and pending
                  invites)
                </Row>
                <Row label="Storage">
                  {formatBytes(f.storage.usedBytes)} of {formatBytes(f.storage.limitBytes)}
                </Row>
                {f.storagePacks.length ? (
                  <Row label="Storage packs">
                    <ul className="space-y-0.5">
                      {f.storagePacks.map((p, i) => (
                        <li key={i}>
                          {STORAGE_PACKS[p.size].label},{' '}
                          {p.interval === 'ANNUAL' ? 'yearly' : 'monthly'} · {PACK_STATUS[p.status]}
                          {p.paidUntil && p.status !== 'ENDED'
                            ? ` · paid until ${formatDate(p.paidUntil)}`
                            : ''}
                          {p.graceUntil ? ` · in grace until ${formatDate(p.graceUntil)}` : ''}
                          {p.counts ? '' : ' · not counted'}
                        </li>
                      ))}
                    </ul>
                  </Row>
                ) : null}
                <Row label="Last work">
                  {f.health.lastWorkAt ? formatDateTime(f.health.lastWorkAt) : 'None yet'}
                </Row>
                <Row label="Last seen">
                  {f.lastActivityAt ? formatDateTime(f.lastActivityAt) : 'None yet'}
                  <span className="text-muted-foreground"> (sign-ins included)</span>
                </Row>
                <Row label="Firm email">{f.firmEmail}</Row>
                {f.founding && f.foundingMarkedAt ? (
                  <Row label="Founding since">{formatDate(f.foundingMarkedAt)}</Row>
                ) : null}
                {f.founding ? (
                  <>
                    <Row label="Founding discount">
                      {f.foundingTier === 'QUARTER'
                        ? '25% off (for as long as they stay subscribed)'
                        : '50% off (first 12 months)'}
                    </Row>
                    <Row label="Discount started">
                      {f.foundingDiscountStartedAt
                        ? formatDate(f.foundingDiscountStartedAt)
                        : 'Not yet: starts with its first payment'}
                    </Row>
                    <Row label="Steps down to 25%">
                      {f.foundingStepDownAt
                        ? formatDate(f.foundingStepDownAt)
                        : '12 months after that'}
                    </Row>
                  </>
                ) : null}
                {f.closedAt ? <Row label="Closed">{formatDate(f.closedAt)}</Row> : null}
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader
              title="Health"
              description="Work is members adding or changing cases, clients, hearings, notes, documents or invoices. Sign-ins are counted apart. Hearings: outcomes recorded. Cases: cases added."
            />
            <CardContent className="space-y-4">
              {f.health.signingInNoWork ? (
                <Alert tone="warning">
                  <strong>Signing in, no work.</strong> This paying firm’s members signed in during
                  the last 14 days but recorded no work.
                </Alert>
              ) : null}
              <p className="text-sm">
                {f.health.status === 'HEALTHY'
                  ? 'Healthy: work recorded in the last 7 days.'
                  : f.health.status === 'QUIET'
                    ? 'Quiet: no work in the last 7 days.'
                    : f.health.status === 'AT_RISK'
                      ? f.status === 'GRACE'
                        ? 'At risk: in grace after a failed payment.'
                        : 'At risk: paying, with no work in the last 14 days.'
                      : 'No health shown: the firm isn’t open.'}
              </p>
              <DataTable
                bare
                alwaysTable
                caption="The last 8 weeks, newest first"
                columns={[
                  {
                    key: 'week',
                    header: 'Week',
                    cell: (w) => (
                      <span className="whitespace-nowrap">
                        {w === f.weeks[0] ? (
                          <>
                            Last 7 days
                            <span className="block text-[0.75rem] text-muted-foreground">
                              {weekText(w.from, w.to)}
                            </span>
                          </>
                        ) : (
                          weekText(w.from, w.to)
                        )}
                      </span>
                    ),
                  },
                  {
                    key: 'hearings',
                    header: 'Hearings',
                    align: 'right',
                    cell: (w) => w.hearings,
                  },
                  { key: 'cases', header: 'Cases', align: 'right', cell: (w) => w.cases },
                  { key: 'work', header: 'Work', align: 'right', cell: (w) => w.work },
                  { key: 'signIns', header: 'Sign-ins', align: 'right', cell: (w) => w.signIns },
                ]}
                rows={f.weeks}
                rowKey={(w) => w.to}
                maxHeightClass=""
                empty={null}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader title="Members" description="Counts only." />
            <CardContent>
              <table className="w-full text-left text-sm">
                <thead className="text-[0.75rem] text-muted-foreground">
                  <tr>
                    <th scope="col" className="pb-2 font-semibold">
                      Role
                    </th>
                    <th scope="col" className="pb-2 font-semibold">
                      Active
                    </th>
                    <th scope="col" className="pb-2 font-semibold">
                      Deactivated
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {f.members.map((m) => (
                    <tr key={m.role}>
                      <td className="py-2">{ROLE_LABEL[m.role]}</td>
                      <td className="py-2">{m.active}</td>
                      <td className="py-2">{m.deactivated}</td>
                    </tr>
                  ))}
                  <tr>
                    <td className="py-2">Pending invites</td>
                    <td className="py-2">{f.pendingInvites}</td>
                    <td className="py-2" />
                  </tr>
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader title="Subscription and payments" />
            <CardContent className="space-y-4">
              {f.subscription ? (
                <dl>
                  <Row label="Subscription">
                    {planText(f.subscription.plan, f.subscription.interval)} ·{' '}
                    {f.subscription.status.toLowerCase()}
                  </Row>
                  {f.subscription.currentPeriodEnd ? (
                    <Row label={f.subscription.cancelAtPeriodEnd ? 'Ends' : 'Renews'}>
                      {formatDate(f.subscription.currentPeriodEnd)}
                    </Row>
                  ) : null}
                  {f.subscription.graceUntil ? (
                    <Row label="Grace until">{formatDate(f.subscription.graceUntil)}</Row>
                  ) : null}
                  {f.subscription.pendingPlan ? (
                    <Row label="Changing to">
                      {planText(f.subscription.pendingPlan, null)} at renewal
                    </Row>
                  ) : null}
                  {f.subscription.renewalSwitchInProgress ? (
                    <Row label="Renewal move">
                      <Badge tone="warning">In progress</Badge>
                    </Row>
                  ) : null}
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground">No paid subscription yet.</p>
              )}
              <DataTable
                bare
                caption="Payments"
                columns={[
                  {
                    key: 'paid',
                    header: 'Paid',
                    sortable: true,
                    firstDir: 'desc',
                    dirLabels: { asc: 'oldest first', desc: 'newest first' },
                    sortValue: (p) => p.paidAt,
                    cell: (p) => <span className="whitespace-nowrap">{formatDate(p.paidAt)}</span>,
                  },
                  { key: 'kind', header: 'Kind', cell: (p) => KIND[p.kind] },
                  {
                    key: 'plan',
                    header: 'Plan',
                    cell: (p) => (
                      <span className="whitespace-nowrap">
                        {p.packSize
                          ? `${STORAGE_PACKS[p.packSize].label}, ${p.interval === 'ANNUAL' ? 'yearly' : 'monthly'}`
                          : planText(p.plan, p.interval)}
                      </span>
                    ),
                  },
                  {
                    key: 'amount',
                    header: 'Amount',
                    align: 'right',
                    sortable: true,
                    sortValue: (p) => p.amountKobo,
                    cell: (p) => formatAmount(p.amountKobo),
                  },
                  {
                    key: 'ref',
                    header: 'Paystack reference',
                    className: 'font-mono text-[0.75rem] break-all',
                    cell: (p) => p.reference ?? '–',
                  },
                ]}
                rows={f.payments}
                rowKey={(p) => `${p.paidAt}:${p.reference ?? ''}`}
                defaultSort={{ key: 'paid', dir: 'desc' }}
                maxHeightClass="max-h-96"
                empty={<p className="text-sm text-muted-foreground">No payments yet.</p>}
              />
              {f.failedCheckouts.length ? (
                <div>
                  <h3 className="text-sm font-semibold">Failed checkouts</h3>
                  <ul className="mt-1 space-y-1 text-sm">
                    {f.failedCheckouts.map((c, i) => (
                      <li key={i}>
                        {formatDateTime(c.createdAt)} · {planText(c.plan, null)} ·{' '}
                        {formatAmount(c.amountKobo)}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader title="Renewal-guard alerts" />
            <CardContent>
              {f.guardAlerts.length ? (
                <ul className="space-y-1.5 text-sm">
                  {f.guardAlerts.map((a, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-2">
                      <Badge tone="warning">Alert</Badge>
                      {ALERT_LABEL[a.action] ?? a.action} · {formatDateTime(a.at)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">None.</p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Actions" description="Each asks why and is recorded in Activity." />
            <CardContent className="space-y-5">
              <div>
                <h3 className="text-sm font-semibold">Founding firm</h3>
                <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                  50% off for 12 months from the first payment at the founding price, then 25% off
                  while the subscription stays active. At most 10 firms.
                </p>
                <ReasonDialog
                  title={f.founding ? `Unmark ${f.name}?` : `Mark ${f.name} as a founding firm?`}
                  description={
                    f.founding
                      ? 'A paid plan renews at full price from its next billing date.'
                      : 'A paid plan renews at 50% off from its next billing date; 12 months later, at 25% off.'
                  }
                  confirmLabel={f.founding ? 'Unmark' : 'Mark as founding'}
                  destructive={f.founding}
                  onConfirm={(reason) => founding.mutateAsync({ on: !f.founding, reason })}
                  trigger={
                    <Button variant="outline" className="mt-2 w-full">
                      {f.founding ? 'Unmark founding firm' : 'Mark as founding firm'}
                    </Button>
                  }
                />
              </div>
              <div>
                <h3 className="text-sm font-semibold">Extend the trial</h3>
                <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                  {f.canExtendTrial
                    ? `Pick the trial's new last day, up to ${OPS_MAX_TRIAL_END_DAYS} days from today. The firm's Admins get an email.`
                    : 'Only for a firm on its trial, or expired without ever paying.'}
                </p>
                <ReasonDialog
                  title="Extend the trial"
                  description={`Now ends ${formatDate(f.trialEndsAt)}.`}
                  confirmLabel="Extend"
                  onConfirm={(reason) => extend.mutateAsync(reason)}
                  trigger={
                    <Button variant="outline" className="mt-2 w-full" disabled={!f.canExtendTrial}>
                      Extend the trial
                    </Button>
                  }
                >
                  <Field
                    id="endsOn"
                    label="New last day of the trial"
                    hint={`From ${formatDateKey(addDays(today, 1))} to ${formatDateKey(latest)}.`}
                  >
                    <Input
                      id="endsOn"
                      type="date"
                      min={addDays(today, 1)}
                      max={latest}
                      value={endsOn}
                      onChange={(e) => setEndsOn(e.target.value)}
                    />
                  </Field>
                </ReasonDialog>
              </div>
              <div>
                <h3 className="text-sm font-semibold">Resend an email</h3>
                <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                  Type the address from the support conversation. A member’s verification code, or a
                  pending invite to this firm, goes again.
                </p>
                {resent ? (
                  <Alert tone={resent.sent === 'nothing' ? 'info' : 'success'} className="mt-2">
                    {resent.sent === 'verification'
                      ? `Verification code sent to ${resent.masked}.`
                      : resent.sent === 'invite'
                        ? `Invite resent to ${resent.masked}.`
                        : `Nothing to resend for ${resent.masked} at this firm.`}
                  </Alert>
                ) : null}
                <ReasonDialog
                  title="Resend a verification or invite email"
                  confirmLabel="Resend"
                  onConfirm={(reason) => resend.mutateAsync(reason)}
                  trigger={
                    <Button variant="outline" className="mt-2 w-full">
                      Resend an email
                    </Button>
                  }
                >
                  <Field id="resend-email" label="Email address">
                    <Input
                      id="resend-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </Field>
                </ReasonDialog>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
