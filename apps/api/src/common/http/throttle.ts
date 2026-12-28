import type { ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { verifyAccessToken } from '../auth/access-token.js';
import { accessCookie, headerSlot } from '../auth/account-slots.js';
import { readCookie } from '../auth/cookies.js';
import { AUTH_LIMITED } from '../auth/decorators.js';
import { isOpsPath, OPS_ACCESS_COOKIE, opsClientIp } from '../../ops/ops-http.js';
import { verifyOpsAccess } from '../../ops/ops-tokens.js';

/**
 * Request limits (decided 27 Dec). A firm's whole office often shares one internet address, so
 * signed-in requests are counted per person (300 a minute), not per address. Everything else
 * (sign-in, sign-up, public links) is counted per address at 60 a minute, and auth routes lower
 * that to 10 with @AuthRateLimit.
 */
export const SIGNED_IN_LIMIT = 300;
export const ANONYMOUS_LIMIT = 60;

const USER = Symbol('gaskiya.throttleUser');
type Tagged = Request & { [USER]?: Promise<string | null> };

/** The signed-in user id, from a valid access cookie. Checked once per request. */
function userOf(req: Tagged): Promise<string | null> {
  req[USER] ??= (async () => {
    // The console: its own token, never a firm cookie.
    if (isOpsPath(req.path)) {
      const t = readCookie(req, OPS_ACCESS_COOKIE);
      const c = t ? await verifyOpsAccess(t).catch(() => null) : null;
      return c ? `ops:${c.sub}` : null;
    }
    // Runs before the auth guard, so no database here: the named account, else the main one.
    const token = readCookie(req, accessCookie(headerSlot(req) ?? 0));
    const claims = token ? await verifyAccessToken(token) : null;
    return claims?.sub ?? null;
  })();
  return req[USER];
}

export async function throttleTracker(
  raw: Record<string, unknown>,
  context?: ExecutionContext,
): Promise<string> {
  const req = raw as unknown as Tagged;
  const authLimited =
    context &&
    (Reflect.getMetadata(AUTH_LIMITED, context.getHandler()) ??
      Reflect.getMetadata(AUTH_LIMITED, context.getClass()));
  // The console passes the operator's real address; trusted only from the console.
  const ip = isOpsPath(req.path) ? opsClientIp(req) : req.ip;
  if (authLimited) return `ip:${ip}`;
  const user = await userOf(req);
  return user ? `user:${user}` : `ip:${ip}`;
}

export async function throttleLimit(context: ExecutionContext): Promise<number> {
  const req = context.switchToHttp().getRequest<Tagged>();
  return (await userOf(req)) ? SIGNED_IN_LIMIT : ANONYMOUS_LIMIT;
}
