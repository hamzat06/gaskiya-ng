'use client';
import type { SessionsResponse } from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { api, ApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/dates';

export default function SessionsPage() {
  const qc = useQueryClient();
  const sessions = useQuery({
    queryKey: ['me', 'sessions'],
    queryFn: () => api<SessionsResponse>('/me/sessions'),
  });
  const end = useMutation({
    mutationFn: (id: string) => api(`/me/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me', 'sessions'] }),
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="font-display text-2xl font-semibold text-evergreen">Sessions</h1>
        <p className="text-sm text-muted-foreground">
          Devices signed in to your account. End any you don&apos;t recognise.
        </p>
      </header>
      {end.error ? (
        <Alert>
          {end.error instanceof ApiError ? end.error.message : 'Could not end that session.'}
        </Alert>
      ) : null}
      {sessions.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {sessions.error ? <Alert>Could not load your sessions. Refresh to try again.</Alert> : null}
      <ul className="divide-y rounded-lg border bg-white">
        {[...(sessions.data?.sessions ?? [])]
          .sort((a, b) => Number(b.current) - Number(a.current))
          .map((s) => (
            <li
              key={s.id}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="font-medium">
                  {s.device}
                  {s.current ? (
                    <span className="ml-2 rounded-full bg-emerald-strong/10 px-2 py-0.5 text-xs font-medium text-emerald-strong">
                      This device
                    </span>
                  ) : null}
                </p>
                <p className="text-sm text-muted-foreground">
                  Last active {formatDateTime(s.lastUsedAt)}
                  {s.ip ? ` · ${s.ip}` : ''}
                </p>
                <p className="text-xs text-muted-foreground">
                  Signed in {formatDateTime(s.createdAt)}
                </p>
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
          ))}
      </ul>
    </div>
  );
}
