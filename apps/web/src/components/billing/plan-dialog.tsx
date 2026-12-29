'use client';
import {
  type BillingInterval,
  type ChoosePlanResponse,
  formatDate,
  formatNaira,
  type InvitesResponse,
  INTERVAL_LABEL,
  type MembersResponse,
  type PaidPlan,
  PLAN_LABEL,
  type PlanQuote,
  ROLE_LABEL,
  storageToFreeText,
} from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useId, useMemo, useState } from 'react';
import { errorText } from '@/components/cases/data';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ListSkeleton } from '@/components/ui/skeleton';
import { api, ApiError } from '@/lib/api';

const per = (i: BillingInterval) => (i === 'MONTHLY' ? 'a month' : 'a year');

/**
 * Confirms a plan choice with what will actually happen (the API's quote): pay now on Paystack,
 * upgrade now on the saved card, or switch at the next billing date. When the plan has fewer
 * seats than the firm uses, the Admin picks who to remove first (SPEC).
 */
export function PlanDialog({
  plan,
  interval,
  open,
  onOpenChange,
  onDone,
  foundingAtHalf = false,
}: {
  plan: PaidPlan;
  interval: BillingInterval;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: (r: ChoosePlanResponse) => void;
  /** A founding firm paying 50% now: switching to annual is at 25% (SPEC "Founding firms"). */
  foundingAtHalf?: boolean;
}) {
  const quote = useQuery({
    queryKey: ['billing', 'quote', plan, interval],
    queryFn: () => api<PlanQuote>(`/billing/quote?plan=${plan}&interval=${interval}`),
    enabled: open,
    staleTime: 0,
  });
  const q = quote.data;
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const needed = q?.seatsToFree ?? 0;

  const confirm = async () => {
    if (!q) return;
    setBusy(true);
    setError('');
    try {
      const ids = [...picked];
      const r = await api<ChoosePlanResponse>('/billing/choose', {
        method: 'POST',
        body: {
          plan,
          interval,
          free: {
            memberships: ids.filter((i) => i.startsWith('m:')).map((i) => i.slice(2)),
            invites: ids.filter((i) => i.startsWith('i:')).map((i) => i.slice(2)),
          },
        },
      });
      onDone(r);
      if (r.kind !== 'CHECKOUT') onOpenChange(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
      setBusy(false);
    }
  };

  const label = !q
    ? 'Continue'
    : q.kind === 'CHECKOUT'
      ? `Pay ${formatNaira(q.dueNowKobo)} on Paystack`
      : q.kind === 'UPGRADE'
        ? q.dueNowKobo
          ? `Upgrade and pay ${formatNaira(q.dueNowKobo)}`
          : 'Upgrade now'
        : `Switch on ${formatDate(q.startsOn)}`;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setPicked(new Set());
          setError('');
          setBusy(false);
        }
      }}
    >
      <DialogContent>
        <DialogHeader
          title={`${PLAN_LABEL[plan]} plan, ${INTERVAL_LABEL[interval].toLowerCase()}`}
          description={q ? `${formatNaira(q.priceKobo)} ${per(interval)}` : undefined}
        />
        <DialogBody className="space-y-4">
          {quote.isLoading ? <ListSkeleton rows={2} /> : null}
          {quote.error ? (
            <Alert>{errorText(quote.error, 'Could not work out the price.')}</Alert>
          ) : null}
          {q && foundingAtHalf && q.interval === 'ANNUAL' && q.tier === 'QUARTER' ? (
            <Alert tone="info">
              Switching to annual now is charged at your 25% founding price (
              {formatNaira(q.priceKobo)} a year). Annual at 50% is only available at your first
              payment.
            </Alert>
          ) : null}
          {q ? <WhatHappens q={q} /> : null}
          {q && q.storageToFreeBytes > 0 ? (
            <Alert>
              {storageToFreeText(q)}{' '}
              <Link href="/trash" className="font-medium underline">
                Delete documents for good in Trash
              </Link>{' '}
              (documents in Trash still count) or see{' '}
              <Link href="/settings/storage" className="font-medium underline">
                what uses your storage
              </Link>
              .
            </Alert>
          ) : null}
          {q && needed > 0 ? (
            <SeatPicker
              needed={needed}
              limit={q.seats.limit}
              picked={picked}
              setPicked={setPicked}
            />
          ) : null}
          {error ? <Alert>{error}</Alert> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Not now
          </Button>
          <Button
            onClick={confirm}
            disabled={
              !q || q.kind === 'CURRENT' || busy || picked.size < needed || q.storageToFreeBytes > 0
            }
          >
            {busy ? (q?.kind === 'CHECKOUT' ? 'Opening Paystack…' : 'Working…') : label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function WhatHappens({ q }: { q: PlanQuote }) {
  const rows: [string, string][] =
    q.kind === 'CHECKOUT'
      ? [
          ['Pay now', formatNaira(q.dueNowKobo)],
          ['Plan starts', 'As soon as the payment goes through'],
          ['Payment covers', `${formatDate(q.coversFrom)} to ${formatDate(q.renewsOn)}`],
          ['Next payment', `${formatDate(q.renewsOn)}, then ${per(q.interval)}`],
        ]
      : q.kind === 'UPGRADE'
        ? [
            [
              'Pay now',
              q.dueNowKobo ? `${formatNaira(q.dueNowKobo)} for the rest of this period` : 'Nothing',
            ],
            ['Plan starts', 'Straight away'],
            ['Next payment', `${formatNaira(q.priceKobo)} on ${formatDate(q.renewsOn)}`],
          ]
        : q.kind === 'SCHEDULED'
          ? [
              ['Pay now', 'Nothing'],
              ['Plan starts', `${formatDate(q.startsOn)}, your next billing date`],
              ['Then', `${formatNaira(q.priceKobo)} ${per(q.interval)}`],
            ]
          : [];
  if (q.kind === 'CURRENT') return <p className="text-sm">This is already your plan.</p>;
  return (
    <>
      <dl className="divide-y divide-border rounded-lg border border-border text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 px-4 py-2.5">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      {q.kind === 'CHECKOUT' && q.coversFrom > q.startsOn ? (
        <p className="text-[0.8125rem] text-muted-foreground">
          Your free trial days are kept: the first paid{' '}
          {q.interval === 'MONTHLY' ? 'month' : 'year'} starts when the trial ends.
        </p>
      ) : null}
      {q.kind === 'CHECKOUT' ? (
        <p className="text-[0.8125rem] text-muted-foreground">
          You&apos;ll pay by card on Paystack. Your card is saved there so the plan renews
          automatically; you can cancel at any time.
        </p>
      ) : null}
      {q.kind === 'UPGRADE' ? (
        <p className="text-[0.8125rem] text-muted-foreground">Charged to the card on file.</p>
      ) : null}
      {q.tier === 'HALF' && q.laterPriceKobo ? (
        <p className="text-[0.8125rem] font-medium text-emerald-strong">
          Founding price {formatNaira(q.priceKobo)}{' '}
          {q.stepsDownOn ? `until ${formatDate(q.stepsDownOn)}` : 'for your first 12 months'}, then{' '}
          {formatNaira(q.laterPriceKobo)} (25% off for life)
        </p>
      ) : q.tier === 'QUARTER' ? (
        <p className="text-[0.8125rem] font-medium text-emerald-strong">
          Founding price {formatNaira(q.priceKobo)} (25% off for life)
        </p>
      ) : null}
    </>
  );
}

interface Seat {
  id: string;
  name: string;
  detail: string;
}

/** Pick members to deactivate and invites to cancel when the new plan starts. */
function SeatPicker({
  needed,
  limit,
  picked,
  setPicked,
}: {
  needed: number;
  limit: number | null;
  picked: Set<string>;
  setPicked: (s: Set<string>) => void;
}) {
  const id = useId();
  const [filter, setFilter] = useState('');
  const people = useQuery({
    queryKey: ['members'],
    queryFn: () => api<MembersResponse>('/members'),
  });
  const invites = useQuery({
    queryKey: ['invites'],
    queryFn: () => api<InvitesResponse>('/invites'),
  });
  const seats: Seat[] = useMemo(
    () => [
      ...(people.data?.members ?? [])
        .filter((m) => m.status === 'ACTIVE' && !m.accountClosed && !m.isYou)
        .map((m) => ({ id: `m:${m.membershipId}`, name: m.fullName, detail: ROLE_LABEL[m.role] })),
      ...(invites.data?.invites ?? [])
        .filter((i) => !i.expired)
        .map((i) => ({ id: `i:${i.id}`, name: i.email, detail: `Invite · ${ROLE_LABEL[i.role]}` })),
    ],
    [people.data, invites.data],
  );
  const shown = filter
    ? seats.filter((s) => s.name.toLowerCase().includes(filter.trim().toLowerCase()))
    : seats;
  const toggle = (sid: string) => {
    const next = new Set(picked);
    if (next.has(sid)) next.delete(sid);
    else next.add(sid);
    setPicked(next);
  };

  return (
    <fieldset className="space-y-3" aria-describedby={`${id}-hint`}>
      <legend className="text-sm font-semibold">Who loses access</legend>
      <p id={`${id}-hint`} className="text-sm text-muted-foreground">
        This plan has {limit} seat{limit === 1 ? '' : 's'}. Pick at least {needed} to remove when it
        starts. Their cases stay with the firm; Admins are emailed about any left with nobody.{' '}
        <span className="font-medium text-foreground" aria-live="polite">
          {picked.size} of {needed} picked.
        </span>
      </p>
      {seats.length > 8 ? (
        <Input
          type="search"
          aria-label="Filter people"
          placeholder="Filter by name or email"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      ) : null}
      {people.isLoading || invites.isLoading ? <ListSkeleton rows={2} /> : null}
      <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {shown.map((s) => (
          <li key={s.id}>
            <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 text-sm hover:bg-muted/50">
              <input
                type="checkbox"
                className="size-4 accent-emerald-strong"
                checked={picked.has(s.id)}
                onChange={() => toggle(s.id)}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{s.name}</span>
                <span className="block text-[0.8125rem] text-muted-foreground">{s.detail}</span>
              </span>
            </label>
          </li>
        ))}
        {!shown.length && !people.isLoading ? (
          <li className="px-4 py-3 text-sm text-muted-foreground">Nobody matches.</li>
        ) : null}
      </ul>
    </fieldset>
  );
}
