'use client';
import {
  type BillingInterval,
  CONTACT_EMAIL,
  PAID_PLANS,
  PLAN_LABEL,
  PLANS,
  formatNaira,
} from '@gaskiya/shared';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const GB = 1024 ** 3;

function seats(n: number | null) {
  if (n === null) return 'Unlimited people';
  return n === 1 ? '1 person' : `Up to ${n} people`;
}
function storage(bytes: number | null) {
  return bytes === null ? 'Unlimited storage' : `${bytes / GB} GB document storage`;
}

/** Plan cards with a monthly / annual switch. Prices and limits come from @gaskiya/shared. */
export function PricingTable({ headingLevel = 2 }: { headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  const [interval, setPeriod] = useState<BillingInterval>('MONTHLY');
  const annual = interval === 'ANNUAL';

  return (
    <div>
      <fieldset className="mx-auto mb-10 w-fit">
        <legend className="sr-only">Billing period</legend>
        <div className="inline-flex rounded-lg border border-border-strong bg-card p-1">
          {(['MONTHLY', 'ANNUAL'] as const).map((value) => (
            <label
              key={value}
              className={cn(
                'inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-4 text-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                interval === value ? 'bg-evergreen text-ivory' : 'text-foreground hover:bg-muted',
              )}
            >
              <input
                type="radio"
                name="interval"
                value={value}
                checked={interval === value}
                onChange={() => setPeriod(value)}
                className="sr-only"
              />
              {value === 'MONTHLY' ? 'Monthly' : 'Annual'}
              {value === 'ANNUAL' ? (
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-xs',
                    interval === value ? 'bg-white/15 text-ivory' : 'bg-success-bg text-success-fg',
                  )}
                >
                  2 months free
                </span>
              ) : null}
            </label>
          ))}
        </div>
      </fieldset>

      <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {PAID_PLANS.map((plan) => {
          const {
            badge,
            priceKobo,
            seats: n,
            storageBytes,
            cardLines,
            soonLines = [],
          } = PLANS[plan];
          const featured = !!badge;
          const price = priceKobo![interval];
          return (
            <li
              key={plan}
              className={cn(
                'relative flex flex-col rounded-xl border bg-card p-6',
                featured ? 'border-emerald-strong ring-1 ring-emerald-strong' : 'border-border',
              )}
            >
              {featured ? (
                <span className="absolute -top-3 left-6 rounded-full bg-emerald-strong px-3 py-0.5 text-xs font-medium text-white">
                  {badge}
                </span>
              ) : null}
              <H className="font-display text-xl font-semibold">{PLAN_LABEL[plan]}</H>
              <p className="mt-4">
                <span className="font-display text-4xl font-semibold xl:text-3xl">
                  {formatNaira(price)}
                </span>{' '}
                <span className="whitespace-nowrap text-muted-foreground">
                  {annual ? 'a year' : 'a month'}
                </span>
              </p>
              <p className="mt-1 min-h-5 text-sm text-muted-foreground">
                {annual
                  ? `${formatNaira(Math.round(price / 12 / 100) * 100)} a month, paid yearly`
                  : `or ${formatNaira(priceKobo!.ANNUAL)} a year`}
              </p>
              <ul className="mt-6 flex-1 space-y-3 text-sm">
                {[seats(n), storage(storageBytes), ...cardLines].map((line) => (
                  <li key={line} className="flex gap-2.5">
                    <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-emerald-strong" />
                    {line}
                  </li>
                ))}
                {soonLines.map((line) => (
                  <li key={line} className="pl-6.5 text-muted-foreground">
                    {line}{' '}
                    <span className="whitespace-nowrap rounded-full bg-muted px-2 py-0.5 text-xs text-foreground">
                      Coming soon
                    </span>
                  </li>
                ))}
              </ul>
              <Button asChild variant={featured ? 'default' : 'outline'} className="mt-8">
                <Link href="/signup">Start free trial</Link>
              </Button>
            </li>
          );
        })}
      </ul>

      <div className="mt-5 flex flex-col gap-4 rounded-xl border border-border bg-card p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <H className="font-display text-xl font-semibold">{PLAN_LABEL.ENTERPRISE}</H>
          <p className="mt-1 text-muted-foreground">
            More than 30 people, unlimited storage, and an onboarding and support agreement. Priced
            for your firm.
          </p>
        </div>
        <Button asChild variant="outline">
          <a href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Gaskiya Enterprise')}`}>
            Email {CONTACT_EMAIL}
          </a>
        </Button>
      </div>
    </div>
  );
}
