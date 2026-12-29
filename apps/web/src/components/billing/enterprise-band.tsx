import { CONTACT_EMAIL } from '@gaskiya/shared';
import { Check } from 'lucide-react';
import { TalkToUsButton } from './talk-to-us-button';

/** Only what is already promised for Enterprise (SPEC plan table): nothing new. */
const LINES = [
  'More than 30 people',
  'Unlimited document storage',
  'Everything in Pro',
  'Onboarding and a support agreement',
];

export interface EnquiryPrefill {
  name: string;
  email: string;
  firmName: string;
}

/**
 * The Enterprise plan under the four plan cards: an evergreen band with a "Talk to us" form.
 * On the pricing table anyone can send it; on Settings → Billing it goes as the firm's Admin.
 * No client directive: on the public pages it renders on the server, and only the button runs in
 * the browser.
 */
export function EnterpriseBand({
  headingLevel = 2,
  prefill,
}: {
  headingLevel?: 2 | 3;
  /** Settings → Billing: the Admin's details, and the enquiry is sent as the firm. */
  prefill?: EnquiryPrefill;
}) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section
      aria-labelledby="enterprise-heading"
      className="@container relative overflow-hidden rounded-xl bg-evergreen text-ivory"
    >
      <div aria-hidden className="h-1 bg-champagne" />
      {/* Three columns only when the band itself is wide (Settings puts it in a narrow column). */}
      <div className="grid gap-6 p-6 sm:p-8 @4xl:grid-cols-[minmax(16rem,1fr)_auto_auto] @4xl:items-center @4xl:gap-10">
        <div>
          <p className="text-xs font-semibold tracking-[0.12em] text-champagne uppercase">
            For larger firms
          </p>
          <H id="enterprise-heading" className="mt-1 font-display text-2xl font-semibold">
            Enterprise
          </H>
          <p className="mt-2 max-w-md text-ivory/85">
            Priced for your firm. Tell us about your firm and we’ll put a plan together with you.
          </p>
        </div>
        <ul className="grid gap-2.5 text-sm @lg:grid-cols-2 @4xl:grid-cols-1">
          {LINES.map((line) => (
            <li key={line} className="flex gap-2.5">
              <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-champagne" />
              {line}
            </li>
          ))}
        </ul>
        <div className="flex flex-col items-start gap-2 @4xl:items-end">
          <TalkToUsButton prefill={prefill} />
          <p className="text-sm text-ivory/80">
            or email{' '}
            <a
              href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Gaskiya Enterprise')}`}
              className="font-medium text-ivory underline underline-offset-4"
            >
              {CONTACT_EMAIL}
            </a>
          </p>
        </div>
      </div>
    </section>
  );
}
