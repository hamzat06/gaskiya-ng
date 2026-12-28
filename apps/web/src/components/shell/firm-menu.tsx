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
import { FirmSignInForm } from '@/components/firm/firm-sign-in';
import { FirmTile } from '@/components/firm/firm-tile';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogHeader } from '@/components/ui/dialog';
import { firmUrl } from '@/lib/urls';
import { addAccountUrl, firmAsUrl, useAccounts, useMyInvites } from './accounts';
import { toast } from '@/components/ui/toaster';
import { goAfterAuth } from '@/lib/after-auth';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * Current firm at the top of the sidebar. Lists the firms this browser is signed in to (this
 * account's and other signed-in accounts'), invites waiting for you, and "Add a firm": your other
 * firms, each with Sign in (password, then the code), or sign in with another email (decision
 * 28 Dec 2026, Slack style). Switching between signed-in firms never asks again.
 */
export function FirmMenu({
  firms,
  currentFirmId,
  collapsed,
  email,
  twoStepEnabled,
}: {
  firms: MyFirm[];
  currentFirmId: string;
  collapsed: boolean;
  email: string;
  twoStepEnabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const invites = useMyInvites();
  // Firms of the other accounts signed in on this browser, grouped by their email.
  const accounts = useAccounts();
  const others_ = (accounts.data?.accounts ?? []).filter((a) => a.email !== email);
  const otherAccounts = others_
    .map((a) => ({ ...a, firms: a.firms.filter((f) => f.signedIn) }))
    .filter((a) => a.firms.length);
  // Other accounts' firms this browser hasn't signed them in to (also under "Add a firm").
  const otherToSignIn = others_
    .map((a) => ({ ...a, firms: a.firms.filter((f) => !f.signedIn) }))
    .filter((a) => a.firms.length);
  const current = firms.find((f) => f.firmId === currentFirmId);
  const others = firms.filter((f) => f.firmId !== currentFirmId && f.signedIn);
  // Yours, but this browser isn't signed in to them: under "Add a firm".
  const notSignedIn = firms.filter((f) => f.firmId !== currentFirmId && !f.signedIn);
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
          {/* Opened after the menu has closed: a dialog opened from inside a Radix menu can leave
              the page unclickable once it closes. */}
          <DropdownMenuItem
            onSelect={() =>
              // No other firms to sign in to: straight to signing in with another email.
              notSignedIn.length || otherToSignIn.length
                ? setTimeout(() => setAdding(true), 0)
                : window.location.assign(addAccountUrl())
            }
          >
            <Plus aria-hidden />
            Add a firm
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          {adding ? (
            <AddFirm
              firms={notSignedIn}
              email={email}
              twoStepEnabled={twoStepEnabled}
              otherAccounts={otherToSignIn}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

interface Picked {
  firm: MyFirm;
  /** Another signed-in account's firm: sign in as that account. */
  as?: { account: number; userId: string; email: string };
}

/**
 * "Add a firm": your other firms (and other signed-in accounts' firms, under their email), each
 * with Sign in; then signing in with another email.
 */
function AddFirm({
  firms,
  email,
  twoStepEnabled,
  otherAccounts,
}: {
  firms: MyFirm[];
  email: string;
  twoStepEnabled: boolean;
  otherAccounts: { account: number; userId: string; email: string; firms: MyFirm[] }[];
}) {
  const [picked, setPicked] = useState<Picked | null>(null);

  if (picked) {
    const { firm, as } = picked;
    return (
      <>
        <DialogHeader
          title={`Sign in to ${firm.name}`}
          description="Once signed in, it stays in your firm switcher on this browser."
        />
        <DialogBody>
          <FirmSignInForm
            firm={firm}
            email={as?.email ?? email}
            account={as?.account}
            twoStepEnabled={as ? false : twoStepEnabled}
            onSignedIn={() =>
              window.location.assign(as ? firmAsUrl(firm.slug, as.userId) : firmUrl(firm.slug))
            }
            onCancel={() => setPicked(null)}
          />
        </DialogBody>
      </>
    );
  }

  const row = (f: MyFirm, as?: Picked['as']) => (
    <li key={`${as?.userId ?? ''}${f.firmId}`} className="flex items-center gap-3 p-3">
      <FirmTile name={f.name} logoUrl={f.logoUrl} brandColour={f.brandColour} surface="light" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{f.name}</span>
        <span className="block truncate text-sm text-muted-foreground">
          {f.closed ? 'Closed' : ROLE_LABEL[f.role]}
        </span>
      </span>
      <Button
        size="sm"
        variant="outline"
        onClick={() => setPicked({ firm: f, as })}
        aria-label={`Sign in to ${f.name}${as ? ` as ${as.email}` : ''}`}
      >
        Sign in
      </Button>
    </li>
  );

  return (
    <>
      <DialogHeader
        title="Add a firm"
        description="Sign in to another of your firms, then switch between them without signing out."
      />
      <DialogBody className="space-y-5">
        <section aria-labelledby="add-firm-yours">
          <h3 id="add-firm-yours" className="font-semibold">
            Your other firms
          </h3>
          {firms.length ? (
            <ul className="mt-3 divide-y divide-border rounded-lg border border-border">
              {firms.map((f) => row(f))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">
              This browser is signed in to all of them.
            </p>
          )}
          {otherAccounts.map((a) => (
            <div key={a.userId} className="mt-4">
              <p className="truncate text-sm font-medium text-muted-foreground">{a.email}</p>
              <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
                {a.firms.map((f) => row(f, a))}
              </ul>
            </div>
          ))}
        </section>
        <section aria-labelledby="add-firm-email" className="border-t border-border pt-5">
          <h3 id="add-firm-email" className="font-semibold">
            Another email
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            If a firm knows you by another email, sign in with it too. This one stays signed in.
          </p>
          <Button
            variant="outline"
            className="mt-3 w-full sm:w-auto"
            onClick={() => window.location.assign(addAccountUrl())}
          >
            Sign in with another email
          </Button>
        </section>
      </DialogBody>
    </>
  );
}
