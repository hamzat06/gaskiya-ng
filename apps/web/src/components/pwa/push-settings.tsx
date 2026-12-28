'use client';
import { formatDate, type PushStatus } from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorText } from '@/components/cases/data';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch-row';
import { toast } from '@/components/ui/toaster';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/dates';
import {
  browserSubscription,
  forgetThisBrowser,
  pushSupport,
  type PushSupport,
  turnOnPush,
} from '@/lib/pwa';
import { InstallCard } from './install-card';

const KEY = ['notifications', 'push'];

const SUPPORT_TEXT: Record<Exclude<PushSupport, 'ready'>, string> = {
  unsupported:
    'This browser can’t show push notifications. Use Chrome or Edge on Android or a computer, Firefox, or Gaskiya installed on your iPhone.',
  'install-first':
    'On iPhone and iPad, notifications work once Gaskiya is on your home screen. Add it (below), open it from there, then come back here.',
  blocked:
    'Notifications are blocked for this site. Allow them in your browser’s site settings, then reload this page.',
};

/**
 * Settings → Notifications → "Push (this device)" (decided 28 Dec 2026): turn push on for the
 * device you're on, see and remove your devices, and choose whether case names show on the lock
 * screen. Free on every plan.
 */
export function PushSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api<PushStatus>('/notifications/push') });
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [subscribedHere, setSubscribedHere] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setSupport(pushSupport());
    void browserSubscription().then((s) => setSubscribedHere(!!s));
  }, []);
  const set = (s: PushStatus) => qc.setQueryData(KEY, s);

  const on = useMutation({
    mutationFn: () => turnOnPush(q.data!.publicKey!),
    onSuccess: (s) => {
      setError('');
      set(s);
      setSubscribedHere(true);
      toast.success('Push notifications are on for this device');
    },
    onError: (e) => {
      setError(errorText(e, e instanceof Error ? e.message : 'Could not turn on notifications.'));
      setSupport(pushSupport());
    },
  });
  const remove = useMutation({
    mutationFn: async ({ id, here }: { id: string; here: boolean }) => {
      if (here) await forgetThisBrowser();
      return api<PushStatus>(`/notifications/push/devices/${id}`, { method: 'DELETE' });
    },
    onSuccess: (s, { here }) => {
      set(s);
      if (here) setSubscribedHere(false);
      toast.success(here ? 'Turned off for this device' : 'Device removed');
    },
    onError: (e) => setError(errorText(e, 'Could not remove the device.')),
  });
  const test = useMutation({
    mutationFn: () => api<{ sent: number }>('/notifications/push/test', { method: 'POST' }),
    onSuccess: (r) =>
      r.sent
        ? toast.success('Test sent', {
            description: 'It should appear on your device in a moment.',
          })
        : toast.error('No device to send to', {
            description: 'Turn on push for this device first.',
          }),
  });
  const names = useMutation({
    mutationFn: (showCaseNames: boolean) =>
      api<PushStatus>('/notifications/push/preferences', {
        method: 'PUT',
        body: { showCaseNames },
      }),
    onSuccess: (s) => {
      set(s);
      toast.success(s.showCaseNames ? 'Case names will show' : 'Case names hidden');
    },
  });

  const s = q.data;
  const here = s?.devices.find((d) => d.thisDevice);
  const onHere = !!here && subscribedHere;

  return (
    <Card>
      <CardHeader
        id="push-heading"
        title={
          <span className="flex flex-wrap items-center gap-2">
            Push (this device)
            {s && !s.available ? <Badge tone="neutral">Coming soon</Badge> : null}
            {onHere ? <Badge tone="success">On for this device</Badge> : null}
          </span>
        }
        description="Hearing reminders on this phone or computer: at 6:00 pm for tomorrow’s hearings and 7:00 am for today’s, if you chose those times above. Only hearings on your cases. Free."
      />
      <div className="space-y-4 px-5 py-5 sm:px-6">
        {q.error ? <Alert>{errorText(q.error, 'Could not load push settings.')}</Alert> : null}
        {error ? <Alert>{error}</Alert> : null}
        {s && !s.available ? (
          <p className="text-sm text-muted-foreground">
            Push notifications aren’t switched on yet.
          </p>
        ) : s && support ? (
          support !== 'ready' ? (
            <>
              <Alert tone="info">{SUPPORT_TEXT[support]}</Alert>
              {support === 'install-first' ? <InstallCard /> : null}
            </>
          ) : (
            <div className="flex flex-wrap gap-2">
              {onHere ? (
                <>
                  <Button variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
                    <BellRing aria-hidden /> {test.isPending ? 'Sending…' : 'Send a test'}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate({ id: here.id, here: true })}
                  >
                    Turn off for this device
                  </Button>
                </>
              ) : (
                <Button disabled={on.isPending} onClick={() => on.mutate()}>
                  <BellRing aria-hidden />{' '}
                  {on.isPending ? 'Turning on…' : 'Turn on for this device'}
                </Button>
              )}
            </div>
          )
        ) : null}

        {s?.devices.length ? (
          <div>
            <h3 className="text-sm font-semibold">Your devices for this firm</h3>
            <ul
              className="mt-2 divide-y divide-border rounded-lg border border-border"
              aria-label="Your devices"
            >
              {s.devices.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <Smartphone className="size-4 shrink-0 text-emerald" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {d.label}
                      {d.thisDevice ? <Badge tone="success">This device</Badge> : null}
                    </p>
                    <p className="text-[0.8125rem] text-muted-foreground">
                      Added {formatDate(d.createdAt)}
                      {d.lastUsedAt ? ` · last notified ${formatDateTime(d.lastUsedAt)}` : ''}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate({ id: d.id, here: d.thisDevice })}
                    aria-label={`Remove ${d.label}`}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {s?.available ? (
          <div className="flex items-center gap-4 rounded-lg border border-border bg-background px-4 py-3">
            <div className="min-w-0 flex-1">
              <label htmlFor="push-case-names" className="block text-sm font-semibold">
                Show case names in notifications
              </label>
              <p id="push-case-names-hint" className="text-[0.8125rem] text-muted-foreground">
                Off: “You have 2 hearings tomorrow”. On: the case and court too, which anyone who
                sees your lock screen can read.
              </p>
            </div>
            <Switch
              id="push-case-names"
              checked={s.showCaseNames}
              disabled={names.isPending}
              describedBy="push-case-names-hint"
              onChange={(v) => names.mutate(v)}
            />
          </div>
        ) : null}
      </div>
    </Card>
  );
}
