'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { type AuthResult, LoginBody } from '@gaskiya/shared';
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
import { goAfterAuth } from '@/lib/after-auth';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

type Values = z.input<typeof LoginBody>;

function LoginForm() {
  const params = useSearchParams();
  const next = params.get('next');
  // From "Add another account": the accounts already signed in stay signed in.
  const adding = params.get('add-account') === '1';
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState } = useForm<Values>({
    resolver: zodResolver(LoginBody),
  });
  const { errors, isSubmitting } = formState;

  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      const result = await api<AuthResult>('/auth/login', { body: values, noRefresh: true });
      goAfterAuth(result, { email: values.email, next });
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  return (
    <AuthCard
      title={adding ? 'Add another account' : 'Log in'}
      subtitle={
        adding
          ? 'Sign in with the other email. You stay signed in to your current account and can switch between them.'
          : 'Welcome back.'
      }
      footer={
        adding ? (
          <button
            type="button"
            onClick={() => window.history.back()}
            className="font-medium text-emerald-strong hover:underline"
          >
            Cancel
          </button>
        ) : (
          <>
            New to Gaskiya?{' '}
            <Link href="/signup" className="font-medium text-emerald-strong hover:underline">
              Start a free trial
            </Link>
          </>
        )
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
            inputMode="email"
            aria-invalid={!!errors.email}
            {...register('email')}
          />
        </Field>
        <Field id="password" label="Password" error={errors.password?.message}>
          <PasswordInput
            placeholder="Enter your password"
            id="password"
            autoComplete="current-password"
            aria-invalid={!!errors.password}
            {...register('password')}
          />
        </Field>
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Logging in…' : adding ? 'Add account' : 'Log in'}
        </Button>
        <p className="text-center text-sm">
          <Link href="/forgot-password" className="text-emerald-strong hover:underline">
            Forgot your password?
          </Link>
        </p>
      </form>
    </AuthCard>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
