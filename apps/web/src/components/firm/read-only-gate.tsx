'use client';
import Link from 'next/link';
import { Alert } from '@/components/ui/alert';
import { useFirm, useReadOnly } from './firm-context';

/**
 * Add and edit pages on a read-only firm (subscription ended): a notice in place of the form, so
 * nobody fills in a form that can't be saved (29 Dec 2026). The pages' own buttons are hidden
 * already; this covers an address opened directly or from a bookmark. The API refuses writes
 * either way.
 */
export function ReadOnlyGate({ children }: { children: React.ReactNode }) {
  const readOnly = useReadOnly();
  const { firm } = useFirm();
  if (!readOnly) return <>{children}</>;
  const admin = firm.membership.role === 'ADMIN';
  return (
    <Alert tone="info">
      {firm.name} is read-only because its subscription has ended: you can see everything, but
      nothing can be added or changed.{' '}
      <Link
        href={admin ? '/settings/billing' : '/plan-ended'}
        className="font-medium text-emerald-strong underline"
      >
        {admin ? 'Choose a plan' : 'What this means'}
      </Link>
    </Alert>
  );
}
