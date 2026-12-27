'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { api, ApiError } from '@/lib/api';

/**
 * Stand-in for Paystack's checkout when the API runs PAYMENTS_DRIVER=fake (local runs without a
 * key, and browser tests). The API refuses it with any other driver and in production.
 */
export default function TestCheckoutPage() {
  return (
    <Suspense>
      <TestCheckout />
    </Suspense>
  );
}

function TestCheckout() {
  const reference = useSearchParams().get('reference') ?? '';
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const finish = async (outcome: 'success' | 'failed') => {
    setBusy(true);
    setError('');
    try {
      await api('/billing/test-checkout', { method: 'POST', body: { reference, outcome } });
      router.replace(`/settings/billing?reference=${encodeURIComponent(reference)}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.');
      setBusy(false);
    }
  };
  return (
    <Card className="mx-auto max-w-md">
      <CardHeader
        title="Test checkout"
        description="No real money moves. This page stands in for Paystack while payments are in test mode."
        action={<Badge tone="outline">Test mode</Badge>}
      />
      <div className="space-y-4 border-t border-border px-5 py-5 sm:px-6">
        {error ? <Alert>{error}</Alert> : null}
        <p className="text-sm text-muted-foreground">
          Reference <span className="font-mono text-xs text-foreground">{reference}</span>
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            className="sm:flex-1"
            disabled={busy || !reference}
            onClick={() => finish('success')}
          >
            Pay (test card)
          </Button>
          <Button
            variant="outline"
            className="sm:flex-1"
            disabled={busy || !reference}
            onClick={() => finish('failed')}
          >
            Decline
          </Button>
        </div>
      </div>
    </Card>
  );
}
