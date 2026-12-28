'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AcceptInviteNewBody,
  AnyPassword,
  type AuthResult,
  type InviteLookupResponse,
  type MeResponse,
  PASSWORD_MIN,
  ROLE_LABEL,
} from '@gaskiya/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { goAfterAuth } from '@/lib/after-auth';
import { api, ApiError } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; token: string; invite: InviteLookupResponse; me: MeResponse | null };

/**
 * gaskiya.ng/invite#<token>. The token sits in the URL fragment, which browsers never send to a
 * server, and is removed from the address bar as soon as it's read.
 */
export default function InvitePage() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    const token = window.location.hash.slice(1);
    if (token) history.replaceState(null, '', window.location.pathname);
    if (!token) {
      setState({
        kind: 'error',
        message: "This invite link isn't complete. Open it again from the email.",
      });
      return;
    }
    (async () => {
      try {
        const invite = await api<InviteLookupResponse>('/invites/lookup', {
          body: { token },
          noRefresh: true,
        });
        const me = await api<MeResponse>('/me').catch(() => null);
        setState({ kind: 'ready', token, invite, me });
      } catch (err) {
        setState({
          kind: 'error',
          message: err instanceof ApiError ? err.message : 'Could not open this invite. Try again.',
        });
      }
    })();
  }, []);

  if (state.kind === 'loading') {
    return (
      <AuthCard title="Opening your invite…">
        <p className="text-sm text-muted-foreground" role="status">
          One moment.
        </p>
      </AuthCard>
    );
  }
  if (state.kind === 'error') {
    return (
      <AuthCard title="This invite can't be used">
        <Alert>{state.message}</Alert>
      </AuthCard>
    );
  }

  const { invite, token, me } = state;
  const title = `Join ${invite.firmName}`;
  const subtitle = `${invite.invitedByName} invited ${invite.email} to join as ${ROLE_LABEL[invite.role]}.`;

  if (invite.status !== 'PENDING') {
    const text = {
      EXPIRED: `This invite has expired. Ask ${invite.invitedByName} to send a new one.`,
      CANCELLED: 'This invite was cancelled. Ask the firm if you still need access.',
      ACCEPTED: 'This invite has already been used.',
    }[invite.status];
    return (
      <AuthCard title={title} subtitle={subtitle}>
        <Alert>{text}</Alert>
        {invite.status === 'ACCEPTED' ? (
          <Button asChild className="mt-4 w-full">
            <Link href="/login">Log in</Link>
          </Button>
        ) : null}
      </AuthCard>
    );
  }

  if (!invite.accountExists) return <NewAccount token={token} title={title} subtitle={subtitle} />;
  if (me && me.user.email === invite.email)
    return <JoinAsMe token={token} title={title} subtitle={subtitle} />;
  if (me)
    return (
      <OtherAccount
        token={token}
        title={title}
        subtitle={subtitle}
        email={invite.email}
        myEmail={me.user.email}
      />
    );
  return <LoginToAccept token={token} email={invite.email} title={title} subtitle={subtitle} />;
}

type CardProps = { token: string; title: string; subtitle: string };

const NewAccountForm = AcceptInviteNewBody.omit({ token: true });
type NewValues = z.input<typeof NewAccountForm>;

function NewAccount({ token, title, subtitle }: CardProps) {
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState } = useForm<NewValues>({
    resolver: zodResolver(NewAccountForm),
  });
  const { errors, isSubmitting } = formState;
  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      goAfterAuth(
        await api<AuthResult>('/invites/accept-new', {
          body: { ...values, token },
          noRefresh: true,
        }),
        { offerTwoStep: true },
      );
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });
  return (
    <AuthCard title={title} subtitle={subtitle}>
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <p className="text-sm">Set your name and a password to join.</p>
        {formError ? <Alert>{formError}</Alert> : null}
        <Field id="fullName" label="Full name" error={errors.fullName?.message}>
          <Input
            placeholder="Enter your full name"
            id="fullName"
            autoComplete="name"
            aria-invalid={!!errors.fullName}
            {...register('fullName')}
          />
        </Field>
        <Field
          id="password"
          label="Password"
          hint={`At least ${PASSWORD_MIN} characters. A short sentence works well.`}
          error={errors.password?.message}
        >
          <PasswordInput
            placeholder="Create a password"
            id="password"
            autoComplete="new-password"
            aria-invalid={!!errors.password}
            {...register('password')}
          />
        </Field>
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Joining…' : 'Join the firm'}
        </Button>
      </form>
    </AuthCard>
  );
}

