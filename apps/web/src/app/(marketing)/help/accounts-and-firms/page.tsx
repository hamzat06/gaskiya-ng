import { MAX_ACCOUNTS, SUPPORT_EMAIL } from '@gaskiya/shared';
import type { Metadata } from 'next';
import { HelpArticle } from '@/components/marketing/help-page';

export const metadata: Metadata = {
  title: 'Several firms and accounts',
  description:
    'Belong to more than one firm, stay signed in to more than one email, and switch between them in Gaskiya.',
  alternates: { canonical: '/help/accounts-and-firms' },
};

export default function AccountsAndFirmsHelp() {
  return (
    <HelpArticle
      title="Several firms and accounts"
      intro="Many lawyers work with more than one firm. Gaskiya lets you keep all of them a click apart, without signing out."
    >
      <h2>Firms and accounts: the difference</h2>
      <ul>
        <li>
          <strong>An account</strong> is you: one email address and one password.
        </li>
        <li>
          <strong>A firm</strong> is a workspace with its own members, clients, cases and
          subscription. Each firm has its own web address, such as <em>yourfirm.gaskiya.ng</em>.
        </li>
      </ul>
      <p>
        One account can belong to many firms. The simplest set-up is to use the same email
        everywhere: then a single login covers every firm you work with.
      </p>

      <h2>Join another firm</h2>
      <ol>
        <li>Ask an Admin of that firm to invite the email you already use for Gaskiya.</li>
        <li>
          Open the firm switcher at the top of the side menu. The invite shows under{' '}
          <strong>Invites for you</strong>. Choose <strong>Join</strong>. (Opening the link in the
          invite email works too.)
        </li>
        <li>
          Not sure which email to give the Admin? Open the firm switcher, choose{' '}
          <strong>Add a firm</strong>, and under <strong>I&apos;ve been invited</strong> use{' '}
          <strong>Copy</strong> next to your email.
        </li>
        <li>The firm now shows in your firm switcher with your other firms.</li>
      </ol>
      <p>Invites expire after 7 days. If yours has, ask the Admin to send a new one.</p>

      <h2>Start a firm of your own</h2>
      <p>
        Open the firm switcher, choose <strong>Add a firm</strong>, then{' '}
        <strong>Create a firm</strong>. The new firm is separate from your other firms, with its own
        members, cases and subscription.
      </p>

      <h2>Switch between firms</h2>
      <p>
        Open the firm switcher at the top of the side menu (on a phone, open the menu first) and
        pick a firm. Each firm opens at its own address, so you can also keep two firms open in two
        browser tabs at the same time.
      </p>

      <h2>Stay signed in to another email</h2>
      <p>
        If a firm invited a different email, for example your chambers address, you don&apos;t need
        to sign out. You can be signed in to up to {MAX_ACCOUNTS} accounts in the same browser.
      </p>
      <ol>
        <li>
          Open the firm switcher and choose <strong>Add a firm</strong>, then{' '}
          <strong>Sign in with another email</strong> (under{' '}
          <strong>I&apos;m already in a firm under another email</strong>). Your account menu (your
          name, top right) has <strong>Sign in with another email</strong> too.
        </li>
        <li>Log in with the other email and its password.</li>
        <li>
          Its firms now show in the firm switcher, listed under that email. Pick one to open it.
        </li>
      </ol>
      <p>
        If you open an invite while signed in as someone else, the invite page offers{' '}
        <strong>Log in as … too</strong>, which does the same thing.
      </p>

      <h3>When two of your accounts are in the same firm</h3>
      <p>
        Open your account menu and, under <strong>Use this firm as</strong>, pick the email you want
        to work as. The firm reloads as that account, and this browser remembers your choice for
        that firm. You can also pick the firm under the other email in the firm switcher.
      </p>

      <h2>Log out</h2>
      <ul>
        <li>
          <strong>Log out of this account</strong> signs out only the account you are working as.
          Your other accounts stay signed in, and Gaskiya takes you to one of their firms.
        </li>
        <li>
          <strong>Log out of all accounts</strong> signs out every account in this browser.
        </li>
      </ul>
      <p>
        On a shared or borrowed computer, always use <strong>Log out of all accounts</strong> when
        you finish. To see and end your sessions on other devices, open your account menu and choose{' '}
        <strong>Sessions</strong>.
      </p>

      <h2>Still stuck?</h2>
      <p>
        Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> and tell us which firm and
        email address it&apos;s about. Never send your password: we will never ask for it.
      </p>
    </HelpArticle>
  );
}
