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
  ROLE_LABEL,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/dates';
import { applyApiError } from '@/lib/forms';

const ROLES = Role.options;
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export default function MembersPage() {
  const { firm } = useFirm();
  const qc = useQueryClient();
  const isAdmin = firm.membership.role === 'ADMIN';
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
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="font-display text-2xl font-semibold text-evergreen">Members</h1>
        {seats ? (
          <p className="text-sm text-muted-foreground">
            {seats.limit === null
              ? `${seats.used} seats used`
              : `${seats.used} of ${seats.limit} seats used`}{' '}
            (members and pending invites)
          </p>
        ) : null}
      </header>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Members">
          <TabsTrigger value="people">
            People <Count n={members.data?.members.length} />
          </TabsTrigger>
          <TabsTrigger value="pending">
            Pending<span className="hidden sm:inline"> invites</span> <Count n={invites.data?.invites.length} />
          </TabsTrigger>
          <TabsTrigger value="invite">
            Invite<span className="hidden sm:inline"> someone</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="people" className="space-y-3">
          {members.error ? (
            <Alert>{errorText(members.error, 'Could not load members.')}</Alert>
          ) : null}
          <ul className="divide-y rounded-lg border bg-white">
            {members.data?.members.map((m) => (
              <MemberRow key={m.membershipId} member={m} onDone={refresh} />
            ))}
          </ul>
        </TabsContent>

        <TabsContent value="pending" className="space-y-3">
          {invites.error ? (
            <Alert>{errorText(invites.error, 'Could not load invites.')}</Alert>
          ) : null}
          {invites.data && invites.data.invites.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No pending invites.{' '}
              <button
                type="button"
                className="font-medium text-emerald-strong hover:underline"
                onClick={() => setTab('invite')}
              >
                Invite someone
              </button>
            </p>
          ) : null}
          {invites.data?.invites.length ? (
            <ul className="divide-y rounded-lg border bg-white">
              {invites.data.invites.map((i) => (
                <InviteRow key={i.id} invite={i} onDone={refresh} />
              ))}
            </ul>
          ) : null}
        </TabsContent>

        <TabsContent value="invite">
          <InviteForm full={full} onDone={refresh} onShowPending={() => setTab('pending')} />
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
      reset({ email: '', role: values.role });
      await onDone();
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  return (
    <section aria-labelledby="invite-heading" className="rounded-lg border bg-white p-5">
      <h2 id="invite-heading" className="font-semibold">
        Invite someone
      </h2>
      <p className="mb-4 text-sm text-muted-foreground">
        They get an email with a link to join. No password is sent.
      </p>
      <form onSubmit={onSubmit} noValidate className="space-y-4">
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
          {isSubmitting ? 'Sending…' : 'Send invite'}
        </Button>
      </form>
    </section>
  );
}

function InviteRow({ invite, onDone }: { invite: InviteInfo; onDone: () => Promise<unknown> }) {
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const resend = useMutation({
    mutationFn: () => api<InviteInfo>(`/invites/${invite.id}/resend`, { method: 'POST' }),
    onSuccess: async () => {
      setMessage({ tone: 'success', text: 'Sent again with a new link.' });
      await onDone();
    },
    onError: (e) => setMessage({ tone: 'error', text: errorText(e, 'Could not resend.') }),
  });
  const cancel = useMutation({
    mutationFn: () => api(`/invites/${invite.id}`, { method: 'DELETE' }),
    onSuccess: onDone,
    onError: (e) => setMessage({ tone: 'error', text: errorText(e, 'Could not cancel.') }),
  });
  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="truncate font-medium">{invite.email}</p>
        <p className="text-sm text-muted-foreground">
          {ROLE_LABEL[invite.role]} · invited by {invite.invitedByName} ·{' '}
          {invite.expired ? (
            <span className="font-medium text-destructive">Expired</span>
          ) : (
            `expires ${formatDate(invite.expiresAt)}`
          )}
        </p>
        {message ? (
          <Alert tone={message.tone} className="mt-2">
            {message.text}
          </Alert>
        ) : null}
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

function statusWord(m: MemberInfo) {
  if (m.accountClosed) return 'Account closed';
  return m.status === 'ACTIVE' ? 'Active' : 'Former member';
}

function MemberRow({ member: m, onDone }: { member: MemberInfo; onDone: () => Promise<unknown> }) {
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const role = useMutation({
    mutationFn: (next: Role) =>
      api(`/members/${m.membershipId}/role`, { method: 'PATCH', body: { role: next } }),
    onSuccess: async () => {
      setError('');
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
      await onDone();
    },
    onError: (e) => setError(errorText(e, 'Could not reactivate.')),
  });
  const active = m.status === 'ACTIVE';

  return (
    <li className="space-y-3 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="font-medium">
            {m.displayName}
            {m.isYou ? (
              <span className="ml-2 text-sm font-normal text-muted-foreground">(you)</span>
            ) : null}
          </p>
          <p className="truncate text-sm text-muted-foreground">
            {m.email ?? 'No email (account closed)'}
          </p>
          <p className="text-sm">
            <span className="font-medium">{statusWord(m)}</span>
            {!active && m.deactivatedAt ? (
              <span className="text-muted-foreground">
                {' '}
                · since {formatDateTime(m.deactivatedAt)}
                {m.deactivatedByName ? `, by ${m.deactivatedByName}` : ''}
              </span>
            ) : null}
          </p>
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
    <div className="space-y-4 rounded-md border border-dashed bg-ivory p-4">
      <p className="text-sm">
        Removing {member.fullName} ends their access to this firm only. Their name stays on their
        work as &ldquo;{member.fullName} (former member)&rdquo;. You can reactivate them later.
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
              <li key={c.id} className="rounded-md border bg-white p-3">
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
