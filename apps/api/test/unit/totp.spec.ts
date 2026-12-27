import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  codeForStep,
  decryptSecret,
  encryptSecret,
  matchStep,
  newBackupCode,
  newSecret,
  readSecret,
  stepAt,
  UnreadableSecretError,
} from '../../src/auth/totp.js';
import { env } from '../../src/config/env.js';

// RFC 6238 appendix B, SHA-1 key "12345678901234567890" (last 6 of the 8-digit values).
const RFC_KEY = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP', () => {
  it('matches the RFC 6238 test vectors', () => {
    expect(RFC_KEY).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    for (const [seconds, code] of [
      [59, '287082'],
      [1111111109, '081804'],
      [1111111111, '050471'],
      [1234567890, '005924'],
      [2000000000, '279037'],
    ] as const) {
      expect(codeForStep(RFC_KEY, stepAt(seconds * 1000))).toBe(code);
    }
  });

  it('base32 round-trips and new keys are 160 bits', () => {
    const s = newSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(s)).toHaveLength(20);
    expect(base32Encode(base32Decode(s))).toBe(s);
  });

  it('accepts one step of clock drift either way, not two', () => {
    const t = 1_800_000_000_000;
    const now = stepAt(t);
    expect(matchStep(RFC_KEY, codeForStep(RFC_KEY, now - 1), null, t)).toBe(now - 1);
    expect(matchStep(RFC_KEY, codeForStep(RFC_KEY, now + 1), null, t)).toBe(now + 1);
    expect(matchStep(RFC_KEY, codeForStep(RFC_KEY, now - 2), null, t)).toBeNull();
    expect(matchStep(RFC_KEY, codeForStep(RFC_KEY, now + 2), null, t)).toBeNull();
  });

  it('refuses a code from a step already used, or earlier', () => {
    const t = 1_800_000_000_000;
    const now = stepAt(t);
    const c = codeForStep(RFC_KEY, now);
    expect(matchStep(RFC_KEY, c, now, t)).toBeNull();
    expect(matchStep(RFC_KEY, codeForStep(RFC_KEY, now - 1), now - 1, t)).toBeNull();
    expect(matchStep(RFC_KEY, c, now - 1, t)).toBe(now);
  });
});

describe('Keys at rest', () => {
  it('encrypts with a fresh IV each time and decrypts back; tampering fails', () => {
    const s = newSecret();
    const a = encryptSecret(s);
    const b = encryptSecret(s);
    expect(a).not.toBe(b);
    expect(a).not.toContain(s);
    expect(decryptSecret(a)).toBe(s);
    expect(a).toMatch(/^v2:[0-9a-f]{8}:/);
    const parts = a.split(':');
    const data = parts[4]!;
    parts[4] = `${data.slice(0, -2)}${data.at(-2) === 'A' ? 'B' : 'A'}${data.slice(-1)}`;
    const flipped = parts.join(':');
    expect(() => decryptSecret(flipped)).toThrow();
  });

  it('reads keys saved before key ids ("v1") and marks them to be locked again', () => {
    const s = newSecret();
    // The v1 format, as saved before 28 Dec, with the dev/test key.
    const key = createHash('sha256').update(`gaskiya:totp:${env().JWT_REFRESH_SECRET}`).digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(s, 'utf8'), cipher.final()]);
    const v1 = ['v1', iv, cipher.getAuthTag(), data]
      .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
      .join(':');
    expect(readSecret(v1)).toEqual({ secret: s, stale: true });
    expect(readSecret(encryptSecret(s))).toEqual({ secret: s, stale: false });
  });

  it('a key id that matches no configured key is reported as unreadable', () => {
    const parts = encryptSecret(newSecret()).split(':');
    parts[1] = '00000000';
    expect(() => readSecret(parts.join(':'))).toThrow(UnreadableSecretError);
  });
});

describe('Backup codes', () => {
  it('are 10 characters without look-alike letters', () => {
    for (let i = 0; i < 200; i++) expect(newBackupCode()).toMatch(/^[a-hjkmnp-z2-9]{10}$/);
  });
});
