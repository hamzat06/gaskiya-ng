import type { OpsEmailToday } from '@gaskiya/shared';
import { MailWarning } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';

/** Shown from 70 % of EMAIL_DAILY_LIMIT; stronger from 90 %. Words, not colour alone. */
export function EmailBanner({ email, link = true }: { email: OpsEmailToday; link?: boolean }) {
  if (email.level === 'ok') return null;
  const pct = Math.floor((email.sent / email.limit) * 100);
  const high = email.level === 'high';
  return (
    <div
      role="status"
      className={cn(
        'mb-6 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm',
        high
          ? 'border-[#f1b8b2] bg-danger-bg text-danger-fg'
          : 'border-[#ecd49f] bg-warning-bg text-warning-fg',
      )}
    >
      <MailWarning className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div>
        <p className="font-semibold">
          {email.sent >= email.limit
            ? 'Email limit reached'
            : high
              ? 'Email limit nearly reached'
              : 'Email use is high today'}
          : {email.sent} of {email.limit} ({pct}%)
        </p>
        <p className="mt-0.5">
          Past the limit, the provider refuses emails until tomorrow (Lagos time), including sign-in
          codes.
          {link ? (
            <>
              {' '}
              <Link href="/operations" className="font-semibold underline">
                See Operations
              </Link>
            </>
          ) : null}
        </p>
      </div>
    </div>
  );
}
