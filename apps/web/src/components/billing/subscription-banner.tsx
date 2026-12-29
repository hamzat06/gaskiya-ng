'use client';
import {
  type CurrentFirmResponse,
  formatDate,
  storageToFreeText,
  TRIAL_BANNER_DAYS,
} from '@gaskiya/shared';
import { AlertTriangle, Clock, Lock } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';

const DAY = 24 * 3600 * 1000;

/** Whole days left until `iso`, counting today's remainder as a day. */
export function daysLeft(iso: string, now = Date.now()): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now) / DAY));
}

type Banner = {
  tone: 'info' | 'warning' | 'danger';
  text: string;
  action?: { href: string; label: string };
};

/**
 * What the shell says about the subscription (SPEC "Plans"): trial days left from day 10, a failed
 * payment's grace, a cancelled plan's end, and read-only once it has ended. Admins get the button;
 * everyone else is told who can fix it.
 */
export function bannerFor(firm: CurrentFirmResponse, now = Date.now()): Banner | null {
  const admin = firm.membership.role === 'ADMIN';
  const billing = { href: '/settings/billing', label: 'Choose a plan' };
  switch (firm.subscriptionStatus) {
    case 'TRIAL': {
      // Admins only (the API sends it to them): more stored than the plan after the trial allows.
      const t = firm.trialStorage;
      if (t)
        return {
          tone: 'warning',
          text: `Your free trial ends on ${formatDate(firm.trialEndsAt)}. ${storageToFreeText({
            plan: t.plan,
            storage: { usedBytes: t.usedBytes, limitBytes: t.limitBytes, packBytes: 0 },
            storageToFreeBytes: t.usedBytes - t.limitBytes,
          })}`,
          action: { href: '/trash', label: 'Free space in Trash' },
        };
      const left = daysLeft(firm.trialEndsAt, now);
      if (left > TRIAL_BANNER_DAYS) return null;
      const when =
        left <= 1 ? 'Your free trial ends today' : `${left} days left in your free trial`;
      return {
        tone: 'info',
        text: admin
          ? `${when}. Choose a plan to keep everything working.`
          : `${when}. Ask an Admin to choose a plan.`,
        action: admin ? billing : undefined,
      };
    }
    case 'GRACE':
      return {
        tone: 'warning',
        text: `Your last payment didn't go through. Gaskiya keeps working until ${formatDate(firm.graceUntil ?? firm.trialEndsAt)}${admin ? '.' : '. Ask an Admin to pay.'}`,
        action: admin ? { href: '/settings/billing', label: 'Pay now' } : undefined,
      };
    case 'CANCELLED':
      return admin && firm.currentPeriodEnd
        ? {
            tone: 'warning',
            text: `Your plan is cancelled and ends on ${formatDate(firm.currentPeriodEnd)}.`,
            action: { href: '/settings/billing', label: 'Keep my plan' },
          }
        : null;
    case 'EXPIRED':
      return {
        tone: 'danger',
        text: admin
          ? "Your firm's subscription has ended, so Gaskiya is read-only."
          : "Your firm's subscription has ended, so Gaskiya is read-only. Ask an Admin to choose a plan.",
        action: admin ? billing : { href: '/plan-ended', label: 'What this means' },
      };
    default:
      return null;
  }
}

const STYLE = {
  info: 'border-info-fg/20 bg-info-bg text-info-fg',
  warning: 'border-warning-fg/20 bg-warning-bg text-warning-fg',
  danger: 'border-danger-fg/20 bg-danger-bg text-danger-fg',
};
const ICON = { info: Clock, warning: AlertTriangle, danger: Lock };

export function SubscriptionBanner({ firm }: { firm: CurrentFirmResponse }) {
  const b = bannerFor(firm);
  if (!b) return null;
  const Icon = ICON[b.tone];
  return (
    <div
      role={b.tone === 'info' ? 'status' : 'alert'}
      aria-label="Subscription"
      className={cn('border-b px-4 py-2.5 text-sm sm:px-6 lg:px-8', STYLE[b.tone])}
    >
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-3 gap-y-1">
        <Icon className="size-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1 font-medium">{b.text}</p>
        {b.action ? (
          <Link
            href={b.action.href}
            className="font-semibold whitespace-nowrap underline underline-offset-2 hover:no-underline"
          >
            {b.action.label}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
