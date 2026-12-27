'use client';
import { type AuthResult, type MyFirm, ROLE_LABEL } from '@gaskiya/shared';
import { Check, ChevronsUpDown } from 'lucide-react';
import { useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/toaster';
import { goAfterAuth } from '@/lib/after-auth';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

/** Current firm at the top of the sidebar; a menu of the person's other firms when they have some. */
export function FirmMenu({
  firms,
  currentFirmId,
  collapsed,
}: {
  firms: MyFirm[];
  currentFirmId: string;
  collapsed: boolean;
}) {
  const [busy, setBusy] = useState(false);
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
    <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/10 font-display text-sm font-semibold text-champagne">
      {name.trim()[0]?.toUpperCase()}
    </span>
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

  if (others.length === 0)
    return (
      <div className={box} title={collapsed ? name : undefined}>
        {body}
      </div>
    );

  return (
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
