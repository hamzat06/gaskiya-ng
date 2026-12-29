import type { Role } from '@gaskiya/shared';
import {
  Bell,
  CreditCard,
  FileSpreadsheet,
  HardDrive,
  type LucideIcon,
  MonitorSmartphone,
  ReceiptText,
  ScrollText,
  UserRound,
  Users,
  Building2,
} from 'lucide-react';

export interface SettingsSection {
  /** The first path segment after /settings/. */
  key: string;
  label: string;
  /** One line under the name in the phone list. */
  hint: string;
  icon: LucideIcon;
}

export interface SettingsGroup {
  label: string;
  sections: SettingsSection[];
}

const YOU: SettingsGroup = {
  label: 'You',
  sections: [
    {
      key: 'account',
      label: 'Your account',
      hint: 'Name, email, password, two-step login',
      icon: UserRound,
    },
    {
      key: 'notifications',
      label: 'Notifications',
      hint: 'Reminders, how they reach you, client updates',
      icon: Bell,
    },
    { key: 'sessions', label: 'Sessions', hint: 'Where you’re signed in', icon: MonitorSmartphone },
  ],
};

const FIRM: SettingsGroup = {
  label: 'Firm',
  sections: [
    {
      key: 'firm',
      label: 'Firm',
      hint: 'Details, logo, colour and two-step login for everyone',
      icon: Building2,
    },
    { key: 'members', label: 'Members', hint: 'Invite people and set their roles', icon: Users },
    { key: 'billing', label: 'Billing', hint: 'Your plan and payments', icon: CreditCard },
    { key: 'storage', label: 'Storage', hint: 'Space used by documents', icon: HardDrive },
    {
      key: 'invoices',
      label: 'Invoices',
      hint: 'Numbering, bank details and reminders',
      icon: ReceiptText,
    },
    {
      key: 'import-export',
      label: 'Import and export',
      hint: 'Bring clients and cases in from Excel',
      icon: FileSpreadsheet,
    },
    { key: 'audit', label: 'Audit log', hint: 'Who did what, and when', icon: ScrollText },
  ],
};

/** The Settings sections a person may open: everyone has "You"; "Firm" is for Admins. */
export function settingsGroups(role: Role): SettingsGroup[] {
  return role === 'ADMIN' ? [YOU, FIRM] : [YOU];
}
