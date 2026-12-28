import { type AuthResult, firmRedirect } from '@gaskiya/shared';
import { apexUrl, firmUrl, WEB_URL } from './urls';

export const PENDING_EMAIL_KEY = 'gaskiya:pending-email';

/**
 * Query for the next page on the main site: which signed-in account it is for (`account`), and
 * whether a login in progress is adding an account (`add-account`, kept until the session exists,
 * e.g. through the two-step code screen). Firm pages need neither: the firm decides.
 */
function accountQuery(result: AuthResult): string[] {
  const parts: string[] = [];
  if (result.account) parts.push(`account=${result.account}`);
  if (result.next === 'two-step' && typeof window !== 'undefined') {
    if (new URLSearchParams(window.location.search).get('add-account') === '1')
      parts.push('add-account=1');
  }
  return parts;
}

/**
 * A firm page opened as a given account (`?as=`). The firm's address keeps that choice, so the
 * account that just signed in is the one in use there (the others stay signed in).
 */
export function openAs(firmPageUrl: string, userId: string): string {
  const url = new URL(firmPageUrl);
  url.searchParams.set('as', userId);
  return url.toString();
}

const withQuery = (path: string, parts: string[]) =>
  parts.length ? `${path}${path.includes('?') ? '&' : '?'}${parts.join('&')}` : path;

/** Where a finished login, sign-up or switch lands: a firm, the firm chooser or "no firm". */
export function destinationAfterAuth(result: AuthResult, next?: string | null): string {
  if (result.next === 'firm' && result.firm) {
    // Only a page on the firm we're landing in (e.g. a reminder's link); anything else is ignored.
    const to = firmRedirect(next, result.firm.slug, WEB_URL) ?? firmUrl(result.firm.slug);
    return result.userId ? openAs(to, result.userId) : to;
  }
  const parts = accountQuery(result);
  if (result.next === 'choose-firm') {
    if (next) parts.unshift(`next=${encodeURIComponent(next)}`);
    return apexUrl(withQuery('/choose-firm', parts));
  }
  return apexUrl(withQuery('/no-firm', parts));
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
  const parts = accountQuery(result);
  if (opts.next) parts.unshift(`next=${encodeURIComponent(opts.next)}`);
  if (result.next === 'verify') {
    if (opts.email) sessionStorage.setItem(PENDING_EMAIL_KEY, opts.email);
    window.location.assign(apexUrl(withQuery('/verify', parts)));
    return;
  }
  if (result.next === 'two-step') {
    window.location.assign(apexUrl(withQuery('/two-step', parts)));
    return;
  }
  sessionStorage.removeItem(PENDING_EMAIL_KEY);
  const target = destinationAfterAuth(result, opts.next);
  if (opts.offerTwoStep) {
    window.location.assign(
      apexUrl(
        withQuery(`/two-step/setup?then=${encodeURIComponent(target)}`, accountQuery(result)),
      ),
    );
    return;
  }
  window.location.assign(target);
}
