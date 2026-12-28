'use client';
import {
  CHANNEL_LABEL,
  CLIENT_UPDATE_BLOCK_TEXT,
  type ClientUpdateStatus,
  type Hearing,
  lagosDateKey,
  type TellClientResponse,
} from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import Link from 'next/link';
import { useReadOnly } from '@/components/firm/firm-context';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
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

/**
 * "Tell the client" on an upcoming hearing in the case's list, for when the tick was missed
 * (28 Dec 2026). Same rules as the tick; the API enforces them. Hidden once the client was told
 * about this date, and when the firm or the person's role can't send.
 */
export function TellClientButton({
  hearing,
  onDone,
}: {
  hearing: Hearing;
  onDone: () => Promise<unknown>;
}) {
  const readOnly = useReadOnly();
  const upcoming =
    hearing.state === 'UPCOMING' && hearing.canEdit && hearing.date >= lagosDateKey();
  const q = useClientUpdate(hearing.caseId, upcoming && !hearing.clientToldAt && !readOnly);
  const s = q.data;
  if (!upcoming || hearing.clientToldAt || readOnly || !s) return null;
  if (s.blocked === 'OFF' || s.blocked === 'NOT_ALLOWED') return null;
  if (s.blocked)
    return (
      <span className="inline-flex min-h-9 items-center text-[0.8125rem] text-muted-foreground">
        Tell the client: {CLIENT_UPDATE_BLOCK_TEXT[s.blocked].toLowerCase()}.&nbsp;
        <Link
          href={`/clients/${s.client.id}`}
          className="font-medium text-emerald-strong hover:underline"
        >
          Open the client
        </Link>
      </span>
    );
  const by = s.channels.map((c) => CHANNEL_LABEL[c].toLowerCase()).join(' and ');
  return (
    <ConfirmDialog
      trigger={
        <Button size="sm" variant="ghost" aria-label={`Tell the client about this hearing`}>
          <Send aria-hidden /> Tell the client
        </Button>
      }
      title={`Tell ${s.client.name} about this hearing?`}
      description={`They get a message by ${by} with the court, date, time and purpose. Notes and reasons are never sent.`}
      confirmLabel="Tell the client"
      pendingLabel="Sending…"
      onConfirm={async () => {
        const res = await api<TellClientResponse>(`/hearings/${hearing.id}/tell-client`, {
          method: 'POST',
        });
        await onDone();
        toast.success(`${s.client.name} will be told`, {
          description: `By ${res.channels.map((c) => CHANNEL_LABEL[c].toLowerCase()).join(' and ')}.`,
        });
      }}
    />
  );
}
