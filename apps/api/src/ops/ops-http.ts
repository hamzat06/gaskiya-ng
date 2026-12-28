import { timingSafeEqual } from 'node:crypto';
import type { CookieOptions, Request, Response } from 'express';
import { env } from '../config/env.js';
import { OPS_ACCESS_TTL_SECONDS, OPS_SESSION_TTL_SECONDS } from './ops-tokens.js';

export const OPS_ACCESS_COOKIE = 'gsk_ops_access';
export const OPS_REFRESH_COOKIE = 'gsk_ops_refresh';
/** The console's proxy sends OPS_PROXY_SECRET in this header on every /ops request. */
export const OPS_PROXY_HEADER = 'x-ops-proxy';

/**
 * Host-only (no Domain), so the browser keeps them for ops.gaskiya.ng alone and never sends
 * them to firm addresses. The console proxies /ops/*, so they are set for its own host.
 */
function base(): CookieOptions {
  return { httpOnly: true, secure: env().COOKIE_SECURE, sameSite: 'strict', path: '/' };
}

export function setOpsCookies(
  res: Response,
  access: string,
  refresh: string,
  refreshMaxAgeS: number,
) {
  res.cookie(OPS_ACCESS_COOKIE, access, { ...base(), maxAge: OPS_ACCESS_TTL_SECONDS * 1000 });
  res.cookie(OPS_REFRESH_COOKIE, refresh, {
    ...base(),
    maxAge: Math.min(refreshMaxAgeS, OPS_SESSION_TTL_SECONDS) * 1000,
  });
}

export function clearOpsCookies(res: Response) {
  res.clearCookie(OPS_ACCESS_COOKIE, base());
  res.clearCookie(OPS_REFRESH_COOKIE, base());
}

/** Only the operator cookies are read on /ops; firm cookies are ignored even if present. */
export function readOpsCookie(req: Request, name: string): string | undefined {
  const v = (req.cookies as Record<string, unknown> | undefined)?.[name];
  return typeof v === 'string' && v ? v : undefined;
}

/** The request came through the console's proxy (it knows OPS_PROXY_SECRET). */
export function fromConsole(req: Pick<Request, 'header'>): boolean {
  const want = env().OPS_PROXY_SECRET;
  const got = req.header(OPS_PROXY_HEADER);
  if (!want || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The operator's real address: the first X-Forwarded-For entry the console set, trusted only on
 * a request from the console. Anything else uses the connection's address.
 */
export function opsClientIp(req: Pick<Request, 'header' | 'ip'>): string | undefined {
  if (fromConsole(req)) {
    const first = req.header('x-forwarded-for')?.split(',')[0]?.trim();
    if (first && /^[0-9a-fA-F:.]{2,45}$/.test(first)) return first;
  }
  return req.ip;
}

export function isOpsPath(path: string): boolean {
  return path === '/ops' || path.startsWith('/ops/');
}
