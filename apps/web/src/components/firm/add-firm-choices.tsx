'use client';
import { type AuthResult, ROLE_LABEL } from '@gaskiya/shared';
import { useState } from 'react';
import { addAccountUrl, useMyInvites } from '@/components/shell/accounts';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { goAfterAuth } from '@/lib/after-auth';
import { api, ApiError } from '@/lib/api';

/**
 * Ways into a firm for someone with none open (the no-firm page): join a firm that invited you,
 * sign in with a different email, or create a firm. The firm switcher's "Add a firm" has its own
 * pop-up (firm-menu.tsx).
 */
export function AddFirmChoices({
  onCreateFirm,
  headingLevel = 3,
  showJoin = false,
}: {
  onCreateFirm: () => void;
  headingLevel?: 2 | 3;
  showJoin?: boolean;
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

  const action = 'mt-3 w-full sm:w-auto';
  return (
    <div className="divide-y divide-border [&>section]:py-5 [&>section:first-child]:pt-0 [&>section:last-child]:pb-0">
      {showJoin ? (
        <section aria-labelledby="add-firm-join">
          <H id="add-firm-join" className="font-semibold">
            Join a firm
          </H>
          {error ? <Alert className="mt-3">{error}</Alert> : null}
          {invites.isPending ? (
            <p className="mt-1 text-sm text-muted-foreground" role="status">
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
            <p className="mt-1 text-sm text-muted-foreground">
              Ask an Admin of the firm to invite you. Their invite will appear in your firm
              switcher.
            </p>
          )}
        </section>
      ) : null}

      <section aria-labelledby="add-firm-email">
        <H id="add-firm-email" className="font-semibold">
          Use a different email
        </H>
        <p className="mt-1 text-sm text-muted-foreground">
          If the firm knows you by another email, sign in with it too. This one stays signed in.
        </p>
        <Button
          variant="outline"
          className={action}
          onClick={() => window.location.assign(addAccountUrl())}
        >
          Sign in with another email
        </Button>
      </section>

      <section aria-labelledby="add-firm-new">
        <H id="add-firm-new" className="font-semibold">
          Create a new firm
        </H>
        <p className="mt-1 text-sm text-muted-foreground">
          Your own firm, with its own members, cases and subscription. 14-day free trial.
        </p>
        <Button variant="outline" className={action} onClick={onCreateFirm}>
          Create a firm
        </Button>
      </section>
    </div>
  );
}
