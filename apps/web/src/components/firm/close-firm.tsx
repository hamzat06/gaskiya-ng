'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CloseFirmBody,
  type CurrentFirmResponse,
  FIRM_CLOSE_DAYS,
  formatDate,
  type MeResponse,
  ReopenFirmBody,
} from '@gaskiya/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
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
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { apexUrl, firmUrl } from '@/lib/urls';

type CloseValues = z.input<typeof CloseFirmBody>;
type ReopenValues = z.input<typeof ReopenFirmBody>;

/** Settings → Firm, last card (Admins). Typing the name and the password, in a dialog. */
export function CloseFirmCard({ firmName }: { firmName: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const form = useForm<CloseValues>({
    resolver: zodResolver(CloseFirmBody),
    defaultValues: { firmName: '', password: '' },
  });
  const {
    register,
    formState: { errors, isSubmitting },
  } = form;

  const submit = form.handleSubmit(async (values) => {
    setFormError('');
    try {
      await api('/firm/close', { body: values });
      setOpen(false);
      // The layout now shows the closed screen.
      await qc.invalidateQueries({ queryKey: ['firm', 'current'] });
      await qc.invalidateQueries({ queryKey: ['me'] });
    } catch (err) {
      setFormError(applyApiError(err, form.setError));
    }
  });

  return (
    <Card className="border-[#f1b8b2]">
      <CardHeader
        title="Close this firm"
        description={`For a firm that is stopping. Nobody can open it once it’s closed. Admins can reopen it within ${FIRM_CLOSE_DAYS} days; after that, its clients, cases, hearings, notes and documents are deleted for good.`}
      />
      <CardContent>
        <Button
          type="button"
          variant="destructive-outline"
          onClick={() => {
            form.reset();
            setFormError('');
            setOpen(true);
          }}
        >
          Close this firm…
        </Button>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogHeader
              title={`Close ${firmName}?`}
              description="Everyone loses access at once. Any paid plan stops renewing."
            />
            <form onSubmit={submit} noValidate>
              <DialogBody className="space-y-4">
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                  <li>Every member is emailed that the firm is closed.</li>
                  <li>No more hearing reminders or digests are sent.</li>
                  <li>
                    Admins can reopen it for {FIRM_CLOSE_DAYS} days. Then everything is deleted and
                    can’t be brought back.
                  </li>
                </ul>
                {formError ? <Alert>{formError}</Alert> : null}
                <Field
                  id="close-firm-name"
                  label={`Type ${firmName} to confirm`}
                  error={errors.firmName?.message}
                >
                  <Input
                    id="close-firm-name"
                    autoComplete="off"
                    aria-invalid={!!errors.firmName}
                    aria-describedby={errors.firmName ? 'close-firm-name-error' : undefined}
                    {...register('firmName')}
                  />
                </Field>
                <Field
                  id="close-firm-password"
                  label="Your password"
                  error={errors.password?.message}
                >
                  <PasswordInput
                    id="close-firm-password"
                    autoComplete="current-password"
                    aria-invalid={!!errors.password}
                    aria-describedby={errors.password ? 'close-firm-password-error' : undefined}
                    {...register('password')}
                  />
                </Field>
              </DialogBody>
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                  Keep the firm
                </Button>
                <Button type="submit" variant="destructive" disabled={isSubmitting}>
                  {isSubmitting ? 'Closing…' : 'Close the firm'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}

/** Shown instead of the app while the firm is closed. Admins can reopen it here. */
export function FirmClosedScreen({ firm, me }: { firm: CurrentFirmResponse; me: MeResponse }) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState('');
  const closed = firm.closed!;
  const isAdmin = firm.membership.role === 'ADMIN';
  const others = me.firms.filter((f) => f.firmId !== firm.id && !f.closed);
  const form = useForm<ReopenValues>({
    resolver: zodResolver(ReopenFirmBody),
    defaultValues: { password: '' },
  });

  const reopen = form.handleSubmit(async (values) => {
    setFormError('');
    try {
      await api('/firm/reopen', { body: values });
      toast.success(`${firm.name} is open again.`);
      await qc.invalidateQueries();
    } catch (err) {
      setFormError(applyApiError(err, form.setError));
    }
  });

  const by = closed.closedByName ? ` by ${closed.closedByName}` : '';
  return (
    <AuthCard
      title={`${firm.name} is closed`}
      subtitle={`Closed${by} on ${formatDate(closed.closedAt)}. Its records will be deleted for good on ${formatDate(closed.purgeAfter)}.`}
    >
      <div className="space-y-4">
        {isAdmin ? (
          <form onSubmit={reopen} noValidate className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Reopen it to bring everything back as it was. The plan stays cancelled: choose one
              again in Billing.
            </p>
            {formError ? <Alert>{formError}</Alert> : null}
            <Field
              id="reopen-password"
              label="Your password"
              error={form.formState.errors.password?.message}
            >
              <PasswordInput
                id="reopen-password"
                autoComplete="current-password"
                aria-invalid={!!form.formState.errors.password}
                aria-describedby={
                  form.formState.errors.password ? 'reopen-password-error' : undefined
                }
                {...form.register('password')}
              />
            </Field>
            <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? 'Reopening…' : 'Reopen the firm'}
            </Button>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">
            If this is a mistake, ask an Admin of {firm.name} to reopen it before then.
          </p>
        )}
        <div className="grid gap-2">
          {others.map((f) => (
            <Button key={f.firmId} asChild variant="outline" className="w-full">
              <a href={firmUrl(f.slug, '/')}>Go to {f.name}</a>
            </Button>
          ))}
          {others.length === 0 ? (
            <Button asChild variant="ghost" className="w-full">
              <a href={apexUrl('/')}>Go to the Gaskiya home page</a>
            </Button>
          ) : null}
        </div>
      </div>
    </AuthCard>
  );
}
