import type { CookieOptions, Request, Response } from 'express';
import { env } from '../../config/env.js';
import { ACCESS_TTL_SECONDS, REFRESH_TTL_SECONDS } from './access-token.js';

export const ACCESS_COOKIE = 'gsk_access';
export const REFRESH_COOKIE = 'gsk_refresh';
export const VERIFY_COOKIE = 'gsk_verify';

/** httpOnly, Secure, SameSite=Lax, on the parent domain (CLAUDE.md "Security rules"). */
function base(): CookieOptions {
  const { COOKIE_DOMAIN, COOKIE_SECURE } = env();
  return {
    httpOnly: true,
    secure: COOKIE_SECURE,
    sameSite: 'lax',
    domain: COOKIE_DOMAIN,
    path: '/',
  };
}

export function setSessionCookies(res: Response, access: string, refresh: string) {
  res.cookie(ACCESS_COOKIE, access, { ...base(), maxAge: ACCESS_TTL_SECONDS * 1000 });
  res.cookie(REFRESH_COOKIE, refresh, { ...base(), maxAge: REFRESH_TTL_SECONDS * 1000 });
}

export function setAccessCookie(res: Response, access: string) {
  res.cookie(ACCESS_COOKIE, access, { ...base(), maxAge: ACCESS_TTL_SECONDS * 1000 });
}

export function setVerifyCookie(res: Response, ticket: string, maxAgeSeconds: number) {
  res.cookie(VERIFY_COOKIE, ticket, { ...base(), maxAge: maxAgeSeconds * 1000 });
}

export function clearSessionCookies(res: Response) {
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE, VERIFY_COOKIE]) res.clearCookie(name, base());
}

export function clearVerifyCookie(res: Response) {
  res.clearCookie(VERIFY_COOKIE, base());
}

export function readCookie(req: Request, name: string): string | undefined {
  const value = (req.cookies as Record<string, string> | undefined)?.[name];
  return typeof value === 'string' && value.length > 0 && value.length < 4096 ? value : undefined;
}
