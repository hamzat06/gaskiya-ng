'use client';
import {
  ANTI_PHISHING_LINE,
  CASE_LINK_BLOCK_TEXT,
  type CaseLinkStatus,
  formatDate,
  formatDateTime,
} from '@gaskiya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Link2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { api, ApiError } from '@/lib/api';

export const caseLinkKey = (caseId: string) => ['case-link', caseId];

/** The client's case update link, on the case page (SPEC "Case update link"). */
export function ClientLinkCard({
  caseId,
  clientId,
  readOnly,
}: {
  caseId: string;
  clientId: string;
  readOnly: boolean;
}) {
  const qc = useQueryClient();
  const link = useQuery({
    queryKey: caseLinkKey(caseId),
    queryFn: () => api<CaseLinkStatus>(`/cases/${caseId}/link`),
  });
  const [made, setMade] = useState<string | null>(null);
  const [titleOpen, setTitleOpen] = useState(false);
  const done = (s: CaseLinkStatus, message: string) => {
    qc.setQueryData(caseLinkKey(caseId), s);
    void qc.invalidateQueries({ queryKey: ['audit'] });
    if (s.url) setMade(s.url);
    toast.success(message);
  };
  const call = (path: string, method: 'POST' | 'DELETE' = 'POST') =>
    api<CaseLinkStatus>(`/cases/${caseId}/link${path}`, {
      method,
      body: method === 'POST' ? {} : undefined,
    });
  const fresh = useMutation({ mutationFn: () => call('/new') });
  const send = useMutation({ mutationFn: () => call('/send') });
  const renew = useMutation({ mutationFn: () => call('/renew') });
  const off = useMutation({ mutationFn: () => call('', 'DELETE') });

  const s = link.data;
  if (!s) return null;
  const manage = s.canManage && !readOnly;
  const tone = s.state === 'ON' ? 'success' : s.state === 'EXPIRED' ? 'warning' : 'neutral';
  const word = s.state === 'ON' ? 'On' : s.state === 'EXPIRED' ? 'Expired' : 'Off';

  return (
    <Card>
      <CardHeader
        title="Client link"
        description="A page where the client follows this case, with a code by email. No account."
        action={<Badge tone={tone}>{word}</Badge>}
      />
      <CardContent className="space-y-4 text-sm">
        {s.state === 'OFF' ? (
          s.blocked ? (
            <p className="text-muted-foreground">
              {CASE_LINK_BLOCK_TEXT[s.blocked]}{' '}
              {/* A read-only firm can't edit clients (the API refuses too). */}
              {s.blocked === 'PLAN' || readOnly ? null : (
                <Link
                  href={`/clients/${clientId}/edit`}
                  className="font-medium text-emerald-strong hover:underline"
                >
                  Edit the client
                </Link>
              )}
            </p>
          ) : manage ? (
            <TurnOn caseId={caseId} status={s} onDone={done} />
          ) : (
            <p className="text-muted-foreground">
              Off. A Lawyer on the case or an Admin can turn it on.
            </p>
          )
        ) : (
          <>
            <dl className="grid gap-3">
              <Row label="The client sees">{s.clientTitle}</Row>
              <Row label="Codes go to">{s.clientEmail}</Row>
              <Row label={s.state === 'EXPIRED' ? 'Expired' : 'Works until'}>
                {s.expiresAt ? formatDate(s.expiresAt) : null}
              </Row>
              <Row label="Viewed">
                {s.viewCount
                  ? `${s.viewCount} ${s.viewCount === 1 ? 'time' : 'times'}, last ${formatDateTime(s.lastViewedAt!)}`
                  : 'Not yet'}
              </Row>
              <Row label="Turned on by">{s.createdByName}</Row>
            </dl>
            {s.lockedUntil ? (
              <Alert tone="info">
                Locked after 5 wrong codes until {formatDateTime(s.lockedUntil)}.
              </Alert>
            ) : null}
            {s.blocked ? (
              <Alert tone="info">
                {CASE_LINK_BLOCK_TEXT[s.blocked]} Until then the link doesn&apos;t work.
              </Alert>
            ) : null}
            {manage ? (
              <div className="flex flex-wrap gap-2">
                {s.state === 'ON' ? (
                  <>
                    <ConfirmDialog
                      trigger={<Button size="sm">Email to client</Button>}
                      title="Email the link to the client?"
                      description={`A new link goes to ${s.clientEmail}. The old link stops working.`}
                      confirmLabel="Send"
                      pendingLabel="Sending…"
                      onConfirm={async () =>
                        done(await send.mutateAsync(), 'Link emailed to the client')
                      }
                    />
                    <ConfirmDialog
                      trigger={
                        <Button size="sm" variant="outline">
                          Get a new link
                        </Button>
                      }
                      title="Make a new link?"
                      description="The old link stops working at once. You can copy the new one."
                      confirmLabel="Make a new link"
                      pendingLabel="Making…"
                      onConfirm={async () => done(await fresh.mutateAsync(), 'New link made')}
                    />
                    <Button size="sm" variant="outline" onClick={() => setTitleOpen(true)}>
                      Change title
                    </Button>
                  </>
                ) : null}
                <ConfirmDialog
                  trigger={
                    <Button size="sm" variant="outline">
                      Renew for 90 days
                    </Button>
                  }
                  title="Renew the link for 90 days?"
                  description="It keeps working for 90 days from today."
                  confirmLabel="Renew"
                  pendingLabel="Renewing…"
                  onConfirm={async () =>
                    done(await renew.mutateAsync(), 'Link renewed for 90 days')
                  }
                />
                <ConfirmDialog
                  trigger={
                    <Button size="sm" variant="destructive-outline">
                      Turn off
                    </Button>
                  }
                  title="Turn off the client link?"
                  description="The link stops working at once. Turning it on again makes a new link."
                  confirmLabel="Turn off"
                  pendingLabel="Turning off…"
                  destructive
                  onConfirm={async () => done(await off.mutateAsync(), 'Client link turned off')}
                />
              </div>
            ) : null}
          </>
        )}
      </CardContent>
      {s.clientTitle ? (
        <TitleDialog
          caseId={caseId}
          status={s}
          open={titleOpen}
          onOpenChange={setTitleOpen}
          onDone={done}
        />
      ) : null}
      <MadeDialog url={made} onClose={() => setMade(null)} />
    </Card>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

/** The title and an explicit "this is what the client will see" before it goes live. */
function TitleForm({
  initial,
  submitLabel,
  pendingLabel,
  onSubmit,
  onCancel,
}: {
  initial: string;
  submitLabel: string;
  pendingLabel: string;
  onSubmit: (clientTitle: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(initial);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={async (e) => {
        e.preventDefault();
        if (title.trim().length < 2) return setError('Give the case a title for the client');
        if (!confirmed) return setError('Confirm that this is what the client will see');
        setBusy(true);
        setError('');
        try {
          await onSubmit(title.trim());
        } catch (err) {
          setError(
            err instanceof ApiError ? err.message : 'Something went wrong. Please try again.',
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <DialogBody className="space-y-4">
        {error ? <Alert>{error}</Alert> : null}
        <Field
          id="client-title"
          label="Title the client sees"
          hint="Filled in from the case title. Change it if the client knows the matter by another name, or if the title holds anything they shouldn't see."
        >
          <Input
            id="client-title"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <div className="rounded-xl border border-border bg-ivory p-4">
          <p className="text-[0.75rem] font-semibold tracking-wide text-muted-foreground uppercase">
            This is what the client will see
          </p>
          <p className="mt-2 font-display text-lg font-semibold text-evergreen">
            {title.trim() || '…'}
          </p>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[0.8125rem] text-muted-foreground">
            <li>The court, the case status and the next hearing date</li>
            <li>Your latest &ldquo;Client update&rdquo;, if you write one with an outcome</li>
            <li>Never outcomes, notes, documents, parties or the suit number</li>
            <li>{ANTI_PHISHING_LINE}</li>
          </ul>
        </div>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-sm font-medium">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-emerald-strong"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          I&apos;ve checked: this is what the client will see.
        </label>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !confirmed}>
          {busy ? pendingLabel : submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

function TurnOn({
  caseId,
  status,
  onDone,
}: {
  caseId: string;
  status: CaseLinkStatus;
  onDone: (s: CaseLinkStatus, message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <p className="text-muted-foreground">
        Off. Turn it on to give{' '}
        {status.clientEmail ? `the client (${status.clientEmail})` : 'the client'} a link that works
        for 90 days.
      </p>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Link2 aria-hidden /> Turn on
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader
            title="Turn on the client link"
            description="Check the title first. The client sees it at the top of their page."
          />
          {open ? (
            <TitleForm
              initial={status.caseTitle}
              submitLabel="Turn on"
              pendingLabel="Turning on…"
              onCancel={() => setOpen(false)}
              onSubmit={async (clientTitle) => {
                const s = await api<CaseLinkStatus>(`/cases/${caseId}/link`, {
                  body: { clientTitle, confirmed: true },
                });
                setOpen(false);
                onDone(s, 'Client link turned on');
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function TitleDialog({
  caseId,
  status,
  open,
  onOpenChange,
  onDone,
}: {
  caseId: string;
  status: CaseLinkStatus;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: (s: CaseLinkStatus, message: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader title="Change the title the client sees" />
        {open ? (
          <TitleForm
            initial={status.clientTitle ?? status.caseTitle}
            submitLabel="Save title"
            pendingLabel="Saving…"
            onCancel={() => onOpenChange(false)}
            onSubmit={async (clientTitle) => {
              const s = await api<CaseLinkStatus>(`/cases/${caseId}/link/title`, {
                method: 'PUT',
                body: { clientTitle, confirmed: true },
              });
              onOpenChange(false);
              onDone(s, 'Title changed');
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Shown once: only a hash of the link is kept, so it can't be shown again later. */
function MadeDialog({ url, onClose }: { url: string | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog
      open={!!url}
      onOpenChange={(o) => {
        if (!o) {
          setCopied(false);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader
          title="Copy the link now"
          description="For your security we don't keep it, so it can't be shown again. Later, use Email to client or Get a new link."
        />
        <DialogBody className="space-y-3">
          <Input
            readOnly
            value={url ?? ''}
            aria-label="Client link"
            className="font-mono text-[0.8125rem]"
            onFocus={(e) => e.target.select()}
          />
          <p className="text-[0.8125rem] text-muted-foreground">
            Send it only to the client. Each visit asks for a code sent to their email.
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Done
          </Button>
          <Button
            onClick={async () => {
              await navigator.clipboard.writeText(url ?? '');
              setCopied(true);
            }}
          >
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{' '}
            {copied ? 'Copied' : 'Copy link'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
