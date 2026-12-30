import {
  CONTACTS,
  GRACE_DAYS,
  PAID_PLANS,
  PLANS,
  formatNaira,
  planPriceKobo,
} from '@gaskiya/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Faq } from '@/components/marketing/faq';
import { FoundingBand } from '@/components/marketing/founding-band';
import { PricingTable } from '@/components/marketing/pricing-table';
import { foundingPlacesLeft } from '@/lib/site';

export const revalidate = 300;

/** "Solo ₦15,000, Chambers ₦25,000, Firm ₦45,000 and Pro ₦120,000", from PLANS. */
const prices = PAID_PLANS.map(
  (p) => `${PLANS[p].label} ${formatNaira(planPriceKobo(p, 'MONTHLY', 'FULL'))}`,
);
const priceList = `${prices.slice(0, -1).join(', ')} and ${prices.at(-1)}`;

export const metadata: Metadata = {
  title: 'Pricing',
  description: `Gaskiya plans for Nigerian law firms: ${priceList} a month, or two months free when you pay yearly. 14-day free trial.`,
  alternates: { canonical: '/pricing' },
};

export default async function PricingPage() {
  const placesLeft = await foundingPlacesLeft();
  return (
    <>
      <section className="mx-auto max-w-6xl px-4 pt-14 pb-16 sm:px-6 sm:pt-20 sm:pb-24">
        <div className="mx-auto mb-10 max-w-2xl text-center">
          <h1 className="font-display text-4xl font-semibold text-evergreen sm:text-5xl">
            Pricing
          </h1>
          <p className="mt-4 text-lg text-muted-foreground">
            Every plan starts with a 14-day free trial with all features. No card needed until you
            choose a plan.
          </p>
        </div>
        <PricingTable
          founding={placesLeft ? <FoundingBand placesLeft={placesLeft} /> : undefined}
        />
        <p className="mt-6 text-center text-sm text-muted-foreground">
          Prices are in naira. Payment is by card through Paystack.
        </p>
      </section>

      <section aria-labelledby="billing-faq" className="pb-16 sm:pb-24">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <h2 id="billing-faq" className="mb-6 font-display text-3xl font-semibold text-evergreen">
            Billing questions
          </h2>
          <Faq
            items={[
              {
                q: 'What happens when the trial ends?',
                a: 'If you haven’t chosen a plan, your firm becomes read-only. You can still log in and see everything, but you can’t add or change anything until you pay. Nothing is deleted.',
              },
              {
                q: 'If I pay during the trial, do I lose the days I have left?',
                a: 'No. Your first paid period starts when the trial ends.',
              },
              {
                q: 'Can I change plans later?',
                a: 'Yes. Moving up takes effect straight away, and you pay only the difference for the rest of your current period. Moving down, or switching between monthly and annual, takes effect from your next billing date.',
              },
              {
                q: 'What if a renewal payment fails?',
                a: `We email your admins and you have ${GRACE_DAYS} days to update your card. After that the firm becomes read-only until payment goes through.`,
              },
              {
                q: 'How do I cancel?',
                a: 'An admin can cancel in Settings → Billing. You keep full access until the end of the period you’ve paid for. We don’t give refunds for part of a period.',
              },
              {
                q: 'Who counts towards the people limit?',
                a: 'Every active member of the firm, and every invite that hasn’t been accepted yet. If you choose a plan with fewer places than you use, you pick who to remove before it starts.',
              },
              {
                q: 'Is two-step login included?',
                a: 'Yes, on every plan and during the trial. Admins can also require it for everyone in the firm.',
              },
              {
                q: 'Can I get a receipt or an invoice?',
                a: (
                  <>
                    Yes. Paystack emails a receipt for every payment, and admins can see past
                    payments in Settings → Billing. For an invoice, write to{' '}
                    <a
                      href={`mailto:${CONTACTS.billing}`}
                      className="text-emerald-strong underline"
                    >
                      {CONTACTS.billing}
                    </a>{' '}
                    from your billing email and we’ll send one.
                  </>
                ),
              },
            ]}
          />
          <p className="mt-6 text-sm text-muted-foreground">
            See also our{' '}
            <Link href="/terms" className="text-emerald-strong underline">
              terms of service
            </Link>
            .
          </p>
        </div>
      </section>
    </>
  );
}
