'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { ForgotPasswordBody } from '@gaskiya/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

type Values = z.input<typeof ForgotPasswordBody>;

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState } = useForm<Values>({
    resolver: zodResolver(ForgotPasswordBody),
  });
  const { errors, isSubmitting } = formState;

  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      await api('/auth/password/forgot', { body: values, noRefresh: true });
      router.push(`/reset-password?email=${encodeURIComponent(values.email)}`);
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  return (
    <AuthCard
      title="Reset your password"
      subtitle="Enter your email and we'll send you a 6-digit code."
      footer={
        <Link href="/login" className="text-emerald-strong hover:underline">
          Back to log in
        </Link>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError ? <Alert>{formError}</Alert> : null}
        <Field id="email" label="Email" error={errors.email?.message}>
          <Input
            placeholder="you@yourfirm.com"
            id="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            aria-invalid={!!errors.email}
            {...register('email')}
          />
        </Field>
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Sending…' : 'Send code'}
        </Button>
      </form>
    </AuthCard>
  );
}
