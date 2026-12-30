import { CONTACTS, GRACE_DAYS } from '@gaskiya/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { CompanyDetails, LegalPage } from '@/components/marketing/legal-page';

export const metadata: Metadata = {
  title: 'Terms of service',
  description: 'The terms for using Gaskiya, practice-management software for Nigerian law firms.',
  alternates: { canonical: '/terms' },
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of service" updated="29 December 2026">
      <p>
        These terms apply when a law firm (“the firm”, “you”) and the people it invites use Gaskiya
        (“we”, “us”). By creating an account or accepting an invitation you agree to them.
      </p>

      <h2>1. Accounts</h2>
      <ul>
        <li>Each person uses their own account and keeps their password private.</li>
        <li>
          The person who creates a firm becomes its first admin. Admins invite and remove members,
          choose roles and manage billing, and are responsible for who has access.
        </li>
        <li>You must give accurate details and verify your email address.</li>
      </ul>

      <h2>2. Free trial</h2>
      <p>
        A new firm gets 14 days with every feature, no card needed. If no plan is chosen by the end
        of the trial, the firm becomes read-only: members can still sign in and see everything, but
        can’t add or change anything until the firm pays.
      </p>

      <h2>3. Plans and payment</h2>
      <ul>
        <li>
          Plans are charged monthly or yearly in naira, in advance, by card through Paystack. Prices
          are on the <Link href="/pricing">pricing page</Link>.
        </li>
        <li>Plans renew automatically at the end of each period until cancelled.</li>
        <li>
          Choosing a plan during the trial does not shorten the trial: the first paid period starts
          when the trial ends.
        </li>
        <li>
          Moving to a bigger plan takes effect at once, and we charge the difference for the rest of
          the current period. Moving to a smaller plan, or between monthly and yearly, takes effect
          from the next billing date.
        </li>
        <li>
          Each plan has a limit on people and storage. If you move to a plan with fewer places than
          you use, an admin chooses who to remove before the plan starts.
        </li>
        <li>
          If a renewal payment fails, the firm has {GRACE_DAYS} days to pay. After that it becomes
          read-only until payment succeeds.
        </li>
        <li>
          You can cancel at any time. You keep access until the end of the period you have paid for.
          We don’t refund part-periods.
        </li>
        <li>
          Firms on a paid plan can add storage packs. Each pack is billed separately from the plan,
          to the plan’s card, on its own monthly or yearly cycle starting the day it is bought, and
          renews until an admin stops it. Founding firm discounts don’t apply to packs.
        </li>
        <li>
          A stopped pack keeps counting until the end of the period paid for, then ends. We don’t
          refund part-periods of a pack. An admin can’t stop a pack while the firm would then store
          more than its limit allows: free space first.
        </li>
        <li>We will give admins at least 30 days’ notice by email before changing a price.</li>
      </ul>

      <h2>4. Your data</h2>
      <ul>
        <li>
          Your firm owns the records it puts into Gaskiya. We use them only to provide the service,
          as described in our <Link href="/privacy">privacy policy</Link>.
        </li>
        <li>
          You are responsible for having the right to store your clients’ information, and for your
          professional duties of confidentiality.
        </li>
        <li>
          Deleted items stay in Trash for 30 days and can be restored, then they are removed for
          good.
        </li>
      </ul>

      <h2>5. Acceptable use</h2>
      <p>
        Don’t use Gaskiya to break the law, to store content you have no right to hold, or to try to
        reach another firm’s data, overload the service or get around its limits.
      </p>

      <h2>6. Reminders are an aid</h2>
      <p>
        Hearing reminders and summaries help you keep track, but they depend on the dates entered
        and on email delivery. You remain responsible for knowing your court dates and meeting your
        deadlines.
      </p>

      <h2>7. Availability and changes</h2>
      <p>
        We work to keep Gaskiya available and your data safe, but we can’t promise it will never be
        interrupted. We may improve or change features. If a change takes away something you rely
        on, we will tell admins in advance.
      </p>

      <h2>8. Liability</h2>
      <p>
        To the extent the law allows, we are not liable for indirect losses, and our total liability
        in any 12 months is limited to the fees your firm paid us in that period.
      </p>

      <h2>9. Ending the agreement</h2>
      <p>
        You can stop using Gaskiya at any time. We may suspend an account that breaks these terms
        after telling its admins, unless the matter is urgent.
      </p>

      <h2>10. Law</h2>
      <p>
        These terms are governed by the laws of the Federal Republic of Nigeria, and the Nigerian
        courts have jurisdiction.
      </p>

      <h2>11. Contact</h2>
      <p>
        Questions about these terms: <a href={`mailto:${CONTACTS.support}`}>{CONTACTS.support}</a>.
      </p>
      <CompanyDetails />
    </LegalPage>
  );
}
