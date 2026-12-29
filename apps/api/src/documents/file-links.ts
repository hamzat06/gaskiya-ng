import { createHmac, timingSafeEqual } from 'node:crypto';
import { DOWNLOAD_LINK_MINUTES } from '@gaskiya/shared';
import { signingKey } from '../storage/storage.service.js';

export interface FileLink {
  /** Document id. */
  d: string;
  /** Firm id, so a link can't be replayed against another firm's row. */
  f: string;
  /** Expiry, seconds since the epoch. */
  e: number;
  /** inline (open) or attachment (download). */
  x: 'inline' | 'attachment';
  /** What `d` is: a document (left out) or an Excel export. Each route accepts only its own kind. */
  k?: 'export';
}

const sign = (payload: string) =>
  createHmac('sha256', signingKey()).update(payload).digest('base64url');

/** A token for GET /files/:token. Anyone holding it can download until it expires (5 minutes). */
export function createFileToken(
  link: Omit<FileLink, 'e'>,
  now = Date.now(),
): { token: string; expiresAt: Date } {
  const expiresAt = new Date(now + DOWNLOAD_LINK_MINUTES * 60_000);
  const payload = Buffer.from(
    JSON.stringify({ ...link, e: Math.floor(expiresAt.getTime() / 1000) }),
  ).toString('base64url');
  return { token: `${payload}.${sign(payload)}`, expiresAt };
}

/** The link's contents if the signature is right and it hasn't expired; otherwise null. */
export function readFileToken(token: string, now = Date.now()): FileLink | null {
  const [payload, mac, extra] = token.split('.');
  if (!payload || !mac || extra !== undefined) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const link = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as FileLink;
    if (typeof link.d !== 'string' || typeof link.f !== 'string' || typeof link.e !== 'number')
      return null;
    if (link.e * 1000 <= now) return null;
    return link;
  } catch {
    return null;
  }
}