async function accept(token: string) {
  goAfterAuth(await api<AuthResult>('/invites/accept', { body: { token } }));
}

function JoinAsMe({ token, title, subtitle }: CardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <AuthCard title={title} subtitle={subtitle}>
      {error ? <Alert className="mb-4">{error}</Alert> : null}
      <Button
        className="w-full"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            await accept(token);
          } catch (err) {
            setBusy(false);
            setError(err instanceof ApiError ? err.message : 'Could not join. Try again.');
          }
        }}
      >
        {busy ? 'Joining…' : 'Join the firm'}
      </Button>
    </AuthCard>
  );
}

/**
 * Signed in, but as someone else. The invited account can be added alongside (Slack style), so
 * nobody has to log out of the firm they're in to accept.
 */
function OtherAccount({ myEmail, ...props }: CardProps & { email: string; myEmail: string }) {
  const [adding, setAdding] = useState(false);
  if (adding) return <LoginToAccept {...props} />;
  return (
    <AuthCard title={props.title} subtitle={props.subtitle}>
      <Alert tone="info">
        You&apos;re logged in as {myEmail}. This invite is for {props.email}.
      </Alert>
      <Button
        className="mt-4 w-full"
        onClick={() => {
          // The login below adds an account instead of replacing the one signed in.
          history.replaceState(null, '', `${window.location.pathname}?add-account=1`);
          setAdding(true);
        }}
      >
        Log in as {props.email} too
      </Button>
      <Button
        variant="outline"
        className="mt-3 w-full"
        onClick={async () => {
          await api('/auth/logout', { method: 'POST', noRefresh: true }).catch(() => undefined);
          window.location.reload();
        }}
      >
        Log out of {myEmail}
      </Button>
      <p className="mt-3 text-sm text-muted-foreground">
        If you log out, open the invite link from the email again.
      </p>
    </AuthCard>
  );
}

const LoginForm = z.object({ password: AnyPassword });
type LoginValues = z.input<typeof LoginForm>;

function LoginToAccept({ token, email, title, subtitle }: CardProps & { email: string }) {
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState } = useForm<LoginValues>({
    resolver: zodResolver(LoginForm),
  });
  const { errors, isSubmitting } = formState;
  const onSubmit = handleSubmit(async ({ password }) => {
    setFormError('');
    try {
      const login = await api<AuthResult>('/auth/login', {
        body: { email, password },
        noRefresh: true,
      });
      // Added as another account: accept the invite as that account.
      if (login.account !== undefined)
        history.replaceState(null, '', `${window.location.pathname}?account=${login.account}`);
      await accept(token);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });
  return (
    <AuthCard title={title} subtitle={subtitle}>
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <p className="text-sm">You already have a Gaskiya account. Log in to accept.</p>
        {formError ? <Alert>{formError}</Alert> : null}
        <Field id="email" label="Email">
          <Input id="email" type="email" value={email} readOnly autoComplete="username" />
        </Field>
        <Field id="password" label="Password" error={errors.password?.message}>
          <PasswordInput
            placeholder="Enter your password"
            id="password"
            autoComplete="current-password"
            aria-invalid={!!errors.password}
            {...register('password')}
          />
        </Field>
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Joining…' : 'Log in and join'}
        </Button>
        <p className="text-center text-sm">
          <Link href="/forgot-password" className="text-emerald-strong hover:underline">
            Forgot your password?
          </Link>
        </p>
      </form>
    </AuthCard>
  );
}
