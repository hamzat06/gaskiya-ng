'use client';
import { SubscriptionBanner } from '@/components/billing/subscription-banner';
import { TwoStepResetBanner } from '@/components/settings/two-step-reset-banner';
import type { CurrentFirmResponse, MeResponse } from '@gaskiya/shared';
import { planHas, ROLE_LABEL } from '@gaskiya/shared';
import {
  Check,
  ChevronDown,
  Download,
  LogOut,
  Menu,
  MonitorSmartphone,
  PanelLeftClose,
  PanelLeftOpen,
  UserRound,
  UsersRound,
  UserPlus,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { Logo } from '@/components/brand/logo';
import { Avatar } from '@/components/ui/avatar';
import { Dialog, DialogTitle, SheetContent } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { SearchPalette } from '@/components/search/search-palette';
import { HelpMenu } from './help-menu';
import {
  addAccountUrl,
  logout,
  logoutAll,
  logoutOfFirm,
  openFirmAs,
  useAccounts,
  useKeepAccountChoice,
} from './accounts';
import { FirmMenu } from './firm-menu';
import { FOOTER_NAV, isActive, MAIN_NAV, type NavItem } from './nav';
import { useServiceWorker } from '@/lib/pwa';
import { installNow, IosInstallDialog, useInstallable } from '@/components/pwa/install-card';

/** Kept for existing imports (`logout` from app-shell). */
export { logout };

const COLLAPSE_KEY = 'gsk-sidebar';

/** Sidebar + top bar around every firm page. Sidebar: full or an icon rail on laptops, a drawer on phones. */
export function AppShell({
  firm,
  me,
  children,
}: {
  firm: CurrentFirmResponse;
  me: MeResponse;
  children: ReactNode;
}) {
  const raw = usePathname();
  // The App Router sees the rewritten path; strip /firm/{slug} to match our links.
  const pathname = raw.replace(new RegExp(`^/firm/${firm.slug}`), '') || '/';
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(
    () => typeof window !== 'undefined' && localStorage.getItem(COLLAPSE_KEY) === '1',
  );
  useEffect(() => setDrawer(false), [pathname]);
  const toggle = () =>
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1');
      return !c;
    });
  const isAdmin = firm.membership.role === 'ADMIN';
  useKeepAccountChoice();
  useServiceWorker();

  return (
    <div className="min-h-dvh bg-background lg:flex">
      <aside
        className={cn(
          'isolate hidden shrink-0 bg-evergreen transition-[width] duration-200 lg:sticky lg:top-0 lg:block lg:h-dvh',
          collapsed ? 'w-[4.5rem]' : 'w-64',
        )}
      >
        <SidebarTexture />
        <Sidebar
          pathname={pathname}
          firm={firm}
          me={me}
          isAdmin={isAdmin}
          collapsed={collapsed}
          onToggle={toggle}
        />
      </aside>

      <Dialog open={drawer} onOpenChange={setDrawer}>
        <SheetContent
          side="left"
          className="isolate w-72 bg-evergreen lg:hidden"
          aria-describedby={undefined}
        >
          <DialogTitle className="sr-only">Menu</DialogTitle>
          <SidebarTexture />
          <Sidebar pathname={pathname} firm={firm} me={me} isAdmin={isAdmin} collapsed={false} />
        </SheetContent>
      </Dialog>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-border bg-background/85 px-4 backdrop-blur-md sm:gap-3 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => setDrawer(true)}
            className="inline-flex size-10 items-center justify-center rounded-lg border border-border-strong bg-card text-foreground lg:hidden"
            aria-label="Open menu"
          >
            <Menu className="size-5" aria-hidden />
          </button>
          <Link href="/" className="lg:hidden" aria-label="Gaskiya home">
            <Logo surface="light" size="sm" wordmarkClassName="max-[389px]:hidden" />
          </Link>
          <div className="flex flex-1 justify-end sm:justify-start">
            <SearchPalette />
          </div>
          <HelpMenu />
          <AccountMenu
            me={me}
            firmId={firm.id}
            role={ROLE_LABEL[firm.membership.role]}
            isAdmin={isAdmin}
          />
        </header>
        <SubscriptionBanner firm={firm} />
        <TwoStepResetBanner me={me} />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-16 sm:px-6 lg:px-8 lg:pt-8">
          {children}
        </main>
      </div>
    </div>
  );
}

