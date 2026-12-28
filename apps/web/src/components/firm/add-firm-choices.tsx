'use client';
import { type AuthResult, ROLE_LABEL } from '@gaskiya/shared';
import { Building2, Check, Copy, MailOpen, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { addAccountUrl, useMyInvites } from '@/components/shell/accounts';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toaster';
import { goAfterAuth } from '@/lib/after-auth';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * The three ways into another firm, for "Add a firm" and the no-firm page:
 * 1. an invite to this email (join in one click, or copy the email to send to an Admin);
 * 2. a firm that knows you by another email (sign in with it too);
 * 3. a new firm of your own.
 */
export function AddFirmChoices({
  email,
  onCreateFirm,
  headingLevel = 2,
}: {
  email: string | undefined;
  onCreateFirm: () => void;
  headingLevel?: 2 | 3;
}) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  const invites = useMyInvites();
  const [joining, setJoining] = useState<string | null>(null);
  const [error, setError] = useState('');
  const list = invites.data?.invites ?? [];

  const join = async (id: string) => {
    setJoining(id);
    setError('');
    try {
      goAfterAuth(await api<AuthResult>(`/invites/${id}/join`, { method: 'POST' }));
    } catch (err) {
      setJoining(null);
      void invites.refetch();
      setError(err instanceof ApiError ? err.message : 'Could not join. Try again.');
    }
  };

  const section = 'rounded-xl border border-border bg-card p-4 sm:p-5';
  const head = (icon: React.ReactNode, title: string) => (
    <H className="flex items-center gap-2.5 font-semibold">
      <span className="text-emerald" aria-hidden>
        {icon}
      </span>
      {title}
    </H>
  );

  return (
    <div className="space-y-3">
      <section className={section} aria-label="I've been invited">
        {head(<MailOpen className="size-5" />, "I've been invited")}
        {error ? <Alert className="mt-3">{error}</Alert> : null}
        {invites.isPending ? (
          <p className="mt-2 text-sm text-muted-foreground" role="status">
            Checking for invites…
          </p>
        ) : list.length ? (
          <ul className="mt-3 divide-y divide-border rounded-lg border border-border">
            {list.map((i) => (
              <li key={i.id} className="flex items-center gap-3 p-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{i.firmName}</span>
                  <span className="block truncate text-sm text-muted-foreground">
                    {ROLE_LABEL[i.role]} · from {i.invitedByName}
                  </span>
                </span>
                <Button
                  size="sm"
                  disabled={!!joining}
                  onClick={() => void join(i.id)}
                  aria-label={`Join ${i.firmName} as ${ROLE_LABEL[i.role]}`}
                >
                  {joining === i.id ? 'Joining…' : 'Join'}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              No invites waiting. Ask an Admin of the firm to invite this email. The invite will
              show up here and in your firm switcher.
            </p>
            {email ? <CopyEmail email={email} /> : null}
          </>
        )}
      </section>

      <section className={section} aria-label="I'm already in a firm under another email">
        {head(<UserPlus className="size-5" />, "I'm already in a firm under another email")}
        <p className="mt-2 text-sm text-muted-foreground">
          Sign in with that email as well. You stay signed in as this one, and its firms show in
          your firm switcher.
        </p>
        <Button
          variant="outline"
          className="mt-3 w-full sm:w-auto"
          onClick={() => window.location.assign(addAccountUrl())}
        >
          Sign in with another email
        </Button>
      </section>

      <section className={section} aria-label="Start a new firm">
        {head(<Building2 className="size-5" />, 'Start a new firm')}
        <p className="mt-2 text-sm text-muted-foreground">
          A separate firm with its own members, cases and subscription, on a 14-day free trial.
        </p>
        <Button variant="outline" className="mt-3 w-full sm:w-auto" onClick={onCreateFirm}>
          Create a firm
        </Button>
      </section>
    </div>
  );
}

/** The email to send to an Admin, with a Copy button. It wraps after the @, never mid-word. */
function CopyEmail({ email }: { email: string }) {
  const [copied, setCopied] = useState(false);
  const at = email.indexOf('@');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(email);
      setCopied(true);
      toast.success('Email copied');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy. Select the email and copy it instead.");
    }
  };
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 p-2 pl-3">
      <span className="min-w-0 flex-1 text-sm font-medium select-all">
        {at > 0 ? (
          <>
            {email.slice(0, at)}
            <wbr />
            {email.slice(at)}
          </>
        ) : (
          email
        )}
      </span>
      <Button
        size="sm"
        variant="outline"
        onClick={() => void copy()}
        aria-label={copied ? 'Email copied' : `Copy ${email}`}
        className={cn(copied && 'text-emerald-strong')}
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}
