'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { type AuthResult, CloseAccountBody, ROLE_LABEL } from '@gaskiya/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { useFirm } from '@/components/firm/firm-context';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTrigger,
} from '@/components/ui/dialog';
import { PasswordCard, ProfileForm } from '@/components/settings/account-forms';
import { TwoStepCard } from '@/components/settings/two-step-card';
import { Field } from '@/components/ui/field';
import { PasswordInput } from '@/components/ui/password-input';
import { goAfterAuth } from '@/lib/after-auth';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { apexUrl } from '@/lib/urls';

export default function AccountPage() {
  const { firm, me } = useFirm();
  const role = ROLE_LABEL[firm.membership.role];
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Profile"
          description="Your name appears on notes, hearings and documents you add."
        />
        <CardContent>
          <ProfileForm />
        </CardContent>
        <CardContent className="border-t border-border">
          <p className="mb-2 text-[0.8125rem] text-muted-foreground">Your firms</p>
          <ul className="flex flex-wrap gap-2">
            {me.firms.map((f) => (
              <li key={f.firmId}>
                <Badge tone={f.firmId === firm.id ? 'success' : 'outline'}>
                  {f.name} · {ROLE_LABEL[f.role]}
                </Badge>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <PasswordCard />

      <TwoStepCard />

      <Card>
        <CardHeader
          title={`Leave ${firm.name}`}
          description={`You are ${role === 'Admin' ? 'an' : 'a'} ${role} here. Leaving ends your access to this firm only. Your work stays with the firm under your name, and an Admin can bring you back later.`}
          action={
            <ConfirmDialog
              trigger={<Button variant="outline">Leave this firm</Button>}
              title={`Leave ${firm.name}?`}
              description="You'll lose access to its cases straight away. Open cases assigned only to you are flagged to the firm's Admins."
              confirmLabel={`Leave ${firm.name}`}
              pendingLabel="Leaving…"
              destructive
              onConfirm={async () => {
                const result = await api<AuthResult>('/members/leave', { method: 'POST' });
                // One firm left: make it the session's active firm before going there.
                if (result.next === 'firm' && result.firm) {
                  goAfterAuth(
                    await api<AuthResult>('/auth/switch-firm', {
                      body: { firmId: result.firm.id },
                    }),
                  );
                } else {
                  goAfterAuth(result);
                }
              }}
            />
          }
        />
      </Card>

      <CloseAccount firmCount={me.firms.length} />
    </div>
  );
}

type CloseValues = z.input<typeof CloseAccountBody>;

function CloseAccount({ firmCount }: { firmCount: number }) {
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState, reset } = useForm<CloseValues>({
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
    <Card className="border-[#f1b8b2]">
      <CardHeader
        title="Close your account"
        description={`Removes you from ${firmCount === 1 ? 'your firm' : `all ${firmCount} of your firms`} and erases your email, password and phone number. Firms keep their records, with your name shown as "(account closed)". You can sign up again later with the same email.`}
        action={
          <Dialog onOpenChange={(o) => (o ? null : (reset(), setFormError('')))}>
            <DialogTrigger asChild>
              <Button variant="destructive-outline">Close account…</Button>
            </DialogTrigger>
            <DialogContent>
              <form onSubmit={onSubmit} noValidate>
                <DialogHeader title="Close your account?" description="This can't be undone." />
                <DialogBody className="space-y-4">
                  {formError ? <Alert>{formError}</Alert> : null}
                  <Field
                    id="close-password"
                    label="Enter your password to confirm"
                    error={errors.password?.message}
                  >
                    <PasswordInput
                      placeholder="Enter your password"
                      id="close-password"
                      autoComplete="current-password"
                      aria-invalid={!!errors.password}
                      {...register('password')}
                    />
                  </Field>
                </DialogBody>
                <DialogFooter>
                  <Button type="submit" variant="destructive" disabled={isSubmitting}>
                    {isSubmitting ? 'Closing…' : 'Close my account'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        }
      />
    </Card>
  );
}
