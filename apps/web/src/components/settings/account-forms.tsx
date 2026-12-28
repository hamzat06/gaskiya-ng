'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChangePasswordBody, PASSWORD_MIN, UpdateProfileBody } from '@gaskiya/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { useFirm } from '@/components/firm/firm-context';
import { ChangeEmailDialog } from '@/components/settings/change-email-dialog';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { toast } from '@/components/ui/toaster';
import { api, ApiError } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

type ProfileValues = z.input<typeof UpdateProfileBody>;
type PasswordValues = z.input<typeof ChangePasswordBody>;

/** Name and phone. Email changes aren't offered yet (LATER.md). */
export function ProfileForm() {
  const { me } = useFirm();
  const qc = useQueryClient();
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, reset, formState } = useForm<ProfileValues>({
    resolver: zodResolver(UpdateProfileBody),
    defaultValues: { fullName: me.user.fullName, phone: me.user.phone ?? '' },
  });
  const { errors, isSubmitting, isDirty } = formState;
  const submit = handleSubmit(async (values) => {
    setFormError('');
    try {
      await api('/me', { method: 'PUT', body: values });
      await qc.invalidateQueries({ queryKey: ['me'] });
      reset(values);
      toast.success('Profile saved');
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {formError ? <Alert>{formError}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="fullName" label="Full name" error={errors.fullName?.message}>
          <Input
            placeholder="Enter your full name"
            id="fullName"
            autoComplete="name"
            aria-invalid={!!errors.fullName}
            {...register('fullName')}
          />
        </Field>
        <Field
          id="phone"
          label="Phone"
          optional
          hint="Used for SMS reminders when they arrive."
          error={errors.phone?.message}
        >
          <Input
            placeholder="Enter phone number"
            id="phone"
            type="tel"
            autoComplete="tel"
            aria-invalid={!!errors.phone}
            {...register('phone')}
          />
        </Field>
      </div>
      <Field id="email" label="Sign-in email">
        <div className="flex gap-2">
          <Input id="email" value={me.user.email} readOnly disabled className="flex-1" />
          <ChangeEmailDialog
            trigger={
              <Button type="button" variant="outline">
                Change
              </Button>
            }
          />
        </div>
      </Field>
      <div className="flex justify-end">
        <Button type="submit" disabled={isSubmitting || !isDirty}>
          {isSubmitting ? 'Saving…' : 'Save profile'}
        </Button>
      </div>
    </form>
  );
}

/** Needs the current password; signs out other devices (decision 5, 2 Jan). */
export function PasswordCard() {
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, reset, formState } = useForm<PasswordValues>({
    resolver: zodResolver(ChangePasswordBody),
    defaultValues: { currentPassword: '', newPassword: '' },
  });
  const { errors, isSubmitting } = formState;
  const submit = handleSubmit(async (values) => {
    setFormError('');
    try {
      await api('/me/password', { body: values });
      reset({ currentPassword: '', newPassword: '' });
      toast.success('Password changed. Your other devices were logged out.');
    } catch (err) {
      const msg = applyApiError(err, setError);
      setFormError(err instanceof ApiError && err.fields ? '' : msg);
    }
  });
  return (
    <Card>
      <CardHeader
        title="Password"
        description="Changing it logs you out on your other devices. We’ll email you to say it changed."
      />
      <CardContent>
        <form onSubmit={submit} noValidate className="space-y-4">
          {formError ? <Alert>{formError}</Alert> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="currentPassword"
              label="Current password"
              error={errors.currentPassword?.message}
            >
              <PasswordInput
                placeholder="Enter your current password"
                id="currentPassword"
                autoComplete="current-password"
                aria-invalid={!!errors.currentPassword}
                {...register('currentPassword')}
              />
            </Field>
            <Field
              id="newPassword"
              label="New password"
              hint={`At least ${PASSWORD_MIN} characters. A short sentence works well.`}
              error={errors.newPassword?.message}
            >
              <PasswordInput
                placeholder="Enter a new password"
                id="newPassword"
                autoComplete="new-password"
                aria-invalid={!!errors.newPassword}
                aria-describedby={errors.newPassword ? 'newPassword-error' : 'newPassword-hint'}
                {...register('newPassword')}
              />
            </Field>
          </div>
          <div className="flex justify-end">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Changing…' : 'Change password'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
