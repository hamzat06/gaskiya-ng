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
  stepAt,
} from '../../src/auth/totp.js';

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
    const [v, iv, tag, data] = a.split(':');
    const flipped = `${v}:${iv}:${tag}:${data!.slice(0, -2)}${data!.endsWith('A') ? 'B' : 'A'}${data!.slice(-1)}`;
    expect(() => decryptSecret(flipped)).toThrow();
  });
});

describe('Backup codes', () => {
  it('are 10 characters without look-alike letters', () => {
    for (let i = 0; i < 200; i++) expect(newBackupCode()).toMatch(/^[a-hjkmnp-z2-9]{10}$/);
  });
});
