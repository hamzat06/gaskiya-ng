import {
  BarChart3,
  Briefcase,
  CalendarClock,
  LayoutDashboard,
  ReceiptText,
  type LucideIcon,
  ScanSearch,
  Settings,
  Trash2,
  Users,
} from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  adminOnly?: boolean;
  /** Hidden from Staff unless an Admin lets them view invoices. */
  invoices?: boolean;
  /** Admins (a "Pro" tag below Pro), and Staff with Billing access on Pro. */
  analytics?: boolean;
}

// The proxy rewrites {slug}.gaskiya.ng/x to /firm/{slug}/x, so links are written as the browser
// sees them ("/cases"), not with the /firm prefix. Documents join when built.
export const MAIN_NAV: NavItem[] = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/hearings', label: 'Hearings', icon: CalendarClock },
  { href: '/cases', label: 'Cases', icon: Briefcase },
  { href: '/clients', label: 'Clients', icon: Users },
  { href: '/invoices', label: 'Invoices', icon: ReceiptText, invoices: true },
  { href: '/conflicts', label: 'Conflict check', icon: ScanSearch },
  { href: '/analytics', label: 'Analytics', icon: BarChart3, analytics: true },
];

export const FOOTER_NAV: NavItem[] = [
  { href: '/trash', label: 'Trash', icon: Trash2, adminOnly: true },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export function isActive(href: string, pathname: string) {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}
