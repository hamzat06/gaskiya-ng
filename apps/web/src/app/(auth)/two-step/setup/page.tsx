'use client';
import type { TwoStepStatus } from '@gaskiya/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { AuthCard } from '@/components/auth/auth-card';
import { TwoStepSetup } from '@/components/auth/two-step-setup';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { apexUrl, safeNext } from '@/lib/urls';

/**
 * Straight after sign-up or joining by invite: "Protect your account", with Skip
 * (SPEC "Two-step login"). Already on, or not signed in: carry on to where they were going.
 */
function OfferSetup() {
  const then = safeNext(useSearchParams().get('then')) ?? apexUrl('/choose-firm');
  const [ready, setReady] = useState(false);
  const go = () => window.location.assign(then);

  useEffect(() => {
    api<TwoStepStatus>('/me/two-step')
      .then((s) => (s.enabled ? go() : setReady(true)))
      .catch(go);
  }, []);

  return (
    <AuthCard
      title="Protect your account"
      subtitle="Two-step login asks for a code from your phone after your password, so a stolen password alone can’t open your firm’s files. It takes about a minute."
    >
      {ready ? (
        <TwoStepSetup
          onDone={go}
          secondaryAction={
            <Button type="button" variant="ghost" onClick={go}>
              Skip for now
            </Button>
          }
        />
      ) : (
        <p className="text-sm text-muted-foreground">Loading…</p>
      )}
      {ready ? (
        <p className="mt-6 text-sm text-muted-foreground">
          You can turn it on later in Settings → Your account.
        </p>
      ) : null}
    </AuthCard>
  );
}

export default function TwoStepSetupPage() {
  return (
    <Suspense>
      <OfferSetup />
    </Suspense>
  );
}
