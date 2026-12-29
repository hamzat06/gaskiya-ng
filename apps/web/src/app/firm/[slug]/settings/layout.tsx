'use client';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useFirm } from '@/components/firm/firm-context';
import { PageHeader } from '@/components/ui/page-header';
import { RouteTabs } from '@/components/ui/route-tabs';

/** One Settings area with a tab per page. Firm, Members, Storage, Billing and Audit log are for Admins. */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  const { firm } = useFirm();
  const active = usePathname().split('/settings/')[1]?.split('/')[0] ?? 'account';
  const tabs = [
    { key: 'account', href: '/settings/account', label: 'Your account' },
    { key: 'sessions', href: '/settings/sessions', label: 'Sessions' },
    { key: 'notifications', href: '/settings/notifications', label: 'Notifications' },
    ...(firm.membership.role === 'ADMIN'
      ? [
          { key: 'firm', href: '/settings/firm', label: 'Firm' },
          { key: 'members', href: '/settings/members', label: 'Members' },
          { key: 'storage', href: '/settings/storage', label: 'Storage' },
          { key: 'invoices', href: '/settings/invoices', label: 'Invoices' },
          { key: 'import-export', href: '/settings/import-export', label: 'Import and export' },
          { key: 'billing', href: '/settings/billing', label: 'Billing' },
          { key: 'audit', href: '/settings/audit', label: 'Audit log' },
        ]
      : []),
  ];
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Settings"
        description={
          firm.membership.role === 'ADMIN'
            ? `Your account, and ${firm.name}’s settings.`
            : 'Your account, sessions and notifications.'
        }
        className="mb-4 lg:mb-5"
      />
      <RouteTabs tabs={tabs} active={active} label="Settings" />
      <div className="pt-6">{children}</div>
    </div>
  );
}
