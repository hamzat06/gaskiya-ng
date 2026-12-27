'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  type BackupCodesResponse,
  DisableTwoStepBody,
  formatDate,
  NewBackupCodesBody,
  type TwoStepStatus,
} from '@gaskiya/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { BackupCodes, TwoStepSetup } from '@/components/auth/two-step-setup';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';

/** Settings → Your account: turn two-step login on or off, and make new backup codes. */
export function TwoStepCard() {
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ['two-step'],
    queryFn: () => api<TwoStepStatus>('/me/two-step'),
  });
  const [dialog, setDialog] = useState<'setup' | 'off' | 'codes' | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['two-step'] });
    void qc.invalidateQueries({ queryKey: ['me'] });
  };
  const close = () => {
    setDialog(null);
    refresh();
  };
  const s = status.data;

  return (
    <Card>
      <CardHeader
        title="Two-step login"
        description="After your password, Gaskiya asks for a code from an authenticator app on your phone. A stolen password alone can’t get in."
        action={
          s ? (
            <Badge tone={s.enabled ? 'success' : 'outline'}>{s.enabled ? 'On' : 'Off'}</Badge>
          ) : null
        }
      />
      <CardContent className="space-y-4">
        {status.error ? <Alert>Could not load your two-step login settings.</Alert> : null}
        {s && !s.enabled ? (
          <>
            {s.requiredBy.length ? (
              <Alert tone="info">{s.requiredBy.join(', ')} requires two-step login.</Alert>
            ) : null}
            <Button onClick={() => setDialog('setup')}>
              <ShieldCheck aria-hidden /> Turn on two-step login
            </Button>
          </>
        ) : null}
        {s?.enabled ? (
          <>
            <p className="text-sm">
              On since {formatDate(s.enabledAt!)}.{' '}
              <span className={s.backupCodesLeft <= 3 ? 'font-medium text-warning-fg' : ''}>
                {s.backupCodesLeft} of 10 backup codes left.
              </span>
            </p>
            {s.requiredBy.length ? (
              <p className="text-sm text-muted-foreground">
                {s.requiredBy.join(', ')} requires it, so it can’t be turned off.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setDialog('codes')}>
                New backup codes
              </Button>
              {s.requiredBy.length ? null : (
                <Button variant="destructive-outline" onClick={() => setDialog('off')}>
                  Turn off
                </Button>
              )}
            </div>
          </>
        ) : null}
      </CardContent>

      <Dialog open={dialog === 'setup'} onOpenChange={(o) => (o ? null : close())}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader title="Turn on two-step login" />
          <DialogBody>
            {dialog === 'setup' ? (
              <TwoStepSetup
                onDone={close}
                secondaryAction={
                  <Button type="button" variant="ghost" onClick={close}>
                    Cancel
                  </Button>
                }
              />
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'off'} onOpenChange={(o) => (o ? null : close())}>
        <DialogContent>{dialog === 'off' ? <TurnOff onDone={close} /> : null}</DialogContent>
      </Dialog>

      <Dialog open={dialog === 'codes'} onOpenChange={(o) => (o ? null : close())}>
        <DialogContent>{dialog === 'codes' ? <NewCodes onDone={close} /> : null}</DialogContent>
      </Dialog>
    </Card>
  );
}

type OffValues = z.input<typeof DisableTwoStepBody>;

function TurnOff({ onDone }: { onDone: () => void }) {
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState } = useForm<OffValues>({
    resolver: zodResolver(DisableTwoStepBody),
  });
  const { errors, isSubmitting } = formState;
  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      await api('/me/two-step/disable', { body: values });
      onDone();
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate>
      <DialogHeader
        title="Turn off two-step login?"
        description="Logging in will need only your password. Your backup codes stop working."
      />
      <DialogBody className="space-y-4">
        {formError ? <Alert>{formError}</Alert> : null}
        <Field id="off-password" label="Password" error={errors.password?.message}>
          <PasswordInput
            placeholder="Enter your password"
            id="off-password"
            autoComplete="current-password"
            aria-invalid={!!errors.password}
            {...register('password')}
          />
        </Field>
        <Field id="off-code" label="Code from your app" error={errors.code?.message}>
          <Input
            placeholder="Enter the 6-digit code"
            id="off-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            className="max-w-48"
            aria-invalid={!!errors.code}
            {...register('code')}
          />
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button type="submit" variant="destructive" disabled={isSubmitting}>
          {isSubmitting ? 'Turning off…' : 'Turn off two-step login'}
        </Button>
      </DialogFooter>
    </form>
  );
}

type CodesValues = z.input<typeof NewBackupCodesBody>;

function NewCodes({ onDone }: { onDone: () => void }) {
  const [codes, setCodes] = useState<string[] | null>(null);
  const [formError, setFormError] = useState('');
  const { register, handleSubmit, setError, formState } = useForm<CodesValues>({
    resolver: zodResolver(NewBackupCodesBody),
  });
  const { errors, isSubmitting } = formState;
  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      setCodes(
        (await api<BackupCodesResponse>('/me/two-step/backup-codes', { body: values })).backupCodes,
      );
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });
  if (codes) {
    return (
      <>
        <DialogHeader title="Your new backup codes" />
        <DialogBody>
          <BackupCodes codes={codes} onDone={onDone} />
        </DialogBody>
      </>
    );
  }
  return (
    <form onSubmit={onSubmit} noValidate>
      <DialogHeader
        title="Make new backup codes?"
        description="Your old backup codes stop working straight away."
      />
      <DialogBody className="space-y-4">
        {formError ? <Alert>{formError}</Alert> : null}
        <Field id="codes-password" label="Password" error={errors.password?.message}>
          <PasswordInput
            placeholder="Enter your password"
            id="codes-password"
            autoComplete="current-password"
            aria-invalid={!!errors.password}
            {...register('password')}
          />
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Making codes…' : 'Make new codes'}
        </Button>
      </DialogFooter>
    </form>
  );
}
