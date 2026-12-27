import type { AuthResult } from '@gaskiya/shared';
import { apexUrl, firmUrl, safeNext } from './urls';

export const PENDING_EMAIL_KEY = 'gaskiya:pending-email';

/** Where a finished login, sign-up or switch lands: a firm, the firm chooser or "no firm". */
export function destinationAfterAuth(result: AuthResult, next?: string | null): string {
  if (result.next === 'firm' && result.firm) {
    const safe = safeNext(next);
    // Only honour `next` if it points into the firm we're landing in.
    return safe && new URL(safe).hostname.startsWith(`${result.firm.slug}.`)
      ? safe
      : firmUrl(result.firm.slug);
  }
  if (result.next === 'choose-firm') {
    const q = next ? `?next=${encodeURIComponent(next)}` : '';
    return apexUrl(`/choose-firm${q}`);
  }
  return apexUrl('/no-firm');
}

/**
 * Where to send someone after sign-up, login, verify or a firm switch.
 * `offerTwoStep`: a new account (after email verification or joining by invite) first sees
 * "Protect your account", which they can skip (SPEC "Two-step login").
 */
export function goAfterAuth(
  result: AuthResult,
  opts: { email?: string; next?: string | null; offerTwoStep?: boolean } = {},
) {
  const q = opts.next ? `?next=${encodeURIComponent(opts.next)}` : '';
  if (result.next === 'verify') {
    if (opts.email) sessionStorage.setItem(PENDING_EMAIL_KEY, opts.email);
    window.location.assign(apexUrl(`/verify${q}`));
    return;
  }
  if (result.next === 'two-step') {
    window.location.assign(apexUrl(`/two-step${q}`));
    return;
  }
  sessionStorage.removeItem(PENDING_EMAIL_KEY);
  const target = destinationAfterAuth(result, opts.next);
  if (opts.offerTwoStep) {
    window.location.assign(apexUrl(`/two-step/setup?then=${encodeURIComponent(target)}`));
    return;
  }
  window.location.assign(target);
}
