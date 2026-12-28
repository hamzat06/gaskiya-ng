'use client';
import { formatDate, type SessionsResponse, type TrustedDevicesResponse } from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Laptop, ShieldCheck, Smartphone } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useFirm } from '@/components/firm/firm-context';
import { ListSkeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/dates';

const isPhone = (device: string) => /iphone|android|mobile|ipad/i.test(device);

export default function SessionsPage() {
  const qc = useQueryClient();
  const { me } = useFirm();
  const sessions = useQuery({
    queryKey: ['me', 'sessions'],
    queryFn: () => api<SessionsResponse>('/me/sessions'),
  });
  const end = useMutation({
    mutationFn: (id: string) => api(`/me/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      toast.success('Session ended');
      await qc.invalidateQueries({ queryKey: ['me', 'sessions'] });
    },
  });
  const list = [...(sessions.data?.sessions ?? [])].sort(
    (a, b) => Number(b.current) - Number(a.current),
  );

  return (
    <div className="space-y-4">
      {end.error ? (
        <Alert>
          {end.error instanceof ApiError ? end.error.message : 'Could not end that session.'}
        </Alert>
      ) : null}
      {sessions.error ? <Alert>Could not load your sessions. Refresh to try again.</Alert> : null}
      {sessions.isLoading ? <ListSkeleton rows={2} /> : null}
      {sessions.data ? (
        <Card>
          <CardHeader
            title="Where you're signed in"
            description="End any session you don't recognise. That device will need to log in again."
          />
          <ul aria-label="Signed-in devices" className="divide-y divide-border">
            {list.map((s) => {
              const Icon = isPhone(s.device) ? Smartphone : Laptop;
              return (
                <li
                  key={s.id}
                  className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {s.device}
                        {s.current ? <Badge tone="success">This device</Badge> : null}
                      </p>
                      <p className="text-[0.8125rem] text-muted-foreground">
                        Last active {formatDateTime(s.lastUsedAt)}
                        {s.ip ? ` · ${s.ip}` : ''}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Signed in {formatDateTime(s.createdAt)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {s.firms.length
                          ? `Firms: ${s.firms.join(', ')}`
                          : 'Not signed in to any firm'}
                      </p>
                    </div>
                  </div>
                  {s.current ? null : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={end.isPending && end.variables === s.id}
                      onClick={() => end.mutate(s.id)}
                    >
                      {end.isPending && end.variables === s.id ? 'Ending…' : 'End session'}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
      {me.user.twoStepEnabled ? <TrustedDevices /> : null}
    </div>
  );
}

/** Browsers that skip the two-step code ("Don't ask again on this device"), for 30 days. */
function TrustedDevices() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['me', 'trusted-devices'],
    queryFn: () => api<TrustedDevicesResponse>('/me/trusted-devices'),
  });
  const done = async (msg: string) => {
    toast.success(msg, { description: 'It will ask for a code at the next login.' });
    await qc.invalidateQueries({ queryKey: ['me', 'trusted-devices'] });
  };
  const forget = useMutation({
    mutationFn: (id: string) => api(`/me/trusted-devices/${id}`, { method: 'DELETE' }),
    onSuccess: () => done('Device forgotten'),
    onError: () => toast.error('Could not forget that device. Try again.'),
  });
  const devices = [...(q.data?.devices ?? [])].sort(
    (a, b) => Number(b.current) - Number(a.current),
  );
  if (q.error) return <Alert>Could not load your trusted devices. Refresh to try again.</Alert>;
  if (!q.data) return null;
  return (
    <Card>
      <CardHeader
        title="Devices that skip the code"
        description="These browsers were trusted at login, so they don't ask for a two-step code for 30 days. Forget any you no longer use."
        action={
          devices.length > 1 ? (
            <ConfirmDialog
              trigger={
                <Button variant="outline" size="sm">
                  Forget all
                </Button>
              }
              title="Forget every trusted device?"
              description="Every browser, this one included, will ask for a two-step code at its next login. Nobody is signed out now."
              confirmLabel="Forget all"
              pendingLabel="Forgetting…"
              onConfirm={async () => {
                await api('/me/trusted-devices', { method: 'DELETE' });
                await done('All devices forgotten');
              }}
            />
          ) : null
        }
      />
      {devices.length ? (
        <ul aria-label="Trusted devices" className="divide-y divide-border">
          {devices.map((d) => {
            const Icon = isPhone(d.device) ? Smartphone : Laptop;
            const busy = forget.isPending && forget.variables === d.id;
            return (
              <li
                key={d.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {d.device}
                      {d.current ? <Badge tone="success">This device</Badge> : null}
                    </p>
                    <p className="text-[0.8125rem] text-muted-foreground">
                      Trusted {formatDate(d.createdAt)} · until {formatDate(d.expiresAt)}
                    </p>
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => forget.mutate(d.id)}
                  aria-label={`Forget ${d.device}${d.current ? ' (this device)' : ''}`}
                >
                  {busy ? 'Forgetting…' : 'Forget this device'}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="flex items-center gap-2 px-5 pb-5 text-sm text-muted-foreground sm:px-6">
          <ShieldCheck className="size-4 text-emerald-strong" aria-hidden />
          No trusted devices. Every login asks for a code.
        </p>
      )}
    </Card>
  );
}
