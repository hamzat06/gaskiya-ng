'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  type ClientUpdatesSettingsBody,
  formatDate,
  type NotificationChannel,
  NotificationPreferencesBody,
  type NotificationSettingsResponse,
  REMINDER_TIMING_LABEL,
  REMINDER_TIMINGS,
  type ReminderTiming,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Check, Mail, MessageCircle, MessageSquare, Sun } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { errorText } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { WriteArea } from '@/components/firm/write-area';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { ListSkeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { cn } from '@/lib/utils';

const KEY = ['notifications', 'settings'];

const CHANNELS: { key: NotificationChannel; label: string; icon: typeof Mail }[] = [
  { key: 'EMAIL', label: 'Email', icon: Mail },
  { key: 'SMS', label: 'SMS', icon: MessageSquare },
  { key: 'WHATSAPP', label: 'WhatsApp', icon: MessageCircle },
];

const TIMING_DETAIL: Record<ReminderTiming, string> = {
  DAY_BEFORE: 'Court, time, purpose and suit number for each hearing.',
  MORNING_OF:
    'By email, the day’s hearings in one message. By SMS or WhatsApp, a short message per hearing.',
};
const TIMING_ICON: Record<ReminderTiming, typeof Sun> = {
  DAY_BEFORE: CalendarClock,
  MORNING_OF: Sun,
};

/**
 * Settings → Notifications (SPEC "Notification settings"): how and when each person gets hearing
 * reminders, and, for Admins, whether the firm sends updates to clients. SMS and WhatsApp show
 * "Coming soon" until Termii is switched on (CLAUDE.md "Notification channels").
 */
export default function NotificationsPage() {
  const q = useQuery({
    queryKey: KEY,
    queryFn: () => api<NotificationSettingsResponse>('/notifications/settings'),
  });
  if (q.error)
    return <Alert>{errorText(q.error, 'Could not load your notification settings.')}</Alert>;
  if (!q.data) return <ListSkeleton rows={4} />;
  return (
    <WriteArea>
      <div className="space-y-6">
        <MyReminders s={q.data} />
        {q.data.firm ? <ClientUpdates firm={q.data.firm} /> : null}
      </div>
    </WriteArea>
  );
}

type Values = z.input<typeof NotificationPreferencesBody>;

function MyReminders({ s }: { s: NotificationSettingsResponse }) {
  const { me } = useFirm();
  const qc = useQueryClient();
  const [formError, setFormError] = useState('');
  const { control, handleSubmit, setError, formState, reset } = useForm<Values>({
    resolver: zodResolver(NotificationPreferencesBody),
    defaultValues: { channels: s.channels, timing: s.timing },
  });
  useEffect(() => reset({ channels: s.channels, timing: s.timing }), [s, reset]);
  const { errors, isSubmitting, isDirty } = formState;
  const available = new Set(s.available);

  const onSubmit = handleSubmit(async (values) => {
    setFormError('');
    try {
      const saved = await api<NotificationSettingsResponse>('/notifications/settings', {
        method: 'PUT',
        body: values,
      });
      qc.setQueryData(KEY, saved);
      await qc.invalidateQueries({ queryKey: ['onboarding'] });
      toast.success('Reminder settings saved');
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      {formError ? <Alert>{formError}</Alert> : null}
      <Card>
        <CardHeader
          title="When to remind you"
          description="For hearings on cases you’re assigned to, in Lagos time."
        />
        <Controller
          control={control}
          name="timing"
          render={({ field }) => (
            <fieldset
              className="min-w-0"
              aria-describedby={errors.timing ? 'timing-error' : undefined}
            >
              <legend className="sr-only">When to remind you</legend>
              <ul className="divide-y divide-border border-t border-border">
                {REMINDER_TIMINGS.map((t) => {
                  const Icon = TIMING_ICON[t];
                  const on = field.value?.includes(t) ?? false;
                  return (
                    <li key={t}>
                      <label className="flex cursor-pointer items-start gap-3 px-5 py-4 hover:bg-muted/40 sm:px-6">
                        <input
                          type="checkbox"
                          className="mt-1 size-4 shrink-0 accent-emerald-strong"
                          checked={on}
                          onChange={(e) =>
                            field.onChange(
                              e.target.checked
                                ? [...(field.value ?? []), t]
                                : (field.value ?? []).filter((x) => x !== t),
                            )
                          }
                        />
                        <Icon className="mt-0.5 size-5 shrink-0 text-emerald" aria-hidden />
                        <span>
                          <span className="block text-sm font-semibold">
                            {REMINDER_TIMING_LABEL[t]}
                          </span>
                          <span className="block text-[0.8125rem] text-muted-foreground">
                            {TIMING_DETAIL[t]}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              {errors.timing ? (
                <p id="timing-error" className="px-5 pb-4 text-sm text-destructive sm:px-6">
                  {errors.timing.message}
                </p>
              ) : null}
            </fieldset>
          )}
        />
      </Card>

      <Card>
        <CardHeader title="How to reach you" description="Choose one or more." />
        <Controller
          control={control}
          name="channels"
          render={({ field }) => (
            <fieldset
              className="min-w-0"
              aria-describedby={errors.channels ? 'channels-error' : undefined}
            >
              <legend className="sr-only">How to reach you</legend>
              <ul className="divide-y divide-border border-t border-border">
                {CHANNELS.map((c) => {
                  const live = available.has(c.key);
                  const needsPhone = c.key !== 'EMAIL' && live && !s.phone;
                  const disabled = !live || needsPhone;
                  const on = !disabled && (field.value?.includes(c.key) ?? false);
                  return (
                    <li key={c.key}>
                      <label
                        className={cn(
                          'flex items-center gap-3 px-5 py-4 sm:px-6',
                          disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-muted/40',
                        )}
                      >
                        <input
                          type="checkbox"
                          className="size-4 shrink-0 accent-emerald-strong"
                          checked={on}
                          disabled={disabled}
                          aria-label={c.label}
                          onChange={(e) =>
                            field.onChange(
                              e.target.checked
                                ? [...(field.value ?? []), c.key]
                                : (field.value ?? []).filter((x) => x !== c.key),
                            )
                          }
                        />
                        <span
                          aria-hidden
                          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
                        >
                          <c.icon className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className={cn(
                              'block text-sm font-semibold',
                              !live && 'text-muted-foreground',
                            )}
                          >
                            {c.label}
                          </span>
                          <span className="block truncate text-[0.8125rem] text-muted-foreground">
                            {c.key === 'EMAIL'
                              ? me.user.email
                              : !live
                                ? c.key === 'SMS'
                                  ? 'Text reminders to your phone.'
                                  : 'Reminders on WhatsApp.'
                                : (s.phone ?? 'Add a phone number to your account first.')}
                          </span>
                        </span>
                        {!live ? (
                          <Badge tone="outline" className="shrink-0">
                            Coming soon
                          </Badge>
                        ) : null}
                      </label>
                      {needsPhone ? (
                        <p className="-mt-2 px-5 pb-3 pl-[4.75rem] text-[0.8125rem] sm:px-6 sm:pl-[5.25rem]">
                          <Link
                            href="/settings/account"
                            className="font-medium text-emerald-strong hover:underline"
                          >
                            Add a phone number
                          </Link>
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {errors.channels ? (
                <p id="channels-error" className="px-5 pb-4 text-sm text-destructive sm:px-6">
                  {errors.channels.message}
                </p>
              ) : null}
            </fieldset>
          )}
        />
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {s.reviewedAt ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Check className="size-4 text-emerald-strong" aria-hidden /> Saved on{' '}
            {formatDate(s.reviewedAt)}
          </p>
        ) : null}
        <Button
          type="submit"
          disabled={isSubmitting}
          variant={isDirty || !s.reviewedAt ? 'default' : 'outline'}
        >
          {isSubmitting ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  );
}

/** Admins: whether the firm sends updates to clients, and whether Staff on a case can send them. */
function ClientUpdates({ firm }: { firm: ClientUpdatesSettingsBody }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: ClientUpdatesSettingsBody) =>
      api<NotificationSettingsResponse>('/notifications/firm', { method: 'PUT', body }),
    onSuccess: async (saved, body) => {
      qc.setQueryData(KEY, saved);
      await qc.invalidateQueries({ queryKey: ['client-update'] });
      toast.success(
        body.clientUpdates === firm.clientUpdates
          ? body.staffCanSend
            ? 'Staff on a case can now send client updates'
            : 'Only Admins and the case’s lawyers can send client updates'
          : body.clientUpdates
            ? 'Client updates switched on'
            : 'Client updates switched off',
      );
    },
    onError: (err) => toast.error(errorText(err, 'Could not save. Try again.')),
  });
  return (
    <Card>
      <CardHeader
        title="Updates to clients"
        description="Admins only. When on, adding a hearing or recording an adjournment offers “Tell the client”: the court, date, time and purpose, never notes or reasons. Clients must have agreed to receive updates."
      />
      <ul className="divide-y divide-border border-t border-border">
        <Toggle
          id="client-updates"
          label="Send updates to clients"
          hint="Admins and the lawyers assigned to a case can send them."
          checked={firm.clientUpdates}
          disabled={save.isPending}
          onChange={(v) => save.mutate({ clientUpdates: v, staffCanSend: v && firm.staffCanSend })}
        />
        <Toggle
          id="staff-client-updates"
          label="Staff assigned to the case can send updates"
          hint={
            firm.clientUpdates ? 'Off: only Admins and lawyers.' : 'Switch on client updates first.'
          }
          checked={firm.clientUpdates && firm.staffCanSend}
          disabled={save.isPending || !firm.clientUpdates}
          onChange={(v) => save.mutate({ clientUpdates: true, staffCanSend: v })}
        />
      </ul>
    </Card>
  );
}

function Toggle({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <li className="flex items-center gap-4 px-5 py-4 sm:px-6">
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-sm font-semibold">
          {label}
        </label>
        <p id={`${id}-hint`} className="text-[0.8125rem] text-muted-foreground">
          {hint}
        </p>
      </div>
      <span className="text-sm font-medium text-muted-foreground" aria-hidden>
        {checked ? 'On' : 'Off'}
      </span>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={`${id}-hint`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
          checked ? 'bg-emerald-strong' : 'bg-border-strong',
        )}
      >
        <span
          aria-hidden
          className={cn(
            'inline-block size-5 rounded-full bg-white shadow transition-transform',
            checked ? 'translate-x-6' : 'translate-x-1',
          )}
        />
      </button>
    </li>
  );
}
