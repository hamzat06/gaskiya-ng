'use client';
import type { MeResponse } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import { AuthCard } from '@/components/auth/auth-card';
import { AddFirmChoices } from '@/components/firm/add-firm-choices';
import { logout } from '@/components/shell/accounts';
import { api } from '@/lib/api';

/**
 * Signed in, but in no firm: removed, left, or the firm closed. The way back is the same three
 * choices as "Add a firm": an invite to this email, another email, or a firm of their own.
 */
export default function NoFirmPage() {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('/me') });
  const email = me.data?.user.email;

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
      <AddFirmChoices headingLevel={2} showJoin onCreateFirm={createFirm} />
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
