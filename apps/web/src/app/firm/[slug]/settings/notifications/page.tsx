'use client';
import { type ChannelsResponse, formatDate, type NotificationChannel } from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Check, Mail, MessageCircle, MessageSquare, Sun } from 'lucide-react';
import { errorText } from '@/components/cases/data';
import { useFirm } from '@/components/firm/firm-context';
import { WriteArea } from '@/components/firm/write-area';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ListSkeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';

const CHANNELS: { key: NotificationChannel; label: string; icon: typeof Mail; detail: string }[] = [
  { key: 'EMAIL', label: 'Email', icon: Mail, detail: '' },
  { key: 'SMS', label: 'SMS', icon: MessageSquare, detail: 'Text reminders to your phone.' },
  { key: 'WHATSAPP', label: 'WhatsApp', icon: MessageCircle, detail: 'Reminders on WhatsApp.' },
];

/**
 * What Gaskiya sends you, today. Choosing channels and timing arrives in Phase 2; SMS and
 * WhatsApp show "Coming soon" until Termii is switched on (CLAUDE.md "Notification channels").
 */
export default function NotificationsPage() {
  const { me } = useFirm();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['notifications', 'channels'],
    queryFn: () => api<ChannelsResponse>('/notifications/channels'),
  });
  const confirm = useMutation({
    mutationFn: () => api('/notifications/reviewed', { method: 'POST' }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['notifications', 'channels'] });
      await qc.invalidateQueries({ queryKey: ['onboarding'] });
      toast.success('Reminder settings confirmed');
    },
    onError: () => toast.error('Could not save. Try again.'),
  });

  if (q.error)
    return <Alert>{errorText(q.error, 'Could not load your notification settings.')}</Alert>;
  if (!q.data) return <ListSkeleton rows={3} />;
  const on = new Set(q.data.channels);

  return (
    <WriteArea>
      <div className="space-y-6">
        <Card>
          <CardHeader
            title="Hearing reminders"
            description="Sent for every case you’re assigned to, in Lagos time."
          />
          <ul className="divide-y divide-border">
            <li className="flex items-start gap-3 px-5 py-4 sm:px-6">
              <CalendarClock className="mt-0.5 size-5 shrink-0 text-emerald" aria-hidden />
              <div>
                <p className="text-sm font-semibold">The day before each hearing</p>
                <p className="text-[0.8125rem] text-muted-foreground">
                  Court, time, purpose and suit number, about 24 hours ahead.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-3 px-5 py-4 sm:px-6">
              <Sun className="mt-0.5 size-5 shrink-0 text-emerald" aria-hidden />
              <div>
                <p className="text-sm font-semibold">A 7:00 am digest</p>
                <p className="text-[0.8125rem] text-muted-foreground">
                  The day’s hearings on your cases, on days you have any.
                </p>
              </div>
            </li>
          </ul>
        </Card>

        <Card>
          <CardHeader title="How we reach you" />
          <ul aria-label="Notification channels" className="divide-y divide-border">
            {CHANNELS.map((c) => {
              const live = on.has(c.key);
              return (
                <li key={c.key} className="flex items-center gap-3 px-5 py-4 sm:px-6">
                  <span
                    aria-hidden
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
                  >
                    <c.icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{c.label}</p>
                    <p className="truncate text-[0.8125rem] text-muted-foreground">
                      {c.key === 'EMAIL' ? me.user.email : c.detail}
                    </p>
                  </div>
                  {live ? (
                    <Badge tone="success">On</Badge>
                  ) : (
                    <Badge tone="outline">Coming soon</Badge>
                  )}
                </li>
              );
            })}
          </ul>
          <CardContent className="border-t border-border text-[0.8125rem] text-muted-foreground">
            Choosing channels and timing for yourself comes in a later update.
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center justify-end gap-3">
          {q.data.reviewedAt ? (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Check className="size-4 text-emerald-strong" aria-hidden /> Confirmed on{' '}
              {formatDate(q.data.reviewedAt)}
            </p>
          ) : null}
          <Button
            disabled={confirm.isPending}
            onClick={() => confirm.mutate()}
            variant={q.data.reviewedAt ? 'outline' : 'default'}
          >
            {q.data.reviewedAt ? 'Confirm again' : 'Looks good'}
          </Button>
        </div>
      </div>
    </WriteArea>
  );
}
