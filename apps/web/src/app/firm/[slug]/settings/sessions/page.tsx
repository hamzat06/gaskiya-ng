'use client';
import type { SessionsResponse } from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Laptop, Smartphone } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { ListSkeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toaster';
import { api, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/dates';

const isPhone = (device: string) => /iphone|android|mobile|ipad/i.test(device);

export default function SessionsPage() {
  const qc = useQueryClient();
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
    </div>
  );
}
