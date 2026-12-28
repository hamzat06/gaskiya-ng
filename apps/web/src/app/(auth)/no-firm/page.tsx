'use client';
import {
  type AuthResult,
  type MeResponse,
  type MyInvitesResponse,
  ROLE_LABEL,
} from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { AuthCard } from '@/components/auth/auth-card';
import { addAccountUrl, logout } from '@/components/shell/accounts';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { goAfterAuth } from '@/lib/after-auth';
import { api, ApiError } from '@/lib/api';

/**
 * Signed in, but in no firm: removed, left, or the firm closed. The way back is an invite to this
 * email (listed here, one click to join), a firm of their own, or another email.
 */
export default function NoFirmPage() {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('/me') });
  const invites = useQuery({
    queryKey: ['invites', 'mine'],
    queryFn: () => api<MyInvitesResponse>('/invites/mine'),
  });
  const [joining, setJoining] = useState<string | null>(null);
  const [error, setError] = useState('');
  const email = me.data?.user.email;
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

  // Keep the account this page is for (?account=n) when creating a firm.
  const createFirm = () => {
    const q = new URLSearchParams(window.location.search);
    q.set('add-firm', '1');
    window.location.assign(`/signup?${q.toString()}`);
  };

  return (
    <AuthCard
      title="You're not in a firm yet"
      subtitle={
        email ? (
          <>
            Signed in as <Email value={email} />.
          </>
        ) : undefined
      }
      footer={
        <button
          type="button"
          onClick={() => void logout()}
          className="font-medium text-emerald-strong hover:underline"
        >
          Log out
        </button>
      }
    >
      {error ? <Alert className="mb-4">{error}</Alert> : null}

      {invites.isPending ? (
        <p className="text-sm text-muted-foreground" role="status">
          Checking for invites…
        </p>
      ) : list.length ? (
        <section aria-labelledby="invites-heading">
          <h2 id="invites-heading" className="text-sm font-semibold">
            Invites for you
          </h2>
          <ul className="mt-3 divide-y divide-border rounded-xl border border-border">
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
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">
          No invites waiting. To join your firm, ask one of its Admins to invite{' '}
          {email ? <Email value={email} /> : 'you'}. It will show up here.
        </p>
      )}

      <div className="mt-6 grid gap-3">
        {/* Main action only once we know there are no invites; it never changes colour mid-load. */}
        <Button
          variant={invites.isPending || list.length ? 'outline' : 'default'}
          onClick={createFirm}
        >
          Create a firm
        </Button>
        <Button variant="outline" onClick={() => window.location.assign(addAccountUrl())}>
          Sign in with another email
        </Button>
      </div>
    </AuthCard>
  );
}

/** An email that may wrap after the @ on a narrow screen, never mid-word. */
function Email({ value }: { value: string }) {
  const at = value.indexOf('@');
  return (
    <span className="font-medium text-foreground">
      {at > 0 ? (
        <>
          {value.slice(0, at)}
          <wbr />
          {value.slice(at)}
        </>
      ) : (
        value
      )}
    </span>
  );
}
