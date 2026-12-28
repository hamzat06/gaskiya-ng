'use client';
import { type AuthResult, AuthenticatorCode, BackupCode, type MyFirm } from '@gaskiya/shared';
import { useId, useState } from 'react';
import { TwoStepSetup } from '@/components/auth/two-step-setup';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { api, ApiError } from '@/lib/api';

type Step = 'setup' | 'password' | 'code';

/**
 * Signing this browser in to another of your firms (decision 28 Dec 2026, Slack style): your
 * password, then the two-step code unless this device is remembered. A firm whose Admins require
 * two-step login first asks you to set it up, even if your other firms don't.
 */
export function FirmSignInForm({
  firm,
  email,
  twoStepEnabled,
  onSignedIn,
  onCancel,
  account,
}: {
  firm: Pick<MyFirm, 'firmId' | 'name' | 'twoStepRequired'>;
  email: string;
  /** Another signed-in account of this browser (its slot), when it isn't the page's own. */
  account?: number;
  twoStepEnabled: boolean;
  onSignedIn: (result: AuthResult) => void;
  onCancel?: () => void;
}) {
  const [step, setStep] = useState<Step>(
    firm.twoStepRequired && !twoStepEnabled ? 'setup' : 'password',
  );
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useBackup, setUseBackup] = useState(false);
  const [trust, setTrust] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId();

  const fail = (err: unknown) => {
    setBusy(false);
    if (!(err instanceof ApiError)) return setFormError('Something went wrong. Please try again.');
    if (err.code === 'TWO_STEP_REQUIRED') {
      setFormError('');
      return setStep('setup');
    }
    if (err.code === 'CODE_EXPIRED' || err.code === 'CODE_LOCKED') {
      // The code step timed out or locked: start again from the password.
      setCode('');
      setPassword('');
      setStep('password');
      return setFormError(err.message);
    }
    if (err.code === 'INVALID_CREDENTIALS' || err.code === 'CODE_INVALID')
      return setFieldError(err.message);
    setFormError(err.message);
  };

  const sendPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!password) return setFieldError('Enter your password');
    setFieldError('');
    setBusy(true);
    try {
      const result = await api<AuthResult>('/auth/firm-sign-in', {
        body: { firmId: firm.firmId, password },
        account,
      });
      if (result.next === 'two-step') {
        setBusy(false);
        setPassword('');
        return setStep('code');
      }
      onSignedIn(result);
    } catch (err) {
      fail(err);
    }
  };

  const sendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const parsed = (useBackup ? BackupCode : AuthenticatorCode).safeParse(code);
    if (!parsed.success) return setFieldError(parsed.error.issues[0]!.message);
    setFieldError('');
    setBusy(true);
    try {
      const body = useBackup
        ? { backupCode: parsed.data, trustDevice: trust }
        : { code: parsed.data, trustDevice: trust };
      onSignedIn(await api<AuthResult>('/auth/firm-sign-in/two-step', { body, account }));
    } catch (err) {
      fail(err);
    }
  };

  const cancel = onCancel ? (
    <Button type="button" variant="ghost" onClick={onCancel}>
      Cancel
    </Button>
  ) : null;

  if (step === 'setup' && account !== undefined) {
    // Setting up two-step here would set it up for this page's account, not this one.
    return (
      <div className="space-y-4">
        <Alert tone="info">
          {firm.name} requires two-step login. Open one of {email}’s firms, set it up in Settings →
          Your account, then sign in here.
        </Alert>
        {cancel}
      </div>
    );
  }

  if (step === 'setup') {
    return (
      <div className="space-y-4">
        <Alert tone="info">
          {firm.name} requires two-step login. Set it up, then sign in with your password and a
          code.
        </Alert>
        <TwoStepSetup onDone={() => setStep('password')} secondaryAction={cancel} />
      </div>
    );
  }

  if (step === 'code') {
    return (
      <form onSubmit={sendCode} noValidate className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {useBackup
            ? 'Enter one of the backup codes you saved when you set up two-step login.'
            : 'Open your authenticator app and enter the 6-digit code for Gaskiya.'}
        </p>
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
            value={code}
            onChange={(e) => setCode(e.target.value)}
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
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {cancel}
          <Button type="submit" disabled={busy}>
            {busy ? 'Checking…' : 'Sign in'}
          </Button>
        </div>
        <p className="text-center text-sm">
          <Button
            type="button"
            variant="link"
            onClick={() => {
              setUseBackup((b) => !b);
              setCode('');
              setFieldError('');
            }}
          >
            {useBackup ? 'Use a code from the app instead' : 'Lost your phone? Use a backup code'}
          </Button>
        </p>
      </form>
    );
  }

  return (
    <form onSubmit={sendPassword} noValidate className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Signing in as <span className="font-medium text-foreground">{email}</span>.
      </p>
      {formError ? <Alert>{formError}</Alert> : null}
      <Field id={`${id}-password`} label="Password" error={fieldError || undefined}>
        <PasswordInput
          id={`${id}-password`}
          autoFocus
          autoComplete="current-password"
          placeholder="Enter your password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={!!fieldError}
        />
      </Field>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {cancel}
        <Button type="submit" disabled={busy}>
          {busy ? 'Signing in…' : `Sign in to ${firm.name}`}
        </Button>
      </div>
    </form>
  );
}
