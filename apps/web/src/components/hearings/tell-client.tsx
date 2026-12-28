'use client';
import {
  CHANNEL_LABEL,
  CLIENT_UPDATE_BLOCK_TEXT,
  type ClientUpdateStatus,
  type TellClientResponse,
} from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { toast } from '@/components/ui/toaster';
import { api, ApiError } from '@/lib/api';

/** Whether this person may tell the case's client (firm switch, role, consent, contact). */
export function useClientUpdate(caseId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['client-update', caseId],
    queryFn: () => api<ClientUpdateStatus>(`/cases/${caseId}/client-update`),
    enabled,
  });
}

/**
 * The "Tell the client" tick on Add a hearing and Record the outcome (decided 28 Dec 2026).
 * Hidden when the firm hasn't switched client updates on or this person can't send them;
 * disabled, with the reason, until the client agreed to updates and has an email.
 */
export function TellClientTick({
  status,
  checked,
  onChange,
}: {
  status: ClientUpdateStatus | undefined;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  if (!status || status.blocked === 'OFF' || status.blocked === 'NOT_ALLOWED') return null;
  const blocked = status.blocked;
  const by = status.channels.map((c) => CHANNEL_LABEL[c].toLowerCase()).join(' and ');
  return (
    <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5">
      <label
        className={`flex min-h-9 items-center gap-3 text-sm font-medium ${blocked ? 'cursor-not-allowed text-muted-foreground' : 'cursor-pointer'}`}
      >
        <input
          type="checkbox"
          className="size-4 accent-emerald-strong"
          checked={!blocked && checked}
          disabled={!!blocked}
          aria-describedby="tell-client-hint"
          onChange={(e) => onChange(e.target.checked)}
        />
        Tell the client ({status.client.name})
      </label>
      <p id="tell-client-hint" className="mt-0.5 pl-7 text-[0.8125rem] text-muted-foreground">
        {blocked ? (
          <>
            {CLIENT_UPDATE_BLOCK_TEXT[blocked]}.{' '}
            <Link
              href={`/clients/${status.client.id}`}
              className="font-medium text-emerald-strong hover:underline"
            >
              Open the client
            </Link>
          </>
        ) : (
          `By ${by}: the court, date, time and purpose only. Notes and reasons are never sent.`
        )}
      </p>
    </div>
  );
}

/** Sends the update after the hearing is saved; the hearing stays saved if this fails. */
export async function tellClient(hearingId: string, clientName: string) {
  try {
    const res = await api<TellClientResponse>(`/hearings/${hearingId}/tell-client`, {
      method: 'POST',
    });
    toast.success(`${clientName} will be told`, {
      description: `By ${res.channels.map((c) => CHANNEL_LABEL[c].toLowerCase()).join(' and ')}.`,
    });
  } catch (err) {
    toast.error('The hearing was saved, but the client wasn’t told', {
      description: err instanceof ApiError ? err.message : 'Try again from the case.',
    });
  }
}
