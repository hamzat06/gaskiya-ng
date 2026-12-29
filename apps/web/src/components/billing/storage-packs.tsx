'use client';
import {
  type BillingInterval,
  formatBytes,
  formatDate,
  formatNaira,
  INTERVAL_LABEL,
  packPriceKobo,
  STORAGE_PACKS,
  type StoragePackItem,
  type StoragePackSize,
  type StoragePacksResponse,
  type StoragePackStatus,
} from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { errorText } from '@/components/cases/data';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { ListSkeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

const SIZES: StoragePackSize[] = ['PACK_25GB', 'PACK_100GB'];
const per = (i: BillingInterval) => (i === 'MONTHLY' ? 'a month' : 'a year');
const every = (i: BillingInterval) => (i === 'MONTHLY' ? 'every month' : 'every year');

const STATUS: Record<StoragePackStatus, { word: string; tone: BadgeTone }> = {
  PENDING: { word: 'Paying', tone: 'info' },
  ACTIVE: { word: 'Renews', tone: 'success' },
  NON_RENEWING: { word: 'Ends', tone: 'neutral' },
  PAST_DUE: { word: 'Payment failed', tone: 'danger' },
  ENDED: { word: 'Ended', tone: 'outline' },
};

/** The status line under a pack, in words (CLAUDE.md: never colour alone). */
function packLine(p: StoragePackItem): string {
  const price = `${formatNaira(p.priceKobo)} ${per(p.interval)}`;
  switch (p.status) {
    case 'ACTIVE':
      return `${price} · renews ${formatDate(p.paidUntil!)}`;
    case 'NON_RENEWING':
      return `Won’t renew · counts until ${formatDate(p.paidUntil!)}`;
    case 'PAST_DUE':
      return `Renewal didn’t go through · counts until ${formatDate(p.graceUntil!)}`;
    case 'ENDED':
      return 'No longer counts';
    default:
      return 'Payment in progress';
  }
}

/**
 * Settings → Storage → Storage packs (SPEC "Storage packs"): +25 GB or +100 GB on top of the
 * plan, paid on the plan's card, each renewing on its own. Admins only (the page already is).
 */
export function StoragePacks() {
  const qc = useQueryClient();
  const packs = useQuery({
    queryKey: ['billing', 'packs'],
    queryFn: () => api<StoragePacksResponse>('/billing/packs'),
  });
  const [buying, setBuying] = useState(false);
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['billing', 'packs'] }),
      qc.invalidateQueries({ queryKey: ['storage'] }),
      qc.invalidateQueries({ queryKey: ['billing', 'payments'] }),
    ]);

  if (packs.error) return <Alert>{errorText(packs.error, 'Could not load storage packs.')}</Alert>;
  const d = packs.data;
  const current = d?.packs.filter((p) => p.status !== 'ENDED') ?? [];
  const ended = d?.packs.filter((p) => p.status === 'ENDED').slice(0, 5) ?? [];

  return (
    <Card>
      <CardHeader
        title="Storage packs"
        description="Extra storage on top of your plan, paid on your plan’s card. Each pack renews on its own until you stop it."
      />
      <CardContent className="space-y-4">
        {!d ? <ListSkeleton rows={2} /> : null}
        {d ? (
          <>
            {d.planBytes !== null ? (
              <p className="text-sm text-muted-foreground">
                Your plan includes {formatBytes(d.planBytes)}
                {d.packBytes ? `; packs add ${formatBytes(d.packBytes)}` : ''}.
                {d.limitBytes !== null ? ` Total: ${formatBytes(d.limitBytes)}.` : ''}
              </p>
            ) : null}
            {current.length ? (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {current.map((p) => (
                  <PackRow key={p.id} p={p} onChanged={refresh} />
                ))}
              </ul>
            ) : null}
            {d.cannotBuy ? (
              <Alert tone="info">
                {d.cannotBuy}{' '}
                {/Billing/.test(d.cannotBuy) ? (
                  <Link href="/settings/billing" className="font-medium underline">
                    Go to Billing
                  </Link>
                ) : null}
              </Alert>
            ) : d.packBytesLeft < STORAGE_PACKS.PACK_25GB.bytes ? (
              <Alert tone="info">
                Your firm has the most packs it can add (
                {formatBytes(d.maxPackBytes).replace('1000 GB', '1 TB')}). For more, talk to us
                about Enterprise in{' '}
                <Link href="/settings/billing" className="font-medium underline">
                  Billing
                </Link>
                .
              </Alert>
            ) : (
              <Button onClick={() => setBuying(true)}>Add a storage pack</Button>
            )}
            {ended.length ? (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">
                  Ended packs ({ended.length})
                </summary>
                <ul className="mt-2 space-y-1 text-muted-foreground">
                  {ended.map((p) => (
                    <li key={p.id}>
                      {STORAGE_PACKS[p.size].label}, {INTERVAL_LABEL[p.interval].toLowerCase()} ·
                      added {formatDate(p.createdAt)}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            <BuyDialog
              open={buying}
              onOpenChange={setBuying}
              data={d}
              onDone={async (p) => {
                await refresh();
                toast.success(
                  `${STORAGE_PACKS[p.size].label} added. Your firm can store more now.`,
                );
              }}
            />
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

function PackRow({ p, onChanged }: { p: StoragePackItem; onChanged: () => Promise<unknown> }) {
  const s = STATUS[p.status];
  const canStop = p.status === 'ACTIVE' || p.status === 'PAST_DUE';
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          {STORAGE_PACKS[p.size].label}
          <span className="font-normal text-muted-foreground">
            {INTERVAL_LABEL[p.interval].toLowerCase()}
          </span>
          <Badge tone={s.tone}>{s.word}</Badge>
        </p>
        <p className="text-[0.8125rem] text-muted-foreground">{packLine(p)}</p>
        {p.status === 'PAST_DUE' ? (
          <p className="text-[0.8125rem] text-muted-foreground">
            Paystack will try your card again.{' '}
            <Link href="/settings/billing" className="font-medium text-emerald-strong underline">
              Update your card
            </Link>
          </p>
        ) : null}
      </div>
      {canStop ? (
        <ConfirmDialog
          trigger={
            <Button variant="outline" size="sm">
              Stop renewing
            </Button>
          }
          title={`Stop renewing ${STORAGE_PACKS[p.size].label}?`}
          description={
            p.status === 'ACTIVE'
              ? `It still counts until ${formatDate(p.paidUntil!)}, then your firm’s storage goes down by ${formatBytes(p.bytes)}. Nothing more is charged.`
              : `It still counts until ${formatDate(p.graceUntil!)}, then your firm’s storage goes down by ${formatBytes(p.bytes)}.`
          }
          confirmLabel="Stop renewing"
          pendingLabel="Stopping…"
          onConfirm={async () => {
            await api(`/billing/packs/${p.id}/cancel`, { method: 'POST' });
            await onChanged();
            toast.success('The pack won’t renew.');
          }}
        />
      ) : null}
    </li>
  );
}

function BuyDialog({
  open,
  onOpenChange,
  data,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  data: StoragePacksResponse;
  onDone: (p: StoragePackItem) => Promise<void>;
}) {
  const [size, setSize] = useState<StoragePackSize>('PACK_25GB');
  const [interval, setInterval] = useState<BillingInterval>('MONTHLY');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fits = (s: StoragePackSize) => STORAGE_PACKS[s].bytes <= data.packBytesLeft;
  const chosen = fits(size) ? size : 'PACK_25GB';
  const price = packPriceKobo(chosen, interval);

  const buy = async () => {
    setBusy(true);
    setError('');
    try {
      const p = await api<StoragePackItem>('/billing/packs', {
        method: 'POST',
        body: { size: chosen, interval },
      });
      onOpenChange(false);
      await onDone(p);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setError('');
      }}
    >
      <DialogContent>
        <DialogHeader
          title="Add a storage pack"
          description="Billed from today, on its own date. Never prorated."
        />
        <DialogBody className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-sm font-medium">Size</legend>
            {SIZES.map((s) => (
              <Choice
                key={s}
                name="pack-size"
                checked={chosen === s}
                disabled={!fits(s)}
                onChange={() => setSize(s)}
                title={STORAGE_PACKS[s].label}
                detail={
                  fits(s)
                    ? `${formatNaira(packPriceKobo(s, 'MONTHLY'))} a month or ${formatNaira(packPriceKobo(s, 'ANNUAL'))} a year`
                    : 'Over your firm’s 1 TB of packs'
                }
              />
            ))}
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-sm font-medium">Pay</legend>
            {(['MONTHLY', 'ANNUAL'] as const).map((i) => (
              <Choice
                key={i}
                name="pack-interval"
                checked={interval === i}
                onChange={() => setInterval(i)}
                title={INTERVAL_LABEL[i]}
                detail={`${formatNaira(packPriceKobo(chosen, i))} ${per(i)}`}
              />
            ))}
          </fieldset>
          <p className="rounded-lg bg-muted px-3 py-2.5 text-sm">
            Pay <strong>{formatNaira(price)}</strong> now
            {data.card ? ` on ${data.card}` : ''}, then {every(interval)} until you stop it.
          </p>
          {error ? <Alert>{error}</Alert> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Not now
          </Button>
          <Button onClick={buy} disabled={busy}>
            {busy ? 'Paying…' : `Pay ${formatNaira(price)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A radio card: the label is the whole row (a big target on a phone). */
function Choice({
  name,
  checked,
  disabled,
  onChange,
  title,
  detail,
}: {
  name: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  title: string;
  detail: string;
}) {
  return (
    <label
      className={cn(
        'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
        checked ? 'border-emerald-strong bg-emerald-strong/5' : 'border-border-strong',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="size-4 accent-[#047857]"
      />
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-[0.8125rem] text-muted-foreground">{detail}</span>
      </span>
    </label>
  );
}
