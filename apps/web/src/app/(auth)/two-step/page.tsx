'use client';
import { type AuthResult, AuthenticatorCode, BackupCode } from '@gaskiya/shared';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useId, useState } from 'react';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { goAfterAuth } from '@/lib/after-auth';
import { api, ApiError } from '@/lib/api';

/** Login, step two: the code from the authenticator app, or a backup code. */
function TwoStepForm() {
  const next = useSearchParams().get('next');
  const [useBackup, setUseBackup] = useState(false);
  const [value, setValue] = useState('');
  const [trust, setTrust] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const [formError, setFormError] = useState('');
  /** The login timed out or was locked: only "log in again" helps. */
  const [dead, setDead] = useState(false);
  const [busy, setBusy] = useState(false);
  const id = useId();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const parsed = (useBackup ? BackupCode : AuthenticatorCode).safeParse(value);
    if (!parsed.success) return setFieldError(parsed.error.issues[0]!.message);
    setFieldError('');
    setBusy(true);
    try {
      const body = useBackup
        ? { backupCode: parsed.data, trustDevice: trust }
        : { code: parsed.data, trustDevice: trust };
      const result = await api<AuthResult>('/auth/two-step', { body, noRefresh: true });
      goAfterAuth(result, { next });
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError) {
        if (err.code === 'CODE_EXPIRED' || err.code === 'CODE_LOCKED') setDead(true);
        if (err.code === 'CODE_INVALID') setFieldError(err.message);
        else setFormError(err.message);
      } else {
        setFormError('Something went wrong. Please try again.');
      }
    }
  };

  const loginAgain = `/login${next ? `?next=${encodeURIComponent(next)}` : ''}`;

  return (
    <AuthCard
      title="Two-step login"
      subtitle={
        useBackup
          ? 'Enter one of the backup codes you saved when you set up two-step login.'
          : 'Open your authenticator app and enter the 6-digit code for Gaskiya.'
      }
      footer={
        <Link href={loginAgain} className="text-emerald-strong hover:underline">
          Back to log in
        </Link>
      }
    >
      {dead ? (
        <div className="space-y-4">
          <Alert>{formError}</Alert>
          <Button asChild className="w-full">
            <Link href={loginAgain}>Log in again</Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-4">
          {formError ? <Alert>{formError}</Alert> : null}
          <Field
            id={id}
            label={useBackup ? 'Backup code' : 'Code from the app'}
            error={fieldError || undefined}
          >
            <Input
              id={id}
              key={useBackup ? 'backup' : 'code'}
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              inputMode={useBackup ? 'text' : 'numeric'}
              autoComplete={useBackup ? 'off' : 'one-time-code'}
              autoCapitalize="none"
              spellCheck={false}
              maxLength={useBackup ? 12 : 7}
              placeholder={useBackup ? 'Enter a backup code' : 'Enter the 6-digit code'}
              className={useBackup ? 'font-mono text-lg' : 'text-center text-2xl tracking-[0.5em]'}
              aria-invalid={!!fieldError}
            />
          </Field>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 text-sm font-medium">
            <input
              type="checkbox"
              className="size-4 accent-emerald-strong"
              checked={trust}
              onChange={(e) => setTrust(e.target.checked)}
            />
            Don’t ask again on this device for 30 days
          </label>
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? 'Checking…' : 'Log in'}
          </Button>
          <p className="text-center text-sm">
            <Button
              type="button"
              variant="link"
              onClick={() => {
                setUseBackup((b) => !b);
                setValue('');
                setFieldError('');
              }}
            >
              {useBackup ? 'Use a code from the app instead' : 'Lost your phone? Use a backup code'}
            </Button>
          </p>
          {useBackup ? (
            <p className="text-center text-sm text-muted-foreground">
              No backup codes either? Ask an Admin at your firm to reset your two-step login.
            </p>
          ) : null}
        </form>
      )}
    </AuthCard>
  );
}

export default function TwoStepPage() {
  return (
    <Suspense>
      <TwoStepForm />
    </Suspense>
  );
}
