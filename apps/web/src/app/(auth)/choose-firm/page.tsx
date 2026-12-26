'use client';
import type { AuthResult, MeResponse } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { goAfterAuth } from '@/lib/after-auth';
import { api, ApiError, goToLogin } from '@/lib/api';

const ROLE = { ADMIN: 'Admin', LAWYER: 'Lawyer', STAFF: 'Staff' } as const;

function Chooser() {
  const next = useSearchParams().get('next');
  const [error, setError] = useState('');
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('/me') });

  if (me.error instanceof ApiError && me.error.status === 401) goToLogin();

  const pick = async (firmId: string) => {
    setError('');
    try {
      const result = await api<AuthResult>('/auth/switch-firm', { body: { firmId } });
      goAfterAuth(result, { next });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    }
  };

  return (
    <AuthCard title="Choose a firm" subtitle="You belong to more than one firm.">
      {error ? <Alert className="mb-4">{error}</Alert> : null}
      {me.isLoading ? <p className="text-sm text-muted-foreground">Loading your firms…</p> : null}
      <ul className="space-y-2">
        {me.data?.firms.map((f) => (
          <li key={f.firmId}>
            <button
              type="button"
              onClick={() => pick(f.firmId)}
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
