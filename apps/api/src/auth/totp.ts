import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Authenticator-app codes (TOTP, RFC 6238): HMAC-SHA1, 30-second steps, 6 digits, the setting
 * every common app (Google Authenticator, Microsoft Authenticator, 1Password, Authy) expects.
 */

export const STEP_SECONDS = 30;
/** Accept the step before and after, for phones whose clocks drift a little. */
const DRIFT_STEPS = 1;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | BASE32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new 160-bit key, base32 (what the app and the QR code use). */
export function newSecret(): string {
  return base32Encode(randomBytes(20));
}

export function stepAt(time = Date.now()): number {
  return Math.floor(time / 1000 / STEP_SECONDS);
}

export function codeForStep(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0xf;
  const n = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return n.toString().padStart(6, '0');
}

/**
 * The step `code` belongs to, if it's right for now (± drift) and newer than `lastStep`.
 * Refusing steps at or before the last accepted one stops a code being used twice.
 */
export function matchStep(
  secret: string,
  code: string,
  lastStep: number | null,
  time = Date.now(),
): number | null {
  const now = stepAt(time);
  for (let s = now - DRIFT_STEPS; s <= now + DRIFT_STEPS; s++) {
    if (lastStep !== null && s <= lastStep) continue;
    const expected = Buffer.from(codeForStep(secret, s));
    const given = Buffer.from(code.padEnd(6).slice(0, 6));
    if (timingSafeEqual(expected, given)) return s;
  }
  return null;
}

export function otpauthUrl(secret: string, accountEmail: string): string {
  const label = encodeURIComponent(`Gaskiya:${accountEmail}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=Gaskiya&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}

// ───────────── Keys at rest ─────────────

function key(): Buffer {
  const { TOTP_ENCRYPTION_KEY, JWT_REFRESH_SECRET } = env();
  if (TOTP_ENCRYPTION_KEY) return Buffer.from(TOTP_ENCRYPTION_KEY, 'base64');
  // Local dev and tests only (env() refuses to start staging/production without the key).
  return createHash('sha256').update(`gaskiya:totp:${JWT_REFRESH_SECRET}`).digest();
}

/** AES-256-GCM: "v1:iv:tag:data", each base64url. */
export function encryptSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join(':');
}

export function decryptSecret(stored: string): string {
  const [v, iv, tag, data] = stored.split(':');
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('Unknown authenticator key format');
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

// ───────────── Backup codes and device tokens ─────────────

/** Letters and digits that are hard to confuse when read off paper (no 0/o, 1/l/i). */
const BACKUP_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** 10 characters, about 49 bits each. Stored normalised (lower case, no dash). */
export function newBackupCode(): string {
  let s = '';
  for (let i = 0; i < 10; i++) s += BACKUP_ALPHABET[randomInt(BACKUP_ALPHABET.length)];
  return s;
}

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export function newDeviceToken(): string {
  return randomBytes(32).toString('base64url');
}
