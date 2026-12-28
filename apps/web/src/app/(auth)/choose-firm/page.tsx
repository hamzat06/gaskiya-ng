'use client';
import { type AuthResult, firmRedirect, type MeResponse, type MyFirm } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { goAfterAuth, openAs } from '@/lib/after-auth';
import { api, ApiError, goToLogin } from '@/lib/api';
import { firmUrl, WEB_URL } from '@/lib/urls';

const ROLE = { ADMIN: 'Admin', LAWYER: 'Lawyer', STAFF: 'Staff' } as const;

function Chooser() {
  const next = useSearchParams().get('next');
  const [error, setError] = useState('');
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('/me') });

  if (me.error instanceof ApiError && me.error.status === 401) goToLogin();

  const pick = async (firm: MyFirm) => {
    setError('');
    try {
      const result = await api<AuthResult>('/auth/switch-firm', { body: { firmId: firm.firmId } });
      goAfterAuth(result, { next });
    } catch (err) {
      // The one free pick after login is used up (or expired): that firm asks to sign in.
      if (err instanceof ApiError && err.code === 'FIRM_SIGN_IN_REQUIRED') {
        const to = firmRedirect(next, firm.slug, WEB_URL) ?? firmUrl(firm.slug);
        window.location.assign(me.data ? openAs(to, me.data.user.id) : to);
        return;
      }
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    }
  };

  // Came from a firm's link (e.g. a hearing reminder): open that firm, on that page.
  const linked = me.data?.firms.find((f) => firmRedirect(next, f.slug, WEB_URL));
  const auto = useRef(false);
  useEffect(() => {
    if (!linked || auto.current) return;
    auto.current = true;
    void pick(linked);
    // Once, when the firms arrive.
  }, [linked]);

  return (
    <AuthCard
      title={linked ? `Opening ${linked.name}…` : 'Choose a firm'}
      subtitle="Pick one to open. You can sign in to the others later from the firm switcher."
    >
      {error ? <Alert className="mb-4">{error}</Alert> : null}
      {me.isLoading ? <p className="text-sm text-muted-foreground">Loading your firms…</p> : null}
      <ul className="space-y-2">
        {me.data?.firms.map((f) => (
          <li key={f.firmId}>
            <button
              type="button"
              onClick={() => pick(f)}
              className="flex min-h-14 w-full items-center justify-between rounded-md border bg-white px-4 py-3 text-left hover:border-emerald-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>
                <span className="block font-medium">{f.name}</span>
                <span className="block text-sm text-muted-foreground">{f.slug}</span>
              </span>
              <span className="text-sm text-muted-foreground">{ROLE[f.role]}</span>
            </button>
          </li>
        ))}
      </ul>
    </AuthCard>
  );
}

export default function ChooseFirmPage() {
  return (
    <Suspense>
      <Chooser />
    </Suspense>
  );
}
