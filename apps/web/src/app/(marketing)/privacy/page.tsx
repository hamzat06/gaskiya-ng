import { CONTACTS } from '@gaskiya/shared';
import type { Metadata } from 'next';
import { CompanyDetails, LegalPage } from '@/components/marketing/legal-page';
import { siteSettings } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Privacy policy',
  description:
    'How Gaskiya collects, uses and protects personal data for law firms and their clients.',
  alternates: { canonical: '/privacy' },
};

const mail = (address: string) => <a href={`mailto:${address}`}>{address}</a>;

export default function PrivacyPage() {
  const { umamiWebsiteId, demoVideoUrl } = siteSettings();
  // Bunny is named only while the demo video is hosted there (Bunny Stream).
  const bunnyVideo =
    !!demoVideoUrl &&
    /(\.|\/\/)(mediadelivery\.net|b-cdn\.net|bunny\.net)(\/|$)/.test(demoVideoUrl);
  return (
    <LegalPage title="Privacy policy" updated="30 December 2026">
      <p>
        Gaskiya is practice-management software for Nigerian law firms. This policy explains what
        personal data we handle, why, who we share it with and the rights you have under the Nigeria
        Data Protection Act 2023 (NDPA).
      </p>

      <h2>Who is responsible for what</h2>
      <p>
        <strong>Your account.</strong> For the details you give us to use Gaskiya (your name, email
        address and phone number), Gaskiya is the data controller.
      </p>
      <p>
        <strong>Your firm’s records.</strong> Clients, cases, parties, hearings, notes and documents
        are entered by a law firm, and that firm decides what goes in and why. For those records the
        firm is the controller and Gaskiya processes them on the firm’s behalf, only to provide the
        service. If you are a firm’s client and want to know what it holds about you, please contact
        the firm.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account details:</strong> full name, email address, optional phone number and a
          password, which we store only as a one-way hash. We never email, log or show passwords.
        </li>
        <li>
          <strong>Firm details:</strong> firm name, address, contact details, NBA number, logo and
          brand colour, entered by the firm’s admins.
        </li>
        <li>
          <strong>Firm records:</strong> whatever the firm enters about its clients and matters.
        </li>
        <li>
          <strong>Billing details:</strong> the plan, the billing email, and the card brand, last
          four digits and expiry date that Paystack returns. Paystack handles the full card number;
          it never reaches us.
        </li>
        <li>
          <strong>Sign-in records:</strong> for each signed-in session, the device’s browser
          description and IP address, so you can see your sessions and end them.
        </li>
        <li>
          <strong>Delivery records:</strong> which emails we sent, to whom and whether they were
          delivered.
        </li>
        <li>
          <strong>Error reports:</strong> technical details when something breaks. We don’t include
          the contents of your records in them.
        </li>
      </ul>

      <h2>Why we use it</h2>
      <ul>
        <li>To provide Gaskiya to you and your firm (the contract between us).</li>
        <li>
          To keep accounts secure, for example by verifying email addresses, detecting stolen
          sign-in tokens and limiting repeated attempts (our legitimate interests).
        </li>
        <li>To take payment and keep billing records (contract and legal obligations).</li>
        <li>
          To send the emails the service needs: verification codes, invitations, hearing reminders,
          daily summaries and billing notices. We don’t send marketing email without your consent.
        </li>
      </ul>

      <h2>Who we share it with</h2>
      <p>
        We don’t sell personal data. We use these service providers to run Gaskiya, each only for
        the purpose listed:
      </p>
      <ul>
        <li>
          <strong>Railway</strong>: hosting for the application and its database. The database is
          kept in the European Union (Railway’s EU West region, Amsterdam).
        </li>
        <li>
          <strong>Cloudflare</strong>: private storage for documents and for encrypted database
          backups, kept in the European Union.
        </li>
        <li>
          <strong>Resend</strong>: sending email, such as invitations, sign-in codes, reminders and
          billing notices. It receives each email’s address and contents.
        </li>
        <li>
          <strong>Sentry</strong>: error reports, so we can fix faults. We send technical details of
          the error and never the contents of a firm’s records.
        </li>
        <li>
          <strong>Paystack</strong>: card payments and subscriptions. Card details go to Paystack
          and never reach Gaskiya.
        </li>
        <li>
          <strong>Termii</strong>: SMS and WhatsApp messages, once those channels are switched on.
        </li>
        {bunnyVideo ? (
          <li>
            <strong>Bunny</strong>: playing our demo video, when you choose to watch it.
          </li>
        ) : null}
        {umamiWebsiteId ? (
          <li>
            <strong>Umami</strong>: counting visits to our public pages (not the app), without
            cookies.
          </li>
        ) : null}
      </ul>
      <p>
        Resend, Sentry, Paystack and Termii may store data outside Nigeria and outside the European
        Union. Where any provider stores data outside Nigeria, we rely on the safeguards the NDPA
        allows for transfers abroad.
      </p>

      <h2>How we protect it</h2>
      <ul>
        <li>Each firm’s records are kept apart from every other firm’s.</li>
        <li>
          Within a firm, lawyers and staff see only the cases they are assigned to. Admins see all
          of the firm’s cases.
        </li>
        <li>
          Documents are kept in private storage. Each download is checked and uses a link that
          expires after 5 minutes.
        </li>
        <li>Connections are encrypted, and sign-in cookies can’t be read by page scripts.</li>
      </ul>

      <h2>How long we keep it</h2>
      <ul>
        <li>
          Deleted clients, cases and documents stay in Trash for 30 days so they can be restored,
          then they are removed for good.
        </li>
        <li>Database backups are kept for 14 days.</li>
        <li>
          A firm’s records are kept while the firm has an account. If a firm leaves, contact us
          about exporting and deleting its records.
        </li>
        <li>
          When you close your personal account, we remove your email address and sign-in details.
          Your name may remain on notes and records you wrote, so the firm’s files stay accurate.
        </li>
      </ul>

      <h2>Cookies</h2>
      <p>
        We use only the cookies needed to keep you signed in. We don’t use advertising or tracking
        cookies.
      </p>
      {umamiWebsiteId ? (
        <p>
          We count visits to our public pages (this site, not the app or your firm’s pages) with
          Umami. It doesn’t use cookies or identify you: it records the page, where the visit came
          from, and the browser, device type and country.
        </p>
      ) : null}

      <h2>Your rights</h2>
      <p>
        Under the NDPA you can ask to see the personal data we hold about you, correct it, delete
        it, restrict or object to how we use it, or receive a copy to take elsewhere. Write to{' '}
        {mail(CONTACTS.privacy)}. We will reply within 30 days. If you are unhappy with our answer,
        you can complain to the Nigeria Data Protection Commission (NDPC).
      </p>

      <h2>Changes</h2>
      <p>
        If we change this policy in a way that matters, we will tell firm admins by email before the
        change takes effect.
      </p>

      <h2>Contact</h2>
      <p>
        Privacy questions and data requests: {mail(CONTACTS.privacy)}. Help with your account:{' '}
        {mail(CONTACTS.support)}. Anything else: {mail(CONTACTS.hello)}.
      </p>
      <p>
        To report a security issue, write to {mail(CONTACTS.security)} (also in our{' '}
        <a href="/.well-known/security.txt">security.txt</a>).
      </p>
      <CompanyDetails />
    </LegalPage>
  );
}
