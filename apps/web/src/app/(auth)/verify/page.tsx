'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { type AuthResult, VerifyEmailBody } from '@gaskiya/shared';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { goAfterAuth, PENDING_EMAIL_KEY } from '@/lib/after-auth';
import { api, ApiError } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

type Values = z.input<typeof VerifyEmailBody>;
const RESEND_SECONDS = 60;

function VerifyForm() {
  const next = useSearchParams().get('next');
  const [email, setEmail] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [wait, setWait] = useState(RESEND_SECONDS);
  const { register, handleSubmit, setError, formState } = useForm<Values>({
    resolver: zodResolver(VerifyEmailBody),
  });
  const { errors, isSubmitting } = formState;

  useEffect(() => setEmail(sessionStorage.getItem(PENDING_EMAIL_KEY)), []);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    setNotice('');
    try {
      const result = await api<AuthResult>('/auth/verify-email', { body: values, noRefresh: true });
      goAfterAuth(result, { next, offerTwoStep: true });
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  const resend = async () => {
    setFormError('');
    try {
      await api('/auth/resend-code', { method: 'POST', noRefresh: true });
      setNotice('We sent a new code. Check your inbox and spam folder.');
      setWait(RESEND_SECONDS);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Could not send a new code. Try again.');
    }
  };

  return (
    <AuthCard
      title="Check your email"
      subtitle={
        email ? (
          <>
            We sent a 6-digit code to <strong className="text-foreground">{email}</strong>.
          </>
        ) : (
          'We sent a 6-digit code to your email address.'
        )
      }
      footer={
        <Link href="/login" className="text-emerald-strong hover:underline">
          Back to log in
        </Link>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError ? <Alert>{formError}</Alert> : null}
        {notice ? <Alert tone="success">{notice}</Alert> : null}
        <Field
          id="code"
          label="Code"
          hint="The code expires in 24 hours."
          error={errors.code?.message}
        >
          <Input
            placeholder="Enter the 6-digit code"
            id="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            className="text-center text-2xl tracking-[0.5em]"
            aria-invalid={!!errors.code}
            {...register('code')}
          />
        </Field>
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Checking…' : 'Confirm'}
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          {wait > 0 ? (
            `You can ask for a new code in ${wait} seconds.`
          ) : (
            <Button type="button" variant="link" onClick={resend}>
              Send a new code
            </Button>
          )}
        </p>
      </form>
    </AuthCard>
  );
}

export default function VerifyPage() {
  return (
    <Suspense>
      <VerifyForm />
    </Suspense>
  );
}
