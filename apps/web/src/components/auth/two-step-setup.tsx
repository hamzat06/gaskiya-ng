'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  type BackupCodesResponse,
  EnableTwoStepBody,
  type TwoStepSetupResponse,
} from '@gaskiya/shared';
import { Check, Copy, Download, KeyRound } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api, ApiError } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

type Values = z.input<typeof EnableTwoStepBody>;

/** "ABCD EFGH …": the key in groups of four, easier to type into an app. */
const grouped = (s: string) => s.match(/.{1,4}/g)?.join(' ') ?? s;

/**
 * Setting up two-step login: scan (or type) the key, confirm one code, then save the backup
 * codes. Used after sign-up, in Settings → Your account, and when a firm requires it.
 */
export function TwoStepSetup({
  onDone,
  secondaryAction,
}: {
  /** After the backup codes are saved. */
  onDone: () => void;
  /** E.g. "Skip for now" at sign-up, or "Cancel" in settings. */
  secondaryAction?: React.ReactNode;
}) {
  const [setup, setSetup] = useState<TwoStepSetupResponse | null>(null);
  const [qr, setQr] = useState('');
  const [loadError, setLoadError] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);

  // Each start makes a new key on the server and replaces the last one. Only the newest
  // answer may be shown: an older one would show a key the server no longer accepts.
  const latest = useRef(0);
  const start = async () => {
    const mine = ++latest.current;
    setLoadError('');
    setSetup(null);
    setQr('');
    try {
      const s = await api<TwoStepSetupResponse>('/me/two-step/setup', { method: 'POST' });
      const image = await QRCode.toDataURL(s.otpauthUrl, { margin: 1, width: 220 });
      if (mine !== latest.current) return;
      setSetup(s);
      setQr(image);
    } catch (err) {
      if (mine !== latest.current) return;
      setLoadError(err instanceof ApiError ? err.message : 'Could not start the setup. Try again.');
    }
  };
  // Ask once per screen. React runs effects twice in development, and two starts would race.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, []);

  if (codes) return <BackupCodes codes={codes} onDone={onDone} />;

  return (
    <div className="space-y-5">
      {loadError ? (
        <Alert>
          {loadError}{' '}
          <Button variant="link" type="button" onClick={start}>
            Try again
          </Button>
        </Alert>
      ) : null}
      <ol className="space-y-5">
        <li className="space-y-3">
          <p className="font-medium">
            1. Open an authenticator app on your phone and scan this code.
          </p>
          <p className="text-sm text-muted-foreground">
            Google Authenticator, Microsoft Authenticator, 1Password or any similar app works.
          </p>
          <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-start">
            <div className="flex size-[180px] shrink-0 items-center justify-center rounded-lg bg-white">
              {qr ? (
                <img
                  src={qr}
                  width={180}
                  height={180}
                  alt="QR code to add Gaskiya to your authenticator app"
                />
              ) : (
                <span className="text-sm text-muted-foreground">Loading…</span>
              )}
            </div>
            <div className="min-w-0 space-y-1 text-sm">
              <p className="text-muted-foreground">Can’t scan it? Type this key into the app:</p>
              <p
                className="font-mono text-base break-all text-foreground"
                data-testid="two-step-key"
              >
                {setup ? grouped(setup.secret) : '…'}
              </p>
              <p className="text-muted-foreground">Choose “time-based” if the app asks.</p>
            </div>
          </div>
        </li>
        <li className="space-y-3">
          <p className="font-medium">2. Enter the 6-digit code the app shows.</p>
          <ConfirmCode onEnabled={setCodes} disabled={!setup} secondaryAction={secondaryAction} />
        </li>
      </ol>
    </div>
  );
}

function ConfirmCode({
  onEnabled,
  disabled,
  secondaryAction,
}: {
  onEnabled: (codes: string[]) => void;
  disabled: boolean;
  secondaryAction?: React.ReactNode;
}) {
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState } = useForm<Values>({
    resolver: zodResolver(EnableTwoStepBody),
  });
  const { errors, isSubmitting } = formState;
  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      const r = await api<BackupCodesResponse>('/me/two-step/enable', { body: values });
      onEnabled(r.backupCodes);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {formError ? <Alert>{formError}</Alert> : null}
      <Field id="two-step-code" label="Code from the app" error={errors.code?.message}>
        <Input
          placeholder="Enter the 6-digit code"
          id="two-step-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          className="max-w-48 text-center text-xl tracking-[0.3em]"
          aria-invalid={!!errors.code}
          {...register('code')}
        />
      </Field>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
        {secondaryAction}
        <Button type="submit" disabled={disabled || isSubmitting} className="sm:ml-auto">
          <KeyRound aria-hidden /> {isSubmitting ? 'Checking…' : 'Turn on two-step login'}
        </Button>
      </div>
    </form>
  );
}

/** Shown once after turning it on, and after making new codes. */
export function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = `Gaskiya backup codes. Each works once.\n\n${codes.join('\n')}\n`;
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), {
      href: url,
      download: 'gaskiya-backup-codes.txt',
    });
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-4">
      <Alert tone="success">Two-step login is on.</Alert>
      <div>
        <h3 className="font-medium">Save your backup codes</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          If you lose your phone, each code lets you log in once. Keep them somewhere safe, away
          from your phone. You won’t see them again.
        </p>
      </div>
      <ul
        aria-label="Backup codes"
        className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/40 p-4 font-mono text-base"
      >
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={copy}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button type="button" variant="outline" onClick={download}>
          <Download aria-hidden /> Download
        </Button>
      </div>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 text-sm font-medium">
        <input
          type="checkbox"
          className="size-4 accent-emerald-strong"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
        />
        I’ve saved my backup codes
      </label>
      <Button type="button" className="w-full sm:w-auto" disabled={!saved} onClick={onDone}>
        Done
      </Button>
    </div>
  );
}
