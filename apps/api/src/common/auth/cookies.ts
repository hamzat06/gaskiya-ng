import type { CookieOptions, Request, Response } from 'express';
import { env } from '../../config/env.js';
import { ACCESS_TTL_SECONDS, REFRESH_TTL_SECONDS } from './access-token.js';

export const ACCESS_COOKIE = 'gsk_access';
export const REFRESH_COOKIE = 'gsk_refresh';
export const VERIFY_COOKIE = 'gsk_verify';
/** The code screen after a right password (two-step login), 5 minutes. */
export const TWO_STEP_COOKIE = 'gsk_2fa';
/** "Don't ask again on this device" for 30 days. Survives logout on purpose. */
export const TRUST_COOKIE = 'gsk_trust';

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

/** An account's pair (names from account-slots.ts: gsk_access, gsk_access_1 …). */
export function setSessionCookiesNamed(
  res: Response,
  accessName: string,
  refreshName: string,
  access: string,
  refresh: string,
) {
  res.cookie(accessName, access, { ...base(), maxAge: ACCESS_TTL_SECONDS * 1000 });
  res.cookie(refreshName, refresh, { ...base(), maxAge: REFRESH_TTL_SECONDS * 1000 });
}

export function setAccessCookieNamed(res: Response, accessName: string, access: string) {
  res.cookie(accessName, access, { ...base(), maxAge: ACCESS_TTL_SECONDS * 1000 });
}

export function clearCookie(res: Response, name: string) {
  res.clearCookie(name, base());
}

export function setVerifyCookie(res: Response, ticket: string, maxAgeSeconds: number) {
  res.cookie(VERIFY_COOKIE, ticket, { ...base(), maxAge: maxAgeSeconds * 1000 });
}

/** The pending sign-in steps (verify, two-step) that belong to no account yet. */
export function clearPendingCookies(res: Response) {
  for (const name of [VERIFY_COOKIE, TWO_STEP_COOKIE]) res.clearCookie(name, base());
}

export function setTwoStepCookie(res: Response, ticket: string, maxAgeSeconds: number) {
  res.cookie(TWO_STEP_COOKIE, ticket, { ...base(), maxAge: maxAgeSeconds * 1000 });
}

export function clearTwoStepCookie(res: Response) {
  res.clearCookie(TWO_STEP_COOKIE, base());
}

export function setTrustCookie(res: Response, token: string, maxAgeSeconds: number) {
  res.cookie(TRUST_COOKIE, token, { ...base(), maxAge: maxAgeSeconds * 1000 });
}

export function clearTrustCookie(res: Response) {
  res.clearCookie(TRUST_COOKIE, base());
}

export function clearVerifyCookie(res: Response) {
  res.clearCookie(VERIFY_COOKIE, base());
}

export function readCookie(req: Request, name: string): string | undefined {
  const value = (req.cookies as Record<string, string> | undefined)?.[name];
  return typeof value === 'string' && value.length > 0 && value.length < 4096 ? value : undefined;
}