function Sidebar({
  pathname,
  firm,
  me,
  isAdmin,
  collapsed,
  onToggle,
}: {
  pathname: string;
  firm: CurrentFirmResponse;
  me: MeResponse;
  isAdmin: boolean;
  collapsed: boolean;
  onToggle?: () => void;
}) {
  const analytics = planHas(firm.plan, 'ANALYTICS');
  const show = (i: NavItem) =>
    (!i.adminOnly || isAdmin) &&
    (!i.invoices || firm.invoiceAccess !== 'NONE') &&
    (!i.analytics || isAdmin || (analytics && firm.invoiceAccess === 'BILLING'));
  const tag = (i: NavItem) => (i.analytics && !analytics ? 'Pro' : undefined);
  return (
    <div className="flex h-full flex-col">
      <div
        className={cn(
          'flex h-16 shrink-0 items-center border-b border-white/10',
          collapsed ? 'justify-center' : 'px-5',
        )}
      >
        <Link href="/" aria-label="Gaskiya home">
          {collapsed ? (
            <img src="/brand/gaskiya-icon-128.png" alt="" width={30} height={30} />
          ) : (
            <Logo surface="dark" size="sm" />
          )}
        </Link>
      </div>
      <div className={cn('px-3 pt-4', collapsed && 'px-2')}>
        <FirmMenu
          firms={me.firms}
          currentFirmId={firm.id}
          collapsed={collapsed}
          email={me.user.email}
          twoStepEnabled={me.user.twoStepEnabled}
        />
      </div>
      <nav
        aria-label="Main"
        className={cn('flex flex-1 flex-col gap-1 overflow-y-auto px-3 pt-5', collapsed && 'px-2')}
      >
        {!collapsed ? (
          <p className="px-3 pb-1 text-[0.625rem] font-semibold tracking-[0.14em] text-white/45 uppercase">
            Practice
          </p>
        ) : null}
        {MAIN_NAV.filter(show).map((i) => (
          <NavLink
            key={i.href}
            item={i}
            tag={tag(i)}
            active={isActive(i.href, pathname)}
            collapsed={collapsed}
          />
        ))}
        <div className="flex-1" />
        {FOOTER_NAV.filter(show).map((i) => (
          <NavLink
            key={i.href}
            item={i}
            active={isActive(i.href, pathname)}
            collapsed={collapsed}
          />
        ))}
      </nav>
      <div className={cn('border-t border-white/10 p-3', collapsed && 'px-2')}>
        {onToggle ? (
          <button
            type="button"
            onClick={onToggle}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : undefined}
            className={cn(
              'flex h-10 w-full items-center gap-3 rounded-[10px] px-3 text-[0.8125rem] font-medium text-white/65 hover:bg-white/[0.07] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne',
              collapsed && 'justify-center px-0',
            )}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-[18px]" aria-hidden />
            ) : (
              <PanelLeftClose className="size-[18px]" aria-hidden />
            )}
            {collapsed ? null : 'Collapse'}
          </button>
        ) : (
          <p className="px-3 text-xs text-white/50">Signed in as {me.user.fullName}</p>
        )}
      </div>
    </div>
  );
}

function NavLink({
  item,
  active,
  collapsed,
  tag,
}: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  /** A word after the label ("Pro": on a higher plan). */
  tag?: string;
}) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      title={collapsed ? item.label : undefined}
      className={cn(
        'relative flex h-10 items-center gap-3 rounded-[10px] px-3 text-[0.8125rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne',
        active
          ? 'bg-white/[0.1] text-white'
          : 'text-white/70 hover:bg-white/[0.07] hover:text-white',
        collapsed && 'justify-center px-0',
      )}
    >
      {active ? (
        <span
          aria-hidden
          className={cn(
            'absolute top-2 bottom-2 w-[3px] rounded-full bg-champagne',
            collapsed ? '-left-2' : '-left-3',
          )}
        />
      ) : null}
      <Icon className={cn('size-[18px] shrink-0', active && 'text-champagne')} aria-hidden />
      <span className={cn(collapsed && 'sr-only')}>{item.label}</span>
      {tag ? (
        <span
          className={cn(
            'ml-auto rounded-full bg-champagne/20 px-2 py-px text-[0.6875rem] font-semibold text-champagne',
            collapsed && 'sr-only',
          )}
        >
          {collapsed ? `(${tag})` : tag}
        </span>
      ) : null}
    </Link>
  );
}

