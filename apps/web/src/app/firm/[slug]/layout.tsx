'use client';
import type { CurrentFirmResponse, MeResponse, MyFirm } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect } from 'react';
import { AuthCard } from '@/components/auth/auth-card';
import { TwoStepSetup } from '@/components/auth/two-step-setup';
import { FirmClosedScreen } from '@/components/firm/close-firm';
import { FirmContext } from '@/components/firm/firm-context';
import { FirmSignInForm } from '@/components/firm/firm-sign-in';
import { AppShell, logout } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { api, ApiError, goToLogin } from '@/lib/api';
import { apexUrl, currentSlug } from '@/lib/urls';

export default function FirmLayout({ children }: { children: ReactNode }) {
  const firm = useQuery({
    queryKey: ['firm', 'current'],
    queryFn: () => api<CurrentFirmResponse>('/firms/current'),
    retry: false,
  });
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('/me'), retry: false });

  const error = firm.error ?? me.error;
  const code = error instanceof ApiError ? error.code : null;

  useEffect(() => {
    if (!(error instanceof ApiError)) return;
    if (error.status === 401) goToLogin();
    else if (code === 'EMAIL_NOT_VERIFIED') window.location.assign(apexUrl('/verify'));
  }, [error, code]);

  if (code === 'NO_FIRM_ACCESS') return <NoAccess />;
  if (code === 'FIRM_SIGN_IN_REQUIRED') {
    // A firm you belong to that this browser hasn't signed in to (e.g. from a reminder's link).
    const target = me.data?.firms.find((f) => f.slug === currentSlug());
    if (me.data && target) return <SignInToFirm firm={target} me={me.data} />;
    if (me.isPending) return <Loading />;
    return <NoAccess />;
  }
  if (code === 'TWO_STEP_REQUIRED') return <TwoStepRequired message={error!.message} />;
  if (
    error &&
    !(error instanceof ApiError && (error.status === 401 || code === 'EMAIL_NOT_VERIFIED'))
  ) {
    return (
      <AuthCard
        title="Something went wrong"
        subtitle="We couldn't load this firm. Check your connection and try again."
      >
        <Button className="w-full" onClick={() => window.location.reload()}>
          Try again
        </Button>
      </AuthCard>
    );
  }
  if (!firm.data || !me.data) return <Loading />;

  if (firm.data.closed) return <FirmClosedScreen firm={firm.data} me={me.data} />;

  return (
    <FirmContext.Provider value={{ firm: firm.data, me: me.data }}>
      <AppShell firm={firm.data} me={me.data}>
        {children}
      </AppShell>
    </FirmContext.Provider>
  );
}

function Loading() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background" role="status">
      <span className="inline-flex items-center gap-3 text-sm text-muted-foreground">
        <span
          className="size-4 animate-spin rounded-full border-2 border-emerald-strong/30 border-t-emerald-strong"
          aria-hidden
        />
        Loading…
      </span>
    </div>
  );
}

/**
 * "Sign in to Okafor & Co": password, then the code. Afterwards the same address loads again, so
 * a link from a reminder lands on the page it pointed to, never another site.
 */
function SignInToFirm({ firm, me }: { firm: MyFirm; me: MeResponse }) {
  return (
    <AuthCard
      title={`Sign in to ${firm.name}`}
      subtitle="You belong to this firm, but this browser isn't signed in to it yet."
      footer={
        <button
          type="button"
          onClick={() => void logout()}
          className="font-medium text-emerald-strong hover:underline"
        >
          Log out
        </button>
      }
    >
      <FirmSignInForm
        firm={firm}
        email={me.user.email}
        twoStepEnabled={me.user.twoStepEnabled}
        onSignedIn={() => window.location.reload()}
      />
    </AuthCard>
  );
}

/** The firm's Admins require two-step login and this account hasn't set it up yet. */
function TwoStepRequired({ message }: { message: string }) {
  return (
    <AuthCard title="Set up two-step login" subtitle={message}>
      <TwoStepSetup
        onDone={() => window.location.reload()}
        secondaryAction={
          <Button type="button" variant="ghost" onClick={() => void logout()}>
            Log out
          </Button>
        }
      />
    </AuthCard>
  );
}

function NoAccess() {
  return (
    <AuthCard
      title="You don't have access to this firm"
      subtitle="Ask the firm's admin for an invite, or log in with a different account."
    >
      <div className="grid gap-2">
        <Button asChild className="w-full">
          <a href={apexUrl('/login')}>Log in</a>
        </Button>
        <Button variant="ghost" className="w-full" onClick={() => void logout()}>
          Log out
        </Button>
      </div>
    </AuthCard>
  );
}
