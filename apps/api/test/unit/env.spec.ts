import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { validateEnv } from '../../src/config/env.js';

const key = () => randomBytes(32).toString('base64');

/** A complete production setup; each test breaks one thing. */
function production(over: Record<string, string | undefined> = {}) {
  return {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://u:p@db:5432/gaskiya',
    REDIS_URL: 'redis://redis:6379',
    JWT_ACCESS_SECRET: 'a'.repeat(48),
    JWT_REFRESH_SECRET: 'b'.repeat(48),
    TOTP_ENCRYPTION_KEY: key(),
    COOKIE_DOMAIN: '.gaskiya.ng',
    APP_BASE_DOMAIN: 'gaskiya.ng',
    WEB_ORIGIN_PATTERN: '^https://([a-z0-9-]+\\.)?gaskiya\\.ng$',
    WEB_BASE_URL: 'https://gaskiya.ng',
    EMAIL_DRIVER: 'resend',
    RESEND_API_KEY: 'resend-key',
    EMAIL_FROM: 'Gaskiya <no-reply@gaskiya.ng>',
    PAYSTACK_SECRET_KEY: 'sk_live_abc123',
    PAYSTACK_WEBHOOK_SECRET: 'whsec',
    STORAGE_DRIVER: 'bunny',
    BUNNY_STORAGE_ZONE: 'docs',
    BUNNY_STORAGE_KEY: 'k',
    BUNNY_SIGNING_KEY: 's'.repeat(40),
    VIRUS_SCAN_DRIVER: 'clamav',
    BACKUP_DRIVER: 'bunny',
    BACKUP_ENCRYPTION_KEY: key(),
    BUNNY_BACKUP_ZONE: 'backups',
    BUNNY_BACKUP_KEY: 'k2',
    INSPECTOR_TOKEN: 't'.repeat(32),
    ...over,
  };
}

describe('environment checks for staging and production', () => {
  it('accepts a complete production setup', () => {
    expect(() => validateEnv(production())).not.toThrow();
  });

  it.each([
    [{ PAYMENTS_DRIVER: 'fake' }, 'PAYMENTS_DRIVER'],
    // A test key in production: Paystack's test cards would buy real plans.
    [{ PAYSTACK_SECRET_KEY: 'sk_test_abc123' }, 'PAYSTACK_SECRET_KEY'],
    [{ STORAGE_DRIVER: 'local' }, 'STORAGE_DRIVER'],
    [{ EMAIL_DRIVER: 'log' }, 'EMAIL_DRIVER'],
    [{ COOKIE_SECURE: 'false' }, 'COOKIE_SECURE'],
    [{ COOKIE_DOMAIN: 'gaskiya.ng' }, 'COOKIE_DOMAIN'],
    [{ BACKUP_DRIVER: 'local' }, 'BACKUP_DRIVER'],
    [{ BACKUP_ENCRYPTION_KEY: undefined }, 'BACKUP_ENCRYPTION_KEY'],
    [{ VIRUS_SCAN_DRIVER: 'off' }, 'VIRUS_SCAN_DRIVER'],
  ])('refuses to start with %o', (over, name) => {
    expect(() => validateEnv(production(over))).toThrow(name);
  });

  it('without a Paystack key, staging and production run with payments off (30 Dec 2026)', () => {
    expect(validateEnv(production({ PAYSTACK_SECRET_KEY: undefined })).PAYMENTS_DRIVER).toBe('off');
    expect(
      validateEnv(production({ PAYSTACK_SECRET_KEY: undefined, NODE_ENV: 'staging' }))
        .PAYMENTS_DRIVER,
    ).toBe('off');
    // Adding the live key is all it takes to turn payments on.
    expect(validateEnv(production()).PAYMENTS_DRIVER).toBe('paystack');
    // Staging takes test keys only.
    expect(() => validateEnv(production({ NODE_ENV: 'staging' }))).toThrow('PAYSTACK_SECRET_KEY');
    expect(
      validateEnv(production({ NODE_ENV: 'staging', PAYSTACK_SECRET_KEY: 'sk_test_abc123' }))
        .PAYMENTS_DRIVER,
    ).toBe('paystack');
  });

  it('names variables, never values', () => {
    const secret = 'sk_test_NEVERSHOWN1';
    try {
      validateEnv(
        production({ PAYSTACK_SECRET_KEY: secret, NODE_ENV: 'staging', STORAGE_DRIVER: 'local' }),
      );
      expect.unreachable();
    } catch (e) {
      expect(String(e)).not.toContain(secret);
    }
  });
});
