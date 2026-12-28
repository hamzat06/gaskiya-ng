'use client';
import { type AuthResult, type MyFirm, ROLE_LABEL } from '@gaskiya/shared';
import { Building2, Check, ChevronsUpDown, UserPlus } from 'lucide-react';
import { useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { FirmTile } from '@/components/firm/firm-tile';
import { addAccountUrl, firmAsUrl, useAccounts, useMyInvites } from './accounts';
import { toast } from '@/components/ui/toaster';
import { goAfterAuth } from '@/lib/after-auth';
import { WEB_URL } from '@/lib/urls';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * Current firm at the top of the sidebar. Switch to another firm (this account's, or another
 * signed-in account's), join a firm that invited you, sign in with another email, or create a firm.
 */
export function FirmMenu({
  firms,
  currentFirmId,
  collapsed,
  email,
}: {
  firms: MyFirm[];
  currentFirmId: string;
  collapsed: boolean;
  email: string;
}) {
  const [busy, setBusy] = useState(false);
  const invites = useMyInvites();
  // Firms of the other accounts signed in on this browser, grouped by their email.
  const accounts = useAccounts();
  const otherAccounts = (accounts.data?.accounts ?? []).filter(
    (a) => a.email !== email && a.firms.length,
  );
  const current = firms.find((f) => f.firmId === currentFirmId);
  const others = firms.filter((f) => f.firmId !== currentFirmId);
  const name = current?.name ?? 'Your firm';

  const pick = async (firmId: string) => {
    setBusy(true);
    try {
      goAfterAuth(await api<AuthResult>('/auth/switch-firm', { body: { firmId } }));
    } catch (err) {
      setBusy(false);
      toast.error(err instanceof ApiError ? err.message : 'Could not switch firm. Try again.');
    }
  };

  const join = async (inviteId: string) => {
    setBusy(true);
    try {
      goAfterAuth(await api<AuthResult>(`/invites/${inviteId}/join`, { method: 'POST' }));
    } catch (err) {
      setBusy(false);
      void invites.refetch();
      toast.error(err instanceof ApiError ? err.message : 'Could not join. Try again.');
    }
  };

  const tile = (
    <FirmTile name={name} logoUrl={current?.logoUrl} brandColour={current?.brandColour} />
  );
  const body = (
    <>
      {tile}
      <span className={cn('min-w-0 flex-1 text-left', collapsed && 'sr-only')}>
        <span className="block truncate text-sm font-medium text-white">{name}</span>
        {current ? (
          <span className="block text-xs text-white/65">{ROLE_LABEL[current.role]}</span>
        ) : null}
      </span>
    </>
  );
  const box = cn('flex w-full items-center gap-3 rounded-xl p-2', collapsed && 'justify-center');

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={busy}
          aria-label={`${name}. Switch firm`}
          className={cn(
            box,
            'hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne',
          )}
        >
          {body}
          {collapsed ? null : (
            <ChevronsUpDown className="size-4 shrink-0 text-white/60" aria-hidden />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side={collapsed ? 'right' : 'bottom'} className="w-64">
          <DropdownMenuLabel className="text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
            Your firms
          </DropdownMenuLabel>
          <DropdownMenuItem disabled className="justify-between !opacity-100">
            <span className="truncate font-medium">{name}</span>
            <Check className="!text-emerald-strong" aria-label="Current firm" />
          </DropdownMenuItem>
          {others.map((f) => (
            <DropdownMenuItem
              key={f.firmId}
              onSelect={() => pick(f.firmId)}
              className="justify-between"
            >
              <span className="truncate">{f.name}</span>
              <span className="text-xs text-muted-foreground">{ROLE_LABEL[f.role]}</span>
            </DropdownMenuItem>
          ))}
          {otherAccounts.map((a) => (
            <div key={a.account}>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="truncate text-xs font-medium text-muted-foreground">
                {a.email}
              </DropdownMenuLabel>
              {a.firms.map((f) => (
                <DropdownMenuItem
                  key={f.firmId}
                  // Opens the firm as this account, even if another signed-in account is in it too.
                  onSelect={() => window.location.assign(firmAsUrl(f.slug, a.userId))}
                  className="justify-between"
                >
                  <span className="truncate">{f.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {f.closed ? 'Closed' : ROLE_LABEL[f.role]}
                  </span>
                </DropdownMenuItem>
              ))}
            </div>
          ))}
          {invites.data?.invites.length ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                Invites for you
              </DropdownMenuLabel>
              {invites.data.invites.map((i) => (
                <DropdownMenuItem
                  key={i.id}
                  onSelect={() => void join(i.id)}
                  aria-label={`Join ${i.firmName} as ${ROLE_LABEL[i.role]}`}
                  className="justify-between gap-3"
                >
                  <span className="min-w-0">
                    <span className="block truncate">{i.firmName}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {ROLE_LABEL[i.role]} · from {i.invitedByName}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-medium text-emerald-strong">Join</span>
                </DropdownMenuItem>
              ))}
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => window.location.assign(addAccountUrl())}>
            <UserPlus aria-hidden />
            Sign in with another email
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => window.location.assign(`${WEB_URL}/signup?add-firm=1`)}>
            <Building2 aria-hidden />
            Create a firm
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
