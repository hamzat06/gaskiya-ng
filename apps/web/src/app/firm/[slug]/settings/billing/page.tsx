'use client';
import {
  billingPaymentTitle,
  type BillingInterval,
  type BillingPaymentsResponse,
  type BillingSummary,
  type ChoosePlanResponse,
  CONTACTS,
  formatDate,
  formatNaira,
  INTERVAL_LABEL,
  PAID_PLANS,
  type PaidPlan,
  PLAN_LABEL,
  PLANS,
  planPriceKobo,
  type SubscriptionStatus,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CreditCard } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { EnterpriseBand } from '@/components/billing/enterprise-band';
import { cardTier, foundingLine } from '@/components/billing/founding';
import { PlanDialog } from '@/components/billing/plan-dialog';
import { daysLeft } from '@/components/billing/subscription-banner';
import { errorText } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ListSkeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const STATUS: Record<SubscriptionStatus, [string, BadgeTone]> = {
  TRIAL: ['Free trial', 'info'],
  ACTIVE: ['Active', 'success'],
  GRACE: ['Payment failed', 'warning'],
  CANCELLED: ['Cancelled', 'warning'],
  EXPIRED: ['Ended', 'danger'],
};
const per = (i: BillingInterval) => (i === 'MONTHLY' ? 'a month' : 'a year');
const gb = (bytes: number | null) => (bytes === null ? 'Unlimited' : `${bytes / 1024 ** 3} GB`);

/** Settings → Billing (SPEC "Plans, trial and subscriptions"). Admins only. */
export default function BillingPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <Billing />
    </Suspense>
  );
}

function Billing() {
  const { firm, me } = useFirm();
  const router = useRouter();
  const isAdmin = firm.membership.role === 'ADMIN';
  useEffect(() => {
    if (!isAdmin) router.replace('/settings/account');
  }, [isAdmin, router]);

  const qc = useQueryClient();
  const billing = useQuery({
    queryKey: ['billing'],
    queryFn: () => api<BillingSummary>('/billing'),
    enabled: isAdmin,
  });
  // A plan change moves storage and seat limits, plan-only features and the firm's status, so
  // every cached screen is out of date. Mark all of it stale: what's on screen refetches now,
  // the rest (Storage, Members, case assignment…) when it's next opened.
  const refresh = () => qc.invalidateQueries();
  const returned = useReturnFromCheckout(refresh);
  const b = billing.data;
  const [interval, setInterval] = useState<BillingInterval | null>(null);
  const period = interval ?? b?.interval ?? 'MONTHLY';

  if (!isAdmin) return null;
  return (
    <div className="space-y-6">
      {returned}
      {billing.error ? <Alert>{errorText(billing.error, 'Could not load billing.')}</Alert> : null}
      {billing.isLoading ? <ListSkeleton rows={3} /> : null}
      {b && !b.paymentsOpen ? (
        <Alert tone="info">
          Paying online opens soon. Until then {firm.name} keeps working on its free trial, and we
          can extend it: email{' '}
          <a href={`mailto:${CONTACTS.billing}`} className="font-medium underline">
            {CONTACTS.billing}
          </a>
          .
        </Alert>
      ) : null}
      {b ? (
        <>
          <CurrentPlan b={b} onChange={refresh} />
          <section aria-labelledby="plans-heading" className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 id="plans-heading" className="font-display text-lg font-semibold">
                  Plans
                </h2>
                <p className="text-sm text-muted-foreground">
                  Prices in naira. Upgrades start straight away; smaller plans start at your next
                  billing date.
                </p>
              </div>
              <PeriodToggle value={period} onChange={setInterval} />
            </div>
            {/* By the column's width, not the window's: beside the settings menu the column is
                narrow, so four across only when each card gets about 14rem. */}
            <div className="@container">
              <div className="grid gap-4 @lg:grid-cols-2 @[60rem]:grid-cols-4">
                {PAID_PLANS.map((p) => (
                  <PlanCard key={p} plan={p} interval={period} b={b} onDone={refresh} />
                ))}
              </div>
            </div>
            <EnterpriseBand
              headingLevel={3}
              prefill={{ name: me.user.fullName, email: me.user.email, firmName: firm.name }}
            />
          </section>
          <PaymentHistory />
        </>
      ) : null}
    </div>
  );
}

