'use client';
import {
  type OpsFirmDetail,
  type OpsResendResult,
  OPS_MAX_TRIAL_EXTENSION_DAYS,
  ROLE_LABEL,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { FoundingBadge, StatusBadge } from '@/components/ops/firm-badges';
import { ReasonDialog } from '@/components/ops/reason-dialog';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api, errorText } from '@/lib/api';
import { formatAmount, formatBytes, formatDate, formatDateTime, planText } from '@/lib/format';

const KIND = { NEW_PLAN: 'New plan', UPGRADE: 'Upgrade', RENEWAL: 'Renewal' } as const;
const ALERT_LABEL: Record<string, string> = {
  'billing.double_renewal_stopped': 'A second Paystack renewal was found and stopped',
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
  const [days, setDays] = useState('7');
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
      api<OpsFirmDetail>(`/firms/${id}/extend-trial`, { body: { days: Number(days), reason } }),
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
            {f.founding ? <FoundingBadge /> : null}
          </span>
        }
        description={`${f.slug}.gaskiya.ng · ${f.signupType === 'SOLO' ? 'Just me' : 'Firm'} sign-up · created ${formatDate(f.createdAt)}`}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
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
                <Row label="Last activity">
                  {f.lastActivityAt ? formatDateTime(f.lastActivityAt) : 'None yet'}
                </Row>
                <Row label="Firm email">{f.firmEmail}</Row>
                {f.founding && f.foundingMarkedAt ? (
                  <Row label="Founding since">{formatDate(f.foundingMarkedAt)}</Row>
                ) : null}
                {f.closedAt ? <Row label="Closed">{formatDate(f.closedAt)}</Row> : null}
              </dl>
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
              {f.payments.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-[0.75rem] text-muted-foreground">
                      <tr>
                        {['Paid', 'Kind', 'Plan', 'Amount', 'Paystack reference'].map((h) => (
                          <th
                            key={h}
                            scope="col"
                            className="pb-2 pr-3 font-semibold whitespace-nowrap"
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {f.payments.map((p, i) => (
                        <tr key={i}>
                          <td className="py-2 pr-3 whitespace-nowrap">{formatDate(p.paidAt)}</td>
                          <td className="py-2 pr-3">{KIND[p.kind]}</td>
                          <td className="py-2 pr-3 whitespace-nowrap">
                            {planText(p.plan, p.interval)}
                          </td>
                          <td className="py-2 pr-3 whitespace-nowrap">
                            {formatAmount(p.amountKobo)}
                          </td>
                          <td className="py-2 pr-3 font-mono text-[0.75rem] break-all">
                            {p.reference ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No payments yet.</p>
              )}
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
                  50% off while the subscription stays active. At most 10 firms.
                </p>
                <ReasonDialog
                  title={f.founding ? `Unmark ${f.name}?` : `Mark ${f.name} as a founding firm?`}
                  description={
                    f.founding
                      ? 'A paid plan renews at full price from its next billing date.'
                      : 'A paid plan renews at half price from its next billing date.'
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
                    ? 'Adds days from today or the current end, whichever is later.'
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
                  <Field id="days" label={`Days (1–${OPS_MAX_TRIAL_EXTENSION_DAYS})`}>
                    <Input
                      id="days"
                      type="number"
                      min={1}
                      max={OPS_MAX_TRIAL_EXTENSION_DAYS}
                      value={days}
                      onChange={(e) => setDays(e.target.value)}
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
