import { PAID_PLANS, PLAN_LABEL, PLANS, STORAGE_PACKS, formatNaira } from '@gaskiya/shared';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { EnterpriseBand } from '@/components/billing/enterprise-band';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const GB = 1024 ** 3;

function seats(n: number | null) {
  if (n === null) return 'Unlimited people';
  return n === 1 ? '1 person' : `Up to ${n} people`;
}
/** "Add 25 GB for ₦5,000 a month or 100 GB for ₦15,000 a month", from the pack config. */
const PACK_OFFER = Object.values(STORAGE_PACKS)
  .map((p) => `${p.bytes / GB} GB for ${formatNaira(p.priceKobo.MONTHLY)} a month`)
  .join(' or ');

function storage(bytes: number | null) {
  return bytes === null ? 'Unlimited storage' : `${bytes / GB} GB document storage`;
}

/**
 * Plan cards with a monthly / annual switch. Prices and limits come from @gaskiya/shared.
 * Rendered on the server; the switch is two radio buttons and CSS (no browser code), so the
 * public pages don't download the shared schemas.
 */
export function PricingTable({
  headingLevel = 2,
  founding,
}: {
  headingLevel?: 2 | 3;
  /** The founding band (server-rendered), shown above Enterprise when there is one. */
  founding?: React.ReactNode;
}) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  // Shown for one billing period: the other one's text is hidden by the radio's :checked state.
  const monthly = 'group-has-[[value=ANNUAL]:checked]/pricing:hidden';
  const yearly = 'hidden group-has-[[value=ANNUAL]:checked]/pricing:inline';

  return (
    <div className="group/pricing">
      <fieldset className="mx-auto mb-10 w-fit">
        <legend className="sr-only">Billing period</legend>
        <div className="inline-flex rounded-lg border border-border-strong bg-card p-1">
          {(['MONTHLY', 'ANNUAL'] as const).map((value) => (
            <label
              key={value}
              className="group/opt inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-4 text-sm font-medium text-foreground hover:bg-muted has-checked:bg-evergreen has-checked:text-ivory has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
            >
              <input
                type="radio"
                name="interval"
                value={value}
                defaultChecked={value === 'MONTHLY'}
                className="sr-only"
              />
              {value === 'MONTHLY' ? 'Monthly' : 'Annual'}
              {value === 'ANNUAL' ? (
                <span className="rounded-full bg-success-bg px-2 py-0.5 text-xs text-success-fg group-has-checked/opt:bg-white/15 group-has-checked/opt:text-ivory">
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
                <span className={monthly}>
                  <span className="font-display text-4xl font-semibold xl:text-3xl">
                    {formatNaira(priceKobo!.MONTHLY)}
                  </span>{' '}
                  <span className="whitespace-nowrap text-muted-foreground">a month</span>
                </span>
                <span className={yearly}>
                  <span className="font-display text-4xl font-semibold xl:text-3xl">
                    {formatNaira(priceKobo!.ANNUAL)}
                  </span>{' '}
                  <span className="whitespace-nowrap text-muted-foreground">a year</span>
                </span>
              </p>
              <p className="mt-1 min-h-5 text-sm text-muted-foreground">
                <span className={monthly}>or {formatNaira(priceKobo!.ANNUAL)} a year</span>
                <span className={yearly}>
                  {formatNaira(Math.round(priceKobo!.ANNUAL / 12 / 100) * 100)} a month, paid yearly
                </span>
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

      <p className="mt-5 text-center text-sm text-muted-foreground">
        More than {PLANS.CHAMBERS.seats} people? {PLAN_LABEL.FIRM} covers up to {PLANS.FIRM.seats}.
      </p>
      <p className="mt-2 text-center text-sm text-muted-foreground">
        Need more storage? Add {PACK_OFFER} on any paid plan.
      </p>

      {founding ? <div className="mt-5">{founding}</div> : null}

      <div className="mt-5">
        <EnterpriseBand headingLevel={headingLevel} />
      </div>
    </div>
  );
}