/** What the firm has paid Gaskiya. Paystack emails a receipt for each; the reference matches it. */
function PaymentHistory() {
  const q = useQuery({
    queryKey: ['billing', 'payments'],
    queryFn: () => api<BillingPaymentsResponse>('/billing/payments'),
  });
  const payments = q.data?.payments ?? [];
  return (
    <section aria-labelledby="payments-heading">
      <Card className="overflow-hidden">
        <CardHeader
          id="payments-heading"
          title="Payments"
          description="Paystack emails a receipt for each payment to the billing email."
        />
        {q.error ? (
          <div className="px-5 pb-5 sm:px-6">
            <Alert>{errorText(q.error, 'Could not load payments.')}</Alert>
          </div>
        ) : null}
        {q.isLoading ? (
          <div className="px-5 pb-5 sm:px-6">
            <ListSkeleton rows={2} />
          </div>
        ) : null}
        {q.data && !payments.length ? (
          <p className="px-5 pb-5 text-sm text-muted-foreground sm:px-6">No payments yet.</p>
        ) : null}
        {payments.length ? (
          <ul aria-label="Payments" className="divide-y divide-border border-t border-border">
            {payments.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-5 py-3.5 sm:px-6"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{billingPaymentTitle(p)}</p>
                  <p className="text-[0.8125rem] text-muted-foreground">
                    {formatDate(p.paidAt)}
                    {p.card ? ` · ${p.card}` : ''}
                    {p.paidByName ? ` · by ${p.paidByName}` : ''}
                  </p>
                  {p.reference ? (
                    <p className="font-mono text-xs break-all text-muted-foreground">
                      Ref {p.reference}
                    </p>
                  ) : null}
                </div>
                <p className="text-sm font-semibold tabular-nums">{formatNaira(p.amountKobo)}</p>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
    </section>
  );
}

/** Coming back from Paystack (?reference=…): confirm the payment, then tidy the address. */
function useReturnFromCheckout(refresh: () => Promise<unknown>) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname().replace(/^\/firm\/[^/]+/, '') || '/';
  const reference = params.get('reference') ?? params.get('trxref');
  const [state, setState] = useState<'checking' | 'paid' | 'pending' | 'failed' | null>(null);
  const started = useRef<string | null>(null);

  useEffect(() => {
    if (!reference || started.current === reference) return;
    started.current = reference;
    setState('checking');
    let tries = 0;
    const check = async (): Promise<void> => {
      try {
        const r = await api<{ result: 'paid' | 'pending' | 'failed' }>('/billing/verify', {
          method: 'POST',
          body: { reference },
        });
        if (r.result === 'pending' && ++tries < 5) {
          setState('pending');
          await new Promise((res) => setTimeout(res, 2500));
          return check();
        }
        setState(r.result);
        if (r.result === 'paid') {
          await refresh();
          toast.success('Payment received. Your plan is active.');
        }
      } catch {
        setState('failed');
      }
      router.replace(pathname, { scroll: false });
    };
    void check();
  }, [reference, refresh, router, pathname]);

  if (state === 'checking' || state === 'pending')
    return <Alert tone="info">Checking your payment with Paystack…</Alert>;
  if (state === 'failed')
    return (
      <Alert>
        The payment didn&apos;t go through, so nothing changed. You can try again with another card.
      </Alert>
    );
  if (state === 'paid') return <Alert tone="success">Payment received. Your plan is active.</Alert>;
  return null;
}

function CurrentPlan({ b, onChange }: { b: BillingSummary; onChange: () => Promise<unknown> }) {
  const [label, tone] = STATUS[b.status];
  const price =
    b.plan && b.plan !== 'ENTERPRISE' && b.interval
      ? planPriceKobo(b.plan, b.interval, b.founding?.tier ?? 'FULL')
      : null;
  const founding =
    b.plan && b.plan !== 'ENTERPRISE' && b.interval && b.founding
      ? foundingLine(b, b.plan, b.interval, b.founding.tier)
      : null;
  const act = (path: string, done: string) => async () => {
    await api(path, { method: 'POST' });
    await onChange();
    toast.success(done);
  };
  const keep = useMutation({
    mutationFn: act('/billing/keep-current', 'Your plan stays as it is.'),
  });
  const resume = useMutation({
    mutationFn: act('/billing/resume', 'Your plan will renew as before.'),
  });

  let summary: React.ReactNode;
  if (b.status === 'TRIAL') {
    const left = daysLeft(b.trialEndsAt);
    summary = (
      <>
        <p className="font-semibold">
          Free trial · ends {formatDate(b.trialEndsAt)} ({left} day{left === 1 ? '' : 's'} left)
        </p>
        <p className="text-sm text-muted-foreground">
          {b.paymentsOpen
            ? 'Everything is unlocked during the trial. Choose a plan below at any time: if you pay now, the plan starts when the trial ends, so you keep the days you have left.'
            : 'Everything is unlocked during the trial.'}
        </p>
      </>
    );
  } else if (b.status === 'EXPIRED') {
    summary = (
      <>
        <p className="font-semibold">
          {b.plan ? `${PLAN_LABEL[b.plan]} plan · ended` : 'The free trial has ended'}
        </p>
        <p className="text-sm text-muted-foreground">
          Gaskiya is read-only: everyone can see cases, hearings and documents, but nothing can be
          added or changed.{' '}
          {b.paymentsOpen
            ? 'Choose a plan below to carry on straight away.'
            : `Email ${CONTACTS.billing} and we will reopen your trial.`}
        </p>
      </>
    );
  } else {
    summary = (
      <>
        <p className="font-semibold">
          {b.plan ? PLAN_LABEL[b.plan] : ''} plan
          {price && b.interval ? ` · ${formatNaira(price)} ${per(b.interval)}` : ''}
        </p>
        {founding ? <p className="text-sm font-medium text-emerald-strong">{founding}</p> : null}
        <p className="text-sm text-muted-foreground">
          {b.status === 'ACTIVE' && b.currentPeriodEnd
            ? `Renews on ${formatDate(b.currentPeriodEnd)}.`
            : b.status === 'CANCELLED' && b.currentPeriodEnd
              ? `Cancelled. Everything keeps working until ${formatDate(b.currentPeriodEnd)}, then Gaskiya becomes read-only.`
              : b.status === 'GRACE' && b.graceUntil
                ? `The last renewal payment didn't go through. Pay by ${formatDate(b.graceUntil)} to keep Gaskiya working; choose your plan below to pay now.`
                : null}
        </p>
      </>
    );
  }

  return (
    <Card>
      <CardHeader
        title="Your plan"
        action={
          <span className="flex items-center gap-2">
            {b.testMode ? <Badge tone="outline">Test mode</Badge> : null}
            <Badge tone={tone}>{label}</Badge>
          </span>
        }
      />
      <div className="space-y-4 border-t border-border px-5 py-5 sm:px-6">
        <div className="space-y-1">{summary}</div>

        {b.pending ? (
          <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm">
            <p>
              From <strong>{formatDate(b.pending.startsOn)}</strong>, you&apos;ll be on the{' '}
              <strong>{PLAN_LABEL[b.pending.plan]}</strong> plan, billed{' '}
              {INTERVAL_LABEL[b.pending.interval].toLowerCase()}.
              {b.pending.freeing.length
                ? ` ${b.pending.freeing.join(', ')} will lose access then.`
                : ''}
            </p>
            {b.pending.byName ? (
              <p className="mt-1 text-[0.8125rem] text-muted-foreground">
                Scheduled by {b.pending.byName}.
              </p>
            ) : null}
            {keep.error ? (
              <p className="mt-1 text-destructive">
                {errorText(keep.error, 'Could not change it.')}
              </p>
            ) : null}
            <Button
              variant="link"
              className="mt-1"
              disabled={keep.isPending}
              onClick={() => keep.mutate()}
            >
              {keep.isPending ? 'Working…' : 'Keep my current plan'}
            </Button>
          </div>
        ) : null}

        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Seats</dt>
            <dd className="font-medium">
              {b.seats.used} of {b.seats.limit ?? 'unlimited'} used
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Card</dt>
            <dd className="flex items-center gap-1.5 font-medium">
              {b.card ? (
                <>
                  <CreditCard className="size-4 text-muted-foreground" aria-hidden />
                  {b.card.brand} ending {b.card.last4}
                  <span className="font-normal text-muted-foreground">· {b.card.expires}</span>
                </>
              ) : (
                'None yet'
              )}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Receipts go to</dt>
            <dd className="truncate font-medium">{b.billingEmail ?? 'The Admin who pays'}</dd>
          </div>
        </dl>

        {b.status === 'ACTIVE' || b.status === 'CANCELLED' ? (
          <div className="flex flex-wrap gap-2 border-t border-border pt-4">
            {b.status === 'ACTIVE' ? (
              <ConfirmDialog
                trigger={
                  <Button variant="destructive-outline" size="sm">
                    Cancel plan
                  </Button>
                }
                title="Cancel your plan?"
                description={
                  b.currentPeriodEnd
                    ? `It won't renew. Everything keeps working until ${formatDate(b.currentPeriodEnd)}; after that Gaskiya becomes read-only until you choose a plan again.`
                    : "It won't renew."
                }
                confirmLabel="Cancel plan"
                pendingLabel="Cancelling…"
                destructive
                onConfirm={act('/billing/cancel', 'Plan cancelled. It won’t renew.')}
              />
            ) : (
              <>
                <Button size="sm" disabled={resume.isPending} onClick={() => resume.mutate()}>
                  {resume.isPending ? 'Working…' : 'Keep my plan'}
                </Button>
                {resume.error ? (
                  <p className="text-sm text-destructive">
                    {errorText(resume.error, 'Could not resume.')}
                  </p>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function PeriodToggle({
  value,
  onChange,
}: {
  value: BillingInterval;
  onChange: (v: BillingInterval) => void;
}) {
  return (
    <fieldset className="inline-flex rounded-lg border border-border-strong bg-card p-1">
      <legend className="sr-only">Billing period</legend>
      {(['MONTHLY', 'ANNUAL'] as const).map((i) => (
        <label
          key={i}
          className={cn(
            'relative inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md px-3 text-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
            value === i ? 'bg-evergreen text-white' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <input
            type="radio"
            name="billing-period"
            value={i}
            checked={value === i}
            onChange={() => onChange(i)}
            className="sr-only"
          />
          {INTERVAL_LABEL[i]}
          {i === 'ANNUAL' ? (
            <span className={cn('text-xs', value === i ? 'text-champagne' : 'text-emerald-strong')}>
              2 months free
            </span>
          ) : null}
        </label>
      ))}
    </fieldset>
  );
}

function PlanCard({
  plan,
  interval,
  b,
  onDone,
}: {
  plan: PaidPlan;
  interval: BillingInterval;
  b: BillingSummary;
  onDone: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const paidUp = (b.status === 'ACTIVE' || b.status === 'CANCELLED') && !!b.card;
  const isCurrent =
    b.plan === plan &&
    b.interval === interval &&
    (b.status === 'ACTIVE' || b.status === 'CANCELLED' || b.status === 'GRACE');
  const isPending = b.pending?.plan === plan && b.pending.interval === interval;
  // In grace, the current plan's button pays for it again.
  const current = isCurrent && b.status !== 'GRACE';
  const action = !paidUp
    ? b.status === 'GRACE' && isCurrent
      ? `Pay for ${PLAN_LABEL[plan]}`
      : `Choose ${PLAN_LABEL[plan]}`
    : b.plan && PLANS[plan].rank > PLANS[b.plan].rank
      ? `Upgrade to ${PLAN_LABEL[plan]}`
      : `Switch to ${PLAN_LABEL[plan]}`;
  const seats = PLANS[plan].seats!;
  const tier = cardTier(b, interval);
  const price = planPriceKobo(plan, interval, tier);
  const fullPrice = planPriceKobo(plan, interval, 'FULL');
  const founding = foundingLine(b, plan, interval, tier);

  const done = (r: ChoosePlanResponse) => {
    if (r.kind === 'CHECKOUT') {
      window.location.assign(r.url);
      return;
    }
    void onDone();
    toast.success(
      r.kind === 'UPGRADED'
        ? `You're on the ${PLAN_LABEL[plan]} plan now.`
        : `You'll move to ${PLAN_LABEL[plan]} on ${formatDate(r.startsOn)}.`,
    );
  };

  return (
    <Card
      className={cn('flex flex-col', current ? 'ring-2 ring-emerald-strong' : undefined)}
      aria-label={`${PLAN_LABEL[plan]} plan`}
      role="group"
    >
      <div className="flex-1 space-y-4 px-5 py-5">
        {/* The chip never leaves the card: when the name and chip don't fit on one line,
            wrap-reverse puts the chip on its own line above the name. */}
        <div
          data-part="plan-head"
          className="flex flex-wrap-reverse items-center justify-between gap-2"
        >
          <h3 className="min-w-0 font-display text-lg font-semibold">{PLAN_LABEL[plan]}</h3>
          {current ? (
            <Badge data-part="plan-chip" tone="success" className="max-w-full">
              Your plan
            </Badge>
          ) : isPending ? (
            <Badge data-part="plan-chip" tone="info" className="max-w-full">
              From {formatDate(b.pending!.startsOn)}
            </Badge>
          ) : PLANS[plan].badge ? (
            <Badge data-part="plan-chip" tone="neutral" className="max-w-full">
              {PLANS[plan].badge}
            </Badge>
          ) : null}
        </div>
        <div>
          {b.foundingMember ? (
            <p className="text-xs font-medium text-emerald-strong">Founding firm</p>
          ) : null}
          {/* One layout on every card at every width: the price on its own line, then the
              crossed-out full price (founding firms) and "a month" / "a year". */}
          <div data-part="plan-price">
            <p className="font-display text-2xl font-semibold">{formatNaira(price)}</p>
            <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground">
              {b.foundingMember && fullPrice !== price ? (
                <s>
                  <span className="sr-only">Full price </span>
                  {formatNaira(fullPrice)}
                </s>
              ) : null}
              <span className="whitespace-nowrap">{per(interval)}</span>
            </p>
          </div>
          {founding ? (
            <p className="mt-1 text-[0.8125rem] text-emerald-strong">{founding}</p>
          ) : null}
        </div>
        <ul className="space-y-2 text-sm">
          {[
            `${seats} ${seats === 1 ? 'person' : 'people'}`,
            `${gb(PLANS[plan].storageBytes)} of documents`,
            ...PLANS[plan].cardLines,
          ].map((f) => (
            <li key={f} className="flex gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-emerald" aria-hidden />
              {f}
            </li>
          ))}
          {(PLANS[plan].soonLines ?? []).map((f) => (
            <li
              key={f}
              className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-6 text-muted-foreground"
            >
              {f}
              <Badge tone="neutral">Coming soon</Badge>
            </li>
          ))}
        </ul>
      </div>
      <div className="px-5 pb-5">
        {current || isPending ? (
          <Button variant="outline" className="w-full" disabled>
            {current ? 'Current plan' : 'Starts at renewal'}
          </Button>
        ) : !b.paymentsOpen ? (
          <Button variant="outline" className="w-full" disabled>
            Paying online opens soon
          </Button>
        ) : (
          <Button
            className="w-full"
            variant={b.plan && PLANS[plan].rank < PLANS[b.plan].rank ? 'outline' : 'default'}
            onClick={() => setOpen(true)}
            aria-label={`${action}, ${INTERVAL_LABEL[interval].toLowerCase()}`}
          >
            {action}
          </Button>
        )}
      </div>
      <PlanDialog
        plan={plan}
        interval={interval}
        open={open}
        onOpenChange={setOpen}
        onDone={done}
        foundingAtHalf={b.founding?.tier === 'HALF'}
      />
    </Card>
  );
}
