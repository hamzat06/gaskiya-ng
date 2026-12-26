'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { type AuthResult, CloseAccountBody, ROLE_LABEL } from '@gaskiya/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { goAfterAuth } from '@/lib/after-auth';
import { api, ApiError } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { apexUrl } from '@/lib/urls';

export default function AccountPage() {
  const { firm, me } = useFirm();
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header>
        <h1 className="font-display text-2xl font-semibold text-evergreen">Your account</h1>
        <p className="text-sm text-muted-foreground">
          {me.user.fullName} · {me.user.email}
        </p>
      </header>
      <LeaveFirm firmName={firm.name} role={ROLE_LABEL[firm.membership.role]} />
      <CloseAccount firmCount={me.firms.length} />
    </div>
  );
}

function LeaveFirm({ firmName, role }: { firmName: string; role: string }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const leave = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await api<AuthResult>('/members/leave', { method: 'POST' });
      // One firm left: make it the session's active firm before going there.
      if (result.next === 'firm' && result.firm) {
        goAfterAuth(
          await api<AuthResult>('/auth/switch-firm', { body: { firmId: result.firm.id } }),
        );
      } else {
        goAfterAuth(result);
      }
    } catch (err) {
      setBusy(false);
      setError(err instanceof ApiError ? err.message : 'Could not leave. Try again.');
    }
  };

  return (
    <section aria-labelledby="leave-heading" className="space-y-3 rounded-lg border bg-white p-5">
      <h2 id="leave-heading" className="font-semibold">
        Leave {firmName}
      </h2>
      <p className="text-sm text-muted-foreground">
        You are {role === 'Admin' ? 'an' : 'a'} {role} here. Leaving ends your access to this firm
        only. Your work stays with the firm under your name. An Admin can bring you back later.
      </p>
      {error ? <Alert>{error}</Alert> : null}
      {confirming ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="destructive" disabled={busy} onClick={leave}>
            {busy ? 'Leaving…' : `Yes, leave ${firmName}`}
          </Button>
          <Button variant="ghost" onClick={() => setConfirming(false)}>
            Stay
          </Button>
        </div>
      ) : (
        <Button variant="outline" onClick={() => setConfirming(true)}>
          Leave this firm
        </Button>
      )}
    </section>
  );
}

type CloseValues = z.input<typeof CloseAccountBody>;

function CloseAccount({ firmCount }: { firmCount: number }) {
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState } = useForm<CloseValues>({
    resolver: zodResolver(CloseAccountBody),
  });
  const { errors, isSubmitting } = formState;

  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      await api('/me/close', { body: values });
      window.location.assign(apexUrl('/'));
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  return (
    <section
      aria-labelledby="close-heading"
      className="space-y-3 rounded-lg border border-[#f1b8b2] bg-white p-5"
    >
      <h2 id="close-heading" className="font-semibold">
        Close your account
      </h2>
      <p className="text-sm text-muted-foreground">
        This removes you from {firmCount === 1 ? 'your firm' : `all ${firmCount} of your firms`} and
        erases your email, password and phone number. Firms keep their records, with your name shown
        as &ldquo;(account closed)&rdquo;. It can&apos;t be undone, but you can sign up again later
        with the same email.
      </p>
      {open ? (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError ? <Alert>{formError}</Alert> : null}
          <Field
            id="close-password"
            label="Enter your password to confirm"
            error={errors.password?.message}
          >
            <Input
              id="close-password"
              type="password"
              autoComplete="current-password"
              aria-invalid={!!errors.password}
              {...register('password')}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" disabled={isSubmitting}>
              {isSubmitting ? 'Closing…' : 'Close my account'}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Keep my account
            </Button>
          </div>
        </form>
      ) : (
        <Button variant="outline" onClick={() => setOpen(true)}>
          Close account…
        </Button>
      )}
    </section>
  );
}
