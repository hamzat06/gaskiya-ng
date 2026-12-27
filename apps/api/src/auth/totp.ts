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

interface LockKey {
  /** First 8 hex characters of the key's SHA-256: says which key locked a value, reveals nothing. */
  id: string;
  key: Buffer;
}

const lockKey = (key: Buffer): LockKey => ({
  id: createHash('sha256').update(key).digest('hex').slice(0, 8),
  key,
});

/**
 * The current key, then the previous one while a key change is under way (README "Changing the
 * two-step key"). Local dev and tests derive a key from JWT_REFRESH_SECRET; env() refuses to start
 * staging or production without TOTP_ENCRYPTION_KEY.
 */
function keyring(): { current: LockKey; previous: LockKey | null } {
  const { TOTP_ENCRYPTION_KEY, TOTP_ENCRYPTION_KEY_PREVIOUS, JWT_REFRESH_SECRET } = env();
  const current = TOTP_ENCRYPTION_KEY
    ? Buffer.from(TOTP_ENCRYPTION_KEY, 'base64')
    : createHash('sha256').update(`gaskiya:totp:${JWT_REFRESH_SECRET}`).digest();
  return {
    current: lockKey(current),
    previous: TOTP_ENCRYPTION_KEY_PREVIOUS
      ? lockKey(Buffer.from(TOTP_ENCRYPTION_KEY_PREVIOUS, 'base64'))
      : null,
  };
}

const b64 = (b: Buffer) => b.toString('base64url');

/** AES-256-GCM: "v2:keyId:iv:tag:data" (keyId plain, the rest base64url). */
export function encryptSecret(secret: string): string {
  const { current } = keyring();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', current.key, iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v2', current.id, b64(iv), b64(cipher.getAuthTag()), b64(data)].join(':');
}

function open(key: Buffer, iv: string, tag: string, data: string): string {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

export class UnreadableSecretError extends Error {
  constructor() {
    super('Authenticator key was locked with a key that is not configured');
  }
}

/**
 * Reads a stored authenticator key with whichever configured key locked it. `stale` is true when
 * that wasn't the current key, so the caller should store it again with `encryptSecret`.
 * "v1" values (before key ids) are tried with the current key, then the previous one.
 */
export function readSecret(stored: string): { secret: string; stale: boolean } {
  const { current, previous } = keyring();
  const parts = stored.split(':');
  if (parts[0] === 'v2' && parts.length === 5) {
    const [, id, iv, tag, data] = parts as [string, string, string, string, string];
    const key = [current, previous].find((k) => k?.id === id);
    if (!key) throw new UnreadableSecretError();
    return { secret: open(key.key, iv, tag, data), stale: key !== current };
  }
  if (parts[0] === 'v1' && parts.length === 4) {
    const [, iv, tag, data] = parts as [string, string, string, string];
    for (const key of [current, previous]) {
      if (!key) continue;
      try {
        return { secret: open(key.key, iv, tag, data), stale: true };
      } catch {
        // GCM rejects the wrong key; try the next one.
      }
    }
    throw new UnreadableSecretError();
  }
  throw new Error('Unknown authenticator key format');
}

export function decryptSecret(stored: string): string {
  return readSecret(stored).secret;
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