function AccountMenu({
  me,
  firmId,
  role,
  isAdmin,
}: {
  me: MeResponse;
  firmId: string;
  role: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const first = me.user.fullName.split(' ')[0];
  const accounts = useAccounts();
  const several = (accounts.data?.accounts.length ?? 0) > 1;
  // Signed-in accounts that also belong to this firm: pick which one this firm uses.
  const here = (accounts.data?.accounts ?? []).filter((a) =>
    a.firms.some((f) => f.firmId === firmId && f.signedIn),
  );
  // This browser is signed in to more than this firm with this account.
  const severalFirms = me.firms.filter((f) => f.signedIn).length > 1;
  // "Install app" (29 Dec 2026): always here while this device can install, even after "Not now"
  // on the dashboard card.
  const installable = useInstallable();
  const [iosSteps, setIosSteps] = useState(false);
  return (
    <>
      {installable === 'ios' ? (
        <IosInstallDialog open={iosSteps} onOpenChange={setIosSteps} />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Your account"
          className="flex min-h-10 items-center gap-2 rounded-lg border border-border-strong bg-card py-1 pr-1 pl-1 text-sm sm:pr-3 font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Avatar name={me.user.fullName} size="sm" />
          <span className="hidden max-w-32 truncate sm:inline">{first}</span>
          <ChevronDown className="hidden size-4 text-muted-foreground sm:block" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel className="flex items-center gap-3">
            <Avatar name={me.user.fullName} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{me.user.fullName}</span>
              <span className="block truncate text-xs text-muted-foreground">{me.user.email}</span>
              <span className="mt-1 inline-block rounded-full bg-muted px-2 text-[0.6875rem] font-semibold">
                {role}
              </span>
            </span>
          </DropdownMenuLabel>
          {here.length > 1 ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                Use this firm as
              </DropdownMenuLabel>
              {here.map((a) => {
                const inUse = a.userId === me.user.id;
                return (
                  <DropdownMenuItem
                    key={a.userId}
                    role="menuitemradio"
                    aria-checked={inUse}
                    onSelect={() => (inUse ? undefined : openFirmAs(a.userId))}
                    className="justify-between"
                  >
                    <span className="min-w-0 truncate">{a.email}</span>
                    {inUse ? <Check className="!text-emerald-strong" aria-hidden /> : null}
                  </DropdownMenuItem>
                );
              })}
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => router.push('/settings/account')}>
            <UserRound aria-hidden /> Your account
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => router.push('/settings/sessions')}>
            <MonitorSmartphone aria-hidden /> Sessions
          </DropdownMenuItem>
          {isAdmin ? (
            <DropdownMenuItem onSelect={() => router.push('/settings/members')}>
              <UsersRound aria-hidden /> Members
            </DropdownMenuItem>
          ) : null}
          {installable ? (
            <DropdownMenuItem
              onSelect={() => (installable === 'prompt' ? void installNow() : setIosSteps(true))}
            >
              <Download aria-hidden /> Install app
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => window.location.assign(addAccountUrl())}>
            <UserPlus aria-hidden /> Sign in with another email
          </DropdownMenuItem>
          {severalFirms ? (
            <DropdownMenuItem destructive onSelect={() => void logoutOfFirm(firmId)}>
              <LogOut aria-hidden /> Log out of this firm
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem destructive onSelect={() => void logout()}>
            <LogOut aria-hidden />{' '}
            {several
              ? 'Log out of this account'
              : severalFirms
                ? 'Log out of everything'
                : 'Log out'}
          </DropdownMenuItem>
          {several ? (
            <DropdownMenuItem destructive onSelect={() => void logoutAll()}>
              <LogOut aria-hidden /> Log out of all accounts
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** The brand lattice, faint and only at the top of the sidebar. Decoration; never moves. */
function SidebarTexture() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <div className="sidebar-lattice absolute inset-0" />
      <div className="absolute -top-24 -left-20 size-64 rounded-full bg-emerald/15 blur-3xl" />
    </div>
  );
}
