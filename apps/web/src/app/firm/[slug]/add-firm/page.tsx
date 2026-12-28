'use client';
import type { MeResponse } from '@gaskiya/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { AddFirmChoices } from '@/components/firm/add-firm-choices';
import { PageHeader } from '@/components/ui/page-header';
import { api } from '@/lib/api';
import { WEB_URL } from '@/lib/urls';

/** Firm switcher → Add a firm: join by invite, sign in with another email, or start a firm. */
export default function AddFirmPage() {
  // Already loaded by the firm layout; this reads the same cache.
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('/me'), retry: false });
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Add a firm"
        description="Work with more than one firm from one login, and switch between them without signing out."
      />
      <AddFirmChoices
        email={me.data?.user.email}
        onCreateFirm={() => window.location.assign(`${WEB_URL}/signup?add-firm=1`)}
      />
      <p className="mt-6 text-sm text-muted-foreground">
        More help:{' '}
        <Link
          href={`${WEB_URL}/help/accounts-and-firms`}
          className="font-medium text-emerald-strong hover:underline"
        >
          Several firms and accounts
        </Link>
      </p>
    </div>
  );
}
