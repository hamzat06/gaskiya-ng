'use client';
import type { MeResponse } from '@gaskiya/shared';
import { ShieldAlert } from 'lucide-react';
import Link from 'next/link';

/**
 * After an Admin reset someone's two-step login (lost phone), every page asks them to set it up
 * again until they do. Firms that require it already block them until then.
 */
export function TwoStepResetBanner({ me }: { me: MeResponse }) {
  if (!me.user.twoStepWasReset) return null;
  return (
    <div
      role="status"
      aria-label="Two-step login"
      className="border-b border-warning-fg/20 bg-warning-bg px-4 py-2.5 text-sm text-warning-fg sm:px-6 lg:px-8"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-3 gap-y-1">
        <ShieldAlert className="size-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1 font-medium">
          An Admin reset your two-step login. Set it up again so a password alone can’t open your
          account.
        </p>
        <Link
          href="/settings/account"
          className="font-semibold whitespace-nowrap underline underline-offset-2 hover:no-underline"
        >
          Set it up
        </Link>
      </div>
    </div>
  );
}
