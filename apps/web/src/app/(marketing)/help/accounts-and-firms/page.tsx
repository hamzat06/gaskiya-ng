import { CONTACTS, MAX_ACCOUNTS } from '@gaskiya/shared';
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
        everywhere: one email and password for every firm you work with.
      </p>

      <h2>Signing in to each firm</h2>
      <p>
        Belonging to a firm doesn&apos;t sign you in to it everywhere. Each browser is signed in to
        the firms you signed in to on it, so a stolen or borrowed laptop doesn&apos;t open all of
        your firms at once.
      </p>
      <ul>
        <li>
          When you log in, you are signed in to one firm: your only firm, the firm whose link you
          opened, or the one you pick on <strong>Choose a firm</strong>.
        </li>
        <li>
          To add another of your firms on this browser, open the firm switcher and choose{' '}
          <strong>Add a firm</strong>. Your other firms are listed there. Choose{' '}
          <strong>Sign in</strong> and enter your password, then the code from your authenticator
          app if you use two-step login. If you chose &ldquo;Don&apos;t ask again on this
          device&rdquo;, only the password is asked.
        </li>
        <li>
          If a firm&apos;s Admins require two-step login, you set it up before you can sign in to
          that firm, even if your other firms don&apos;t require it.
        </li>
        <li>
          Opening a link to a firm you aren&apos;t signed in to here (for example from a hearing
          reminder) shows <strong>Sign in to</strong> that firm. Afterwards you land on the page the
          link pointed to.
        </li>
        <li>Once signed in, switching between your firms never asks again.</li>
      </ul>

      <h2>Join another firm</h2>
      <ol>
        <li>Ask an Admin of that firm to invite the email you already use for Gaskiya.</li>
        <li>
          Open the firm switcher at the top of the side menu. The invite shows under{' '}
          <strong>Invites for you</strong>. Choose <strong>Join</strong>. (Opening the link in the
          invite email works too.)
        </li>
        <li>
          The firm now shows in your firm switcher with your other firms. Joining signs this browser
          in to it.
        </li>
      </ol>
      <p>Invites expire after 7 days. If yours has, ask the Admin to send a new one.</p>

      <h2>Start a firm of your own</h2>
      <p>
        Open the firm switcher, choose <strong>Add a firm</strong>, then{' '}
        <strong>Sign in with another email</strong>. Under the login form, choose{' '}
        <strong>Create one with your current login</strong> and sign up with the email and password
        you already use. The new firm is separate from your other firms, with its own members, cases
        and subscription.
      </p>

      <h2>Switch between firms</h2>
      <p>
        Open the firm switcher at the top of the side menu (on a phone, open the menu first) and
        pick a firm. It lists the firms this browser is signed in to. Each firm opens at its own
        address, so you can also keep two firms open in two browser tabs at the same time.
      </p>

      <h2>Stay signed in to another email</h2>
      <p>
        If a firm invited a different email, for example your chambers address, you don&apos;t need
        to sign out. You can be signed in to up to {MAX_ACCOUNTS} accounts in the same browser.
      </p>
      <ol>
        <li>
          Open the firm switcher and choose <strong>Add a firm</strong>, then{' '}
          <strong>Sign in with another email</strong>. Or open your account menu (your name, top
          right) and choose <strong>Sign in with another email</strong>.
        </li>
        <li>Log in with the other email and its password.</li>
        <li>
          The firm it signed in to shows in the firm switcher, listed under that email. Its other
          firms are under <strong>Add a firm</strong>, each with <strong>Sign in</strong>.
        </li>
      </ol>
      <p>
        If you open an invite while signed in as someone else, the invite page offers{' '}
        <strong>Log in as … too</strong>, which does the same thing.
      </p>

      <h3>When two of your accounts are in the same firm</h3>
      <p>
        Sign in to the firm with both emails (<strong>Add a firm</strong> lists it under the email
        that isn&apos;t signed in to it yet). Then open your account menu and, under{' '}
        <strong>Use this firm as</strong>, pick the email you want to work as. The firm reloads as
        that account, and this browser remembers your choice for that firm. You can also pick the
        firm under the other email in the firm switcher.
      </p>

      <h2>Log out</h2>
      <ul>
        <li>
          <strong>Log out of this firm</strong> (when this browser is signed in to more than one of
          your firms) signs this browser out of the firm you are in. Your other firms stay signed
          in, and Gaskiya takes you to one of them.
        </li>
        <li>
          <strong>Log out of this account</strong> signs out only the account you are working as.
          Your other accounts stay signed in, and Gaskiya takes you to one of their firms.
        </li>
        <li>
          <strong>Log out of all accounts</strong> signs out every account in this browser. With one
          account it is called <strong>Log out of everything</strong>, or <strong>Log out</strong>{' '}
          when you are signed in to one firm.
        </li>
      </ul>
      <p>
        On a shared or borrowed computer, always use <strong>Log out of all accounts</strong> when
        you finish. To see and end your sessions on other devices, open your account menu and choose{' '}
        <strong>Sessions</strong>. Each session shows the firms it is signed in to.
      </p>

      <h2>Still stuck?</h2>
      <p>
        Email <a href={`mailto:${CONTACTS.support}`}>{CONTACTS.support}</a> and tell us which firm
        and email address it&apos;s about. Never send your password: we will never ask for it.
      </p>
    </HelpArticle>
  );
}
