import { CONTACT_EMAIL, FOUNDING_DISCOUNT, MAX_FOUNDING_FIRMS } from '@gaskiya/shared';

const pct = (n: number) => `${Math.round(n * 100)}%`;

/**
 * Founding offer on pricing (decided 29 Dec 2026). Shown only with places left, which the API
 * gives only while FOUNDING_OFFER_PUBLIC is on (foundingPlacesLeft in lib/site.ts).
 */
export function FoundingBand({ placesLeft }: { placesLeft: number | null }) {
  if (!placesLeft) return null;
  return (
    <aside
      aria-labelledby="founding-offer"
      className="flex flex-col gap-4 rounded-xl border border-champagne/60 bg-card p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
    >
      <div>
        <h3
          id="founding-offer"
          className="text-sm font-semibold tracking-[0.14em] text-emerald-strong uppercase"
        >
          Founding firms
        </h3>
        <p className="mt-1.5 text-[1.0625rem]">
          {pct(FOUNDING_DISCOUNT.HALF)} off your first year, then {pct(FOUNDING_DISCOUNT.QUARTER)}{' '}
          off for as long as you stay subscribed.{' '}
          <strong>
            {placesLeft} of {MAX_FOUNDING_FIRMS} places left.
          </strong>
        </p>
      </div>
      <a
        href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Founding firm place')}`}
        className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-border-strong px-5 text-sm font-medium text-emerald-strong hover:bg-muted"
      >
        Ask us
      </a>
    </aside>
  );
}
