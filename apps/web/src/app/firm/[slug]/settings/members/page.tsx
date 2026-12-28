'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CreateInviteBody,
  formatDate,
  type InviteInfo,
  type InvitesResponse,
  type MemberInfo,
  type MembersResponse,
  type RemovalPreview,
  Role,
  planHas,
  ROLE_LABEL,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { useFirm, useReadOnly } from '@/components/firm/firm-context';
import { WriteArea } from '@/components/firm/write-area';
import { Alert } from '@/components/ui/alert';
import { Mail, Send } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/toaster';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch-row';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/dates';
import { applyApiError } from '@/lib/forms';

const ROLES = Role.options;
const SEGMENT =
  'mb-0 min-h-9 rounded-md border-b-0 px-4 data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-card';
const LIST = 'divide-y divide-border rounded-xl border border-border bg-card shadow-card';

function SeatMeter({ used, limit }: { used: number; limit: number | null }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <Card className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4 sm:px-6">
      <div className="min-w-40 flex-1">
        <p className="text-sm font-semibold">
          {limit === null ? `${used} seats used` : `${used} of ${limit} seats used`}
        </p>
        <p className="text-[0.8125rem] text-muted-foreground">
          Members and pending invites both use a seat.
        </p>
      </div>
      {limit !== null ? (
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-muted sm:w-48"
          role="meter"
          aria-label="Seats used"
          aria-valuenow={used}
          aria-valuemin={0}
          aria-valuemax={limit}
        >
          <div
            className={pct >= 100 ? 'h-full bg-destructive' : 'h-full bg-emerald-strong'}
            style={{ width: `${pct}%` }}
          />
        </div>
      ) : null}
    </Card>
  );
}
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export default function MembersPage() {
  const { firm } = useFirm();
  const qc = useQueryClient();
  const isAdmin = firm.membership.role === 'ADMIN';
  const readOnly = useReadOnly();
  const members = useQuery({
    queryKey: ['members'],
    queryFn: () => api<MembersResponse>('/members'),
    enabled: isAdmin,
  });
  const invites = useQuery({
    queryKey: ['invites'],
    queryFn: () => api<InvitesResponse>('/invites'),
    enabled: isAdmin,
  });
  const [tab, setTab] = useState('people');
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['members'] }),
      qc.invalidateQueries({ queryKey: ['invites'] }),
    ]);

  if (!isAdmin) {
    return <Alert>Only Admins can manage members.</Alert>;
  }

  const seats = members.data?.seats;

  const full = seats?.limit != null && seats.used >= seats.limit;

  return (
    <div className="space-y-5">
      {seats ? <SeatMeter used={seats.used} limit={seats.limit} /> : null}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList
          aria-label="Members"
          className="inline-flex gap-1 rounded-lg border-0 bg-muted p-1"
        >
          <TabsTrigger value="people" className={SEGMENT}>
            People <Count n={members.data?.members.length} />
          </TabsTrigger>
          <TabsTrigger value="pending" className={SEGMENT}>
            Pending<span className="hidden sm:inline"> invites</span>{' '}
            <Count n={invites.data?.invites.length} />
          </TabsTrigger>
          {readOnly ? null : (
            <TabsTrigger value="invite" className={SEGMENT}>
              Invite<span className="hidden sm:inline"> someone</span>
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="people" className="space-y-3">
          {members.error ? (
            <Alert>{errorText(members.error, 'Could not load members.')}</Alert>
          ) : null}
          <WriteArea>
            <ul className={LIST}>
              {members.data?.members.map((m) => (
                <MemberRow key={m.membershipId} member={m} onDone={refresh} />
              ))}
            </ul>
          </WriteArea>
        </TabsContent>

        <TabsContent value="pending" className="space-y-3">
          {invites.error ? (
            <Alert>{errorText(invites.error, 'Could not load invites.')}</Alert>
          ) : null}
          {invites.data && invites.data.invites.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No pending invites.{' '}
              {readOnly ? null : (
                <button
                  type="button"
                  className="font-medium text-emerald-strong hover:underline"
                  onClick={() => setTab('invite')}
                >
                  Invite someone
                </button>
              )}
            </p>
          ) : null}
          {invites.data?.invites.length ? (
            <WriteArea>
              <ul className={LIST}>
                {invites.data.invites.map((i) => (
                  <InviteRow key={i.id} invite={i} onDone={refresh} />
                ))}
              </ul>
            </WriteArea>
          ) : null}
        </TabsContent>

        <TabsContent value="invite">
          {planHas(firm.plan, 'TEAM') ? (
            <InviteForm full={full} onDone={refresh} onShowPending={() => setTab('pending')} />
          ) : (
            <Card className="px-5 py-5 text-sm sm:px-6">
              <p className="font-semibold">Inviting your team needs the Chambers plan</p>
              <p className="mt-1 text-muted-foreground">
                The Solo plan is for one person. Move to Chambers or higher to invite lawyers and
                staff and assign them to cases.
              </p>
              <Button asChild className="mt-4">
                <Link href="/settings/billing">See plans</Link>
              </Button>
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

type InviteValues = z.input<typeof CreateInviteBody>;

function Count({ n }: { n: number | undefined }) {
  if (n === undefined) return null;
  return <span className="rounded-full bg-muted px-2 text-xs text-foreground">{n}</span>;
}

function InviteForm({
  full,
  onDone,
  onShowPending,
}: {
  full: boolean;
  onDone: () => Promise<unknown>;
  onShowPending: () => void;
}) {
  const [formError, setFormError] = useState('');
  const [sent, setSent] = useState('');
  const { register, handleSubmit, setError, reset, formState } = useForm<InviteValues>({
    resolver: zodResolver(CreateInviteBody),
    defaultValues: { email: '', role: 'LAWYER' },
  });
  const { errors, isSubmitting } = formState;
  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    setSent('');
    try {
      const invite = await api<InviteInfo>('/invites', { body: values });
      setSent(`Invite sent to ${invite.email}. The link works for 7 days.`);
      toast.success(`Invite sent to ${invite.email}`);
      reset({ email: '', role: values.role });
      await onDone();
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  return (
    <Card>
      <CardHeader
        id="invite-heading"
        title="Invite someone"
        description="They get an email with a link to join. It works for 7 days. No password is sent."
      />
      <form onSubmit={onSubmit} noValidate className="space-y-4 px-5 py-5 sm:px-6">
        {formError ? <Alert>{formError}</Alert> : null}
        {sent ? (
          <Alert tone="success">
            {sent}{' '}
            <button type="button" className="font-medium underline" onClick={onShowPending}>
              See pending invites
            </button>
          </Alert>
        ) : null}
        {full ? (
          <Alert tone="info">
            All seats are in use. Remove someone or cancel an invite to invite another person.
          </Alert>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
          <Field id="invite-email" label="Email" error={errors.email?.message}>
            <Input
              placeholder="Enter their email"
              id="invite-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              aria-invalid={!!errors.email}
              {...register('email')}
            />
          </Field>
          <Field id="invite-role" label="Role" error={errors.role?.message}>
            <Select id="invite-role" {...register('role')}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Button type="submit" disabled={isSubmitting || full}>
          <Send aria-hidden />
          {isSubmitting ? 'Sending…' : 'Send invite'}
        </Button>
      </form>
    </Card>
  );
}

function InviteRow({ invite, onDone }: { invite: InviteInfo; onDone: () => Promise<unknown> }) {
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const resend = useMutation({
    mutationFn: () => api<InviteInfo>(`/invites/${invite.id}/resend`, { method: 'POST' }),
    onSuccess: async () => {
      setMessage(null);
      toast.success(`Sent again to ${invite.email} with a new link`);
      await onDone();
    },
    onError: (e) => setMessage({ tone: 'error', text: errorText(e, 'Could not resend.') }),
  });
  const cancel = useMutation({
    mutationFn: () => api(`/invites/${invite.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      toast.success(`Invite to ${invite.email} cancelled`);
      await onDone();
    },
    onError: (e) => setMessage({ tone: 'error', text: errorText(e, 'Could not cancel.') }),
  });
  return (
    <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
      <div className="flex min-w-0 items-start gap-3">
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Mail className="size-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <span className="truncate">{invite.email}</span>
            {invite.expired ? (
              <Badge tone="danger">Expired</Badge>
            ) : (
              <Badge tone="warning">Pending</Badge>
            )}
          </p>
          <p className="text-[0.8125rem] text-muted-foreground">
            {ROLE_LABEL[invite.role]} · invited by {invite.invitedByName}
            {invite.expired ? '' : ` · expires ${formatDate(invite.expiresAt)}`}
          </p>
          {message ? (
            <Alert tone={message.tone} className="mt-2">
              {message.text}
            </Alert>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={resend.isPending}
          onClick={() => resend.mutate()}
        >
          {resend.isPending ? 'Sending…' : 'Resend'}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={cancel.isPending}
          onClick={() => cancel.mutate()}
        >
          Cancel invite
        </Button>
      </div>
    </li>
  );
}

function StatusBadge({ m }: { m: MemberInfo }) {
  if (m.accountClosed) return <Badge tone="neutral">Account closed</Badge>;
  return m.status === 'ACTIVE' ? (
    <Badge tone="success">Active</Badge>
  ) : (
    <Badge tone="outline">Former member</Badge>
  );
}

const statusSince = (m: MemberInfo) =>
  (m.accountClosed ? 'Account closed' : 'Former member') + ' since';

function MemberRow({ member: m, onDone }: { member: MemberInfo; onDone: () => Promise<unknown> }) {
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const role = useMutation({
    mutationFn: (next: Role) =>
      api(`/members/${m.membershipId}/role`, { method: 'PATCH', body: { role: next } }),
    onSuccess: async (_d, next) => {
      setError('');
      toast.success(
        `${m.fullName} is now ${ROLE_LABEL[next] === 'Admin' ? 'an' : 'a'} ${ROLE_LABEL[next]}`,
      );
      await onDone();
      // Stepping down yourself: the page needs Admin, so reload into the new role.
      if (m.isYou) window.location.reload();
    },
    onError: (e) => setError(errorText(e, 'Could not change the role.')),
  });
  const reactivate = useMutation({
    mutationFn: () => api(`/members/${m.membershipId}/reactivate`, { method: 'POST' }),
    onSuccess: async () => {
      setError('');
      toast.success(`${m.fullName} is back in the firm`, {
        description: 'They have been emailed a link to sign in.',
      });
      await onDone();
    },
    onError: (e) => setError(errorText(e, 'Could not reactivate.')),
  });
  const billing = useMutation({
    mutationFn: (on: boolean) =>
      api(`/members/${m.membershipId}/billing-access`, { method: 'PUT', body: { on } }),
    onSuccess: async (_d, on) => {
      setError('');
      toast.success(
        on ? `${m.fullName} now has Billing access` : `${m.fullName} no longer has Billing access`,
      );
      await onDone();
    },
    onError: (e) => setError(errorText(e, 'Could not change Billing access.')),
  });
  const active = m.status === 'ACTIVE';
  const billingId = `billing-${m.membershipId}`;

  return (
    <li className="space-y-3 px-5 py-4 sm:px-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <Avatar name={m.fullName} className={active ? undefined : 'opacity-60'} />
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
              {m.fullName}
              {m.isYou ? <span className="font-normal text-muted-foreground">(you)</span> : null}
              <StatusBadge m={m} />
            </p>
            <p className="truncate text-[0.8125rem] text-muted-foreground">
              {m.email ?? 'No email (account closed)'}
            </p>
            {active && !m.accountClosed ? (
              <p className="text-xs text-muted-foreground">
                Two-step login: {m.twoStepEnabled ? 'on' : 'off'}
              </p>
            ) : null}
            {!active && m.deactivatedAt ? (
              <p className="text-xs text-muted-foreground">
                {statusSince(m)} {formatDateTime(m.deactivatedAt)}
                {m.deactivatedByName ? `, by ${m.deactivatedByName}` : ''}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {active ? (
            <>
              <label className="sr-only" htmlFor={`role-${m.membershipId}`}>
                Role for {m.fullName}
              </label>
              <Select
                id={`role-${m.membershipId}`}
                className="w-32"
                value={m.role}
                disabled={role.isPending}
                onChange={(e) => role.mutate(e.target.value as Role)}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </Select>
              {m.isYou || !m.twoStepEnabled ? null : (
                <ConfirmDialog
                  trigger={
                    <Button variant="outline" size="sm">
                      Reset two-step
                    </Button>
                  }
                  title={`Reset two-step login for ${m.fullName}?`}
                  description={`Do this only if ${m.fullName} has lost their phone and their backup codes, and you're sure it's really them asking. Their next login needs only their password, and Gaskiya asks them to set it up again. They're emailed that you did this, and so are the Admins of any other firm they belong to. You need two-step login on yourself to do this.`}
                  confirmLabel="Reset two-step login"
                  pendingLabel="Resetting…"
                  destructive
                  onConfirm={async () => {
                    await api(`/members/${m.membershipId}/reset-two-step`, { method: 'POST' });
                    toast.success(`Two-step login reset for ${m.fullName}`);
                    await onDone();
                  }}
                />
              )}
              {m.isYou ? null : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setRemoving((v) => !v)}
                  aria-expanded={removing}
                >
                  {removing ? 'Keep' : 'Remove'}
                </Button>
              )}
            </>
          ) : (
            <>
              <span className="text-sm text-muted-foreground">{ROLE_LABEL[m.role]}</span>
              {m.accountClosed ? null : (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={reactivate.isPending}
                  onClick={() => reactivate.mutate()}
                >
                  {reactivate.isPending ? 'Reactivating…' : 'Reactivate'}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
      {active && m.role === 'STAFF' ? (
        <div className="flex items-center gap-4 rounded-lg border border-border bg-background px-4 py-3 sm:ml-12">
          <div className="min-w-0 flex-1">
            <label htmlFor={billingId} className="block text-sm font-semibold">
              Billing access
            </label>
            <p id={`${billingId}-hint`} className="text-[0.8125rem] text-muted-foreground">
              Sees every sent invoice in the firm and records payments. Can’t create, send or cancel
              invoices, or open cases they aren’t on.
            </p>
          </div>
          <Switch
            id={billingId}
            checked={m.billingAccess}
            disabled={billing.isPending}
            describedBy={`${billingId}-hint`}
            onChange={(on) => billing.mutate(on)}
          />
        </div>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
      {removing ? (
        <RemovePanel member={m} onClose={() => setRemoving(false)} onDone={onDone} />
      ) : null}
    </li>
  );
}

/** Step 2 of removal: every open case must go to someone (SPEC "Removing someone"). */
function RemovePanel({
  member,
  onClose,
  onDone,
}: {
  member: MemberInfo;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const preview = useQuery({
    queryKey: ['removal', member.membershipId],
    queryFn: () => api<RemovalPreview>(`/members/${member.membershipId}/removal`),
    staleTime: 0,
    gcTime: 0,
  });
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const remove = useMutation({
    mutationFn: (reassignments: { caseId: string; toMembershipId: string }[]) =>
      api(`/members/${member.membershipId}/remove`, { body: { reassignments } }),
    onSuccess: async () => {
      toast.success(`${member.fullName} removed. Their cases were handed over.`);
      onClose();
      await onDone();
    },
    onError: (e) => setError(errorText(e, 'Could not remove.')),
  });

  if (preview.isLoading)
    return <p className="text-sm text-muted-foreground">Checking their cases…</p>;
  if (preview.error || !preview.data)
    return <Alert>{errorText(preview.error, 'Could not load their cases.')}</Alert>;
  const { cases, candidates } = preview.data;
  const pick = (caseId: string, others: { membershipId: string }[]) =>
    choice[caseId] ?? others[0]?.membershipId ?? '';
  const missing = cases.filter((c) => !pick(c.id, c.otherAssignees)).length;
  const first = member.fullName.split(' ')[0];

  const giveAll = (to: string) => setChoice(Object.fromEntries(cases.map((c) => [c.id, to])));
  const confirm = () =>
    remove.mutate(
      cases.map((c) => ({ caseId: c.id, toMembershipId: pick(c.id, c.otherAssignees) })),
    );

  return (
    <div className="space-y-4 rounded-xl border border-dashed border-border-strong bg-background p-4">
      <p className="text-sm">
        Removing {member.fullName} ends their access to this firm only. Their name stays on their
        work as &ldquo;{member.fullName} (former member)&rdquo;. They get an email saying so. You
        can reactivate them later.
      </p>
      {cases.length === 0 ? (
        <p className="text-sm text-muted-foreground">{first} has no open cases to hand over.</p>
      ) : (
        <>
          <p className="text-sm font-medium">
            {first} is on {cases.length} open case{cases.length === 1 ? '' : 's'}. Choose who takes
            each one over.
          </p>
          {candidates.length === 0 ? (
            <Alert>
              There is nobody else in the firm to take these cases. Invite someone first.
            </Alert>
          ) : (
            <Field id={`all-${member.membershipId}`} label="Give all to">
              <Select
                id={`all-${member.membershipId}`}
                defaultValue=""
                onChange={(e) => e.target.value && giveAll(e.target.value)}
              >
                <option value="">Choose a person…</option>
                {candidates.map((c) => (
                  <option key={c.membershipId} value={c.membershipId}>
                    {c.fullName} ({ROLE_LABEL[c.role]})
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <ul className="space-y-3">
            {cases.map((c) => (
              <li key={c.id} className="rounded-lg border border-border bg-card p-3">
                <p className="font-medium">{c.title}</p>
                <p className="text-sm text-muted-foreground">
                  {c.suitNumber ?? 'No suit number'}
                  {c.upcomingHearings.length
                    ? ` · next hearing ${formatDate(c.upcomingHearings[0]!.startsAt)}${c.upcomingHearings.length > 1 ? ` (+${c.upcomingHearings.length - 1} more)` : ''}`
                    : ''}
                </p>
                {c.otherAssignees.length ? (
                  <p className="text-sm text-muted-foreground">
                    Also on it: {c.otherAssignees.map((o) => o.fullName).join(', ')}
                  </p>
                ) : null}
                <label className="mt-2 block text-sm font-medium" htmlFor={`to-${c.id}`}>
                  Hand over to
                </label>
                <Select
                  id={`to-${c.id}`}
                  value={pick(c.id, c.otherAssignees)}
                  onChange={(e) => setChoice((s) => ({ ...s, [c.id]: e.target.value }))}
                >
                  <option value="">Choose a person…</option>
                  {candidates.map((p) => (
                    <option key={p.membershipId} value={p.membershipId}>
                      {p.fullName}
                    </option>
                  ))}
                </Select>
              </li>
            ))}
          </ul>
        </>
      )}
      {error ? <Alert>{error}</Alert> : null}
      {missing ? (
        <p className="text-sm text-muted-foreground">
          {missing} case{missing === 1 ? '' : 's'} still need someone.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="destructive" disabled={missing > 0 || remove.isPending} onClick={confirm}>
          {remove.isPending ? 'Removing…' : `Remove ${first}`}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Keep {first}
        </Button>
      </div>
    </div>
  );
}
