'use client';
import { type AuthResult, type MyFirm, ROLE_LABEL } from '@gaskiya/shared';
import { Check, ChevronsUpDown, Plus } from 'lucide-react';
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
import { firmAsUrl, useAccounts } from './accounts';
import { AddFirmDialog } from './add-firm-dialog';
import { toast } from '@/components/ui/toaster';
import { goAfterAuth } from '@/lib/after-auth';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

/** Current firm at the top of the sidebar: switch to another of the person's firms, or add one. */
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
  const [adding, setAdding] = useState(false);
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
          <DropdownMenuSeparator />
          <DropdownMenuItem
            // Open the dialog once the menu has finished closing. Opening it in the same
            // moment left the page unclickable after the dialog closed.
            onSelect={() => setTimeout(() => setAdding(true), 0)}
          >
            <Plus aria-hidden />
            Add a firm
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AddFirmDialog open={adding} onOpenChange={setAdding} email={email} />
    </>
  );
}
