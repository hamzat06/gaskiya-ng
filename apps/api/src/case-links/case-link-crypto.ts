import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { CASE_LINK_PATH } from '@gaskiya/shared';
import { env } from '../config/env.js';

/** 32 random bytes, base64url (43 characters): the link's token and a visit's token. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Tokens are stored only as SHA-256 hashes. */
export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** The token goes after `#`, so it never reaches server logs or Referer headers. */
export function linkUrl(token: string): string {
  return `${env().WEB_BASE_URL}${CASE_LINK_PATH}#${token}`;
}

export function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** A plain hash of 6 digits is trivially reversible, so codes are an HMAC bound to the link. */
export function codeHash(linkId: string, code: string): string {
  const key = createHmac('sha256', env().JWT_REFRESH_SECRET)
    .update('gaskiya:case-link-codes')
    .digest();
  return createHmac('sha256', key).update(`${linkId}:${code}`).digest('hex');
}

export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}
