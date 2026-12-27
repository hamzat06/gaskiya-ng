'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { PASSWORD_MIN, ResetPasswordBody } from '@gaskiya/shared';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

type Values = z.input<typeof ResetPasswordBody>;

function ResetForm() {
  const email = useSearchParams().get('email') ?? '';
  const [done, setDone] = useState(false);
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState } = useForm<Values>({
    resolver: zodResolver(ResetPasswordBody),
    defaultValues: { email, code: '', password: '' },
  });
  const { errors, isSubmitting } = formState;

  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      await api('/auth/password/reset', { body: values, noRefresh: true });
      setDone(true);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  if (done) {
    return (
      <AuthCard title="Password changed" subtitle="You've been logged out on every device.">
        <Button asChild className="w-full">
          <Link href="/login">Log in with your new password</Link>
        </Button>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Choose a new password"
      subtitle="If the email has a Gaskiya account, a code is on its way. It expires in 1 hour."
      footer={
        <Link href="/forgot-password" className="text-emerald-strong hover:underline">
          Didn't get a code? Ask again
        </Link>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError ? <Alert>{formError}</Alert> : null}
        <Field id="email" label="Email" error={errors.email?.message}>
          <Input
            placeholder="Enter your email"
            id="email"
            type="email"
            autoComplete="email"
            aria-invalid={!!errors.email}
            {...register('email')}
          />
        </Field>
        <Field id="code" label="Code" error={errors.code?.message}>
          <Input
            placeholder="Enter the 6-digit code"
            id="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            aria-invalid={!!errors.code}
            {...register('code')}
          />
        </Field>
        <Field
          id="password"
          label="New password"
          hint={`At least ${PASSWORD_MIN} characters. A short sentence works well.`}
          error={errors.password?.message}
        >
          <PasswordInput
            placeholder="Enter a new password"
            id="password"
            autoComplete="new-password"
            aria-invalid={!!errors.password}
            {...register('password')}
          />
        </Field>
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Saving…' : 'Change password and log out everywhere'}
        </Button>
      </form>
    </AuthCard>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetForm />
    </Suspense>
  );
}
