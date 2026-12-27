import type { AuthResult } from '@gaskiya/shared';
import { apexUrl, firmUrl, safeNext } from './urls';

export const PENDING_EMAIL_KEY = 'gaskiya:pending-email';

/** Where to send someone after sign-up, login, verify or a firm switch. */
export function goAfterAuth(
  result: AuthResult,
  opts: { email?: string; next?: string | null } = {},
) {
  if (result.next === 'verify') {
    if (opts.email) sessionStorage.setItem(PENDING_EMAIL_KEY, opts.email);
    const q = opts.next ? `?next=${encodeURIComponent(opts.next)}` : '';
    window.location.assign(apexUrl(`/verify${q}`));
    return;
  }
  sessionStorage.removeItem(PENDING_EMAIL_KEY);
  if (result.next === 'firm' && result.firm) {
    const next = safeNext(opts.next);
    // Only honour `next` if it points into the firm we're landing in.
    const target =
      next && new URL(next).hostname.startsWith(`${result.firm.slug}.`)
        ? next
        : firmUrl(result.firm.slug);
    window.location.assign(target);
    return;
  }
  if (result.next === 'choose-firm') {
    const q = opts.next ? `?next=${encodeURIComponent(opts.next)}` : '';
    window.location.assign(apexUrl(`/choose-firm${q}`));
    return;
  }
  window.location.assign(apexUrl('/no-firm'));
}
