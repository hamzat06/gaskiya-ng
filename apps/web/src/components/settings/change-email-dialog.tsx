'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChangeEmailBody, ConfirmEmailChangeBody } from '@gaskiya/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

type AskValues = z.input<typeof ChangeEmailBody>;
type CodeValues = z.input<typeof ConfirmEmailChangeBody>;

/**
 * Change the sign-in email: new address and password, then the 6-digit code sent to that
 * address. Rendered inside the profile form, so each submit stops at its own form.
 */
export function ChangeEmailDialog({ trigger }: { trigger: React.ReactNode }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const ask = useForm<AskValues>({
    resolver: zodResolver(ChangeEmailBody),
    defaultValues: { newEmail: '', password: '' },
  });
  const confirm = useForm<CodeValues>({
    resolver: zodResolver(ConfirmEmailChangeBody),
    defaultValues: { code: '' },
  });

  const sendCode = ask.handleSubmit(async (values) => {
    setFormError('');
    try {
      await api('/me/email', { body: values });
      setSentTo(values.newEmail.trim().toLowerCase());
      confirm.reset({ code: '' });
    } catch (err) {
      setFormError(applyApiError(err, ask.setError));
    }
  });
  const switchEmail = confirm.handleSubmit(async (values) => {
    setFormError('');
    try {
      const res = await api<{ email: string }>('/me/email/confirm', { body: values });
      await qc.invalidateQueries({ queryKey: ['me'] });
      toast.success('Sign-in email changed', {
        description: `Use ${res.email} next time. Your other devices were signed out.`,
      });
      setOpen(false);
    } catch (err) {
      setFormError(applyApiError(err, confirm.setError));
    }
  });
  const stop = (fn: (e: React.FormEvent) => Promise<void>) => (e: React.FormEvent) => {
    e.stopPropagation();
    void fn(e); // handleSubmit prevents the browser's own submit
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setSentTo(null);
          setFormError('');
          ask.reset({ newEmail: '', password: '' });
        }
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader
          title="Change sign-in email"
          description={
            sentTo
              ? `We sent a 6-digit code to ${sentTo}. It works for 1 hour.`
              : 'We’ll send a code to the new address to check it’s yours.'
          }
        />
        {sentTo ? (
          <form onSubmit={stop(switchEmail)} noValidate className="flex min-h-0 flex-1 flex-col">
            <DialogBody className="space-y-4">
              {formError ? <Alert>{formError}</Alert> : null}
              <Field id="change-code" label="Code" error={confirm.formState.errors.code?.message}>
                <Input
                  id="change-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="Enter the 6-digit code"
                  aria-invalid={!!confirm.formState.errors.code}
                  {...confirm.register('code')}
                />
              </Field>
              <p className="text-[0.8125rem] text-muted-foreground">
                No email? Check spam, or{' '}
                <button
                  type="button"
                  className="font-medium text-emerald-strong hover:underline"
                  onClick={() => setSentTo(null)}
                >
                  try again
                </button>
                .
              </p>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Close
              </Button>
              <Button type="submit" disabled={confirm.formState.isSubmitting}>
                {confirm.formState.isSubmitting ? 'Checking…' : 'Change email'}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <form onSubmit={stop(sendCode)} noValidate className="flex min-h-0 flex-1 flex-col">
            <DialogBody className="space-y-4">
              {formError ? <Alert>{formError}</Alert> : null}
              <Field
                id="change-new-email"
                label="New email"
                error={ask.formState.errors.newEmail?.message}
              >
                <Input
                  id="change-new-email"
                  type="email"
                  autoComplete="email"
                  placeholder="Enter new email"
                  aria-invalid={!!ask.formState.errors.newEmail}
                  {...ask.register('newEmail')}
                />
              </Field>
              <Field
                id="change-password"
                label="Your password"
                error={ask.formState.errors.password?.message}
              >
                <PasswordInput
                  id="change-password"
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  aria-invalid={!!ask.formState.errors.password}
                  {...ask.register('password')}
                />
              </Field>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Close
              </Button>
              <Button type="submit" disabled={ask.formState.isSubmitting}>
                {ask.formState.isSubmitting ? 'Sending…' : 'Send code'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
