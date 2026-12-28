'use client';
import type { OpsLoginStep, OpsSetupInfo } from '@gaskiya/shared';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { api, errorText } from '@/lib/api';

type Step = { kind: 'password' } | { kind: 'code' | 'setup'; ticket: string };

/** Password, then the two-step code every time; the first sign-in sets two-step up. */
export default function LoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [setup, setSetup] = useState<(OpsSetupInfo & { qr: string }) | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (step.kind !== 'setup' || setup) return;
    api<OpsSetupInfo>('/auth/setup', { body: { ticket: step.ticket } })
      .then(async (s) =>
        setSetup({ ...s, qr: await QRCode.toDataURL(s.otpauthUrl, { margin: 1, width: 200 }) }),
      )
      .catch((e: unknown) => setError(errorText(e)));
  }, [step, setup]);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (step.kind === 'password') {
        const r = await api<OpsLoginStep>('/auth/login', {
          body: { email: form.get('email'), password: form.get('password') },
        });
        setStep({ kind: r.next, ticket: r.ticket });
      } else {
        await api(step.kind === 'setup' ? '/auth/setup/confirm' : '/auth/code', {
          body: { ticket: step.ticket, code: String(form.get('code') ?? '').replace(/\s/g, '') },
        });
        router.replace('/');
      }
    } catch (err) {
      setError(errorText(err));
      if ((err as { code?: string }).code === 'CODE_EXPIRED') {
        setStep({ kind: 'password' });
        setSetup(null);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-evergreen px-4 py-10">
      <Card className="w-full max-w-sm p-6 sm:p-8">
        <p className="text-[0.6875rem] font-semibold tracking-[0.12em] text-emerald-strong uppercase">
          Gaskiya operator console
        </p>
        <h1 className="mt-2 font-display text-2xl font-semibold text-evergreen">
          {step.kind === 'password'
            ? 'Sign in'
            : step.kind === 'setup'
              ? 'Set up two-step login'
              : 'Enter your code'}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {step.kind === 'password'
            ? 'For Gaskiya staff. Firm accounts don’t work here.'
            : step.kind === 'setup'
              ? 'Two-step login is required. Scan this with your authenticator app, then enter the 6-digit code it shows.'
              : 'Open your authenticator app and enter the 6-digit code for Gaskiya Ops.'}
        </p>
        <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
          {error ? <Alert>{error}</Alert> : null}
          {step.kind === 'password' ? (
            <>
              <Field id="email" label="Email">
                <Input id="email" name="email" type="email" autoComplete="username" required />
              </Field>
              <Field id="password" label="Password">
                <PasswordInput
                  id="password"
                  name="password"
                  autoComplete="current-password"
                  required
                />
              </Field>
            </>
          ) : (
            <>
              {step.kind === 'setup' && setup ? (
                <div className="space-y-2 text-center">
                  <img
                    src={setup.qr}
                    alt="QR code for your authenticator app"
                    className="mx-auto size-44"
                  />
                  <p className="text-xs text-muted-foreground">Can’t scan? Type this key:</p>
                  <p className="font-mono text-sm break-all">
                    {setup.secret.match(/.{1,4}/g)?.join(' ')}
                  </p>
                </div>
              ) : null}
              <Field id="code" label="6-digit code">
                <Input
                  id="code"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={7}
                  required
                  autoFocus
                />
              </Field>
            </>
          )}
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? 'Checking…' : step.kind === 'password' ? 'Continue' : 'Sign in'}
          </Button>
          {step.kind !== 'password' ? (
            <button
              type="button"
              className="w-full text-center text-sm font-medium text-emerald-strong hover:underline"
              onClick={() => {
                setStep({ kind: 'password' });
                setSetup(null);
                setError('');
              }}
            >
              Start again
            </button>
          ) : null}
        </form>
      </Card>
    </main>
  );
}
