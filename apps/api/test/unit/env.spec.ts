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
    EMAIL_FROM: 'Gaskiya <notifications@mail.gaskiya.ng>',
    PAYSTACK_SECRET_KEY: 'sk_live_abc123',
    PAYSTACK_WEBHOOK_SECRET: 'whsec',
    STORAGE_DRIVER: 's3',
    STORAGE_S3_ENDPOINT: 'https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com',
    STORAGE_S3_BUCKET: 'gaskiya-prod-docs',
    STORAGE_S3_ACCESS_KEY_ID: 'docs-key-id',
    STORAGE_S3_SECRET_ACCESS_KEY: 'docs-secret',
    FILE_LINK_SIGNING_KEY: 's'.repeat(40),
    VIRUS_SCAN_DRIVER: 'clamav',
    BACKUP_DRIVER: 's3',
    BACKUP_S3_ENDPOINT: 'https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com',
    BACKUP_S3_BUCKET: 'gaskiya-prod-backups',
    BACKUP_S3_ACCESS_KEY_ID: 'backups-key-id',
    BACKUP_S3_SECRET_ACCESS_KEY: 'backups-secret',
    // age's own example public key (its README): the private key is never on the server.
    BACKUP_ENCRYPTION_PUBLIC_KEY: 'age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p',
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
    // Cloudflare R2, EU jurisdiction, only (30 Dec 2026).
    [{ STORAGE_DRIVER: 'bunny' }, 'STORAGE_DRIVER'],
    [{ STORAGE_S3_ENDPOINT: 'http://127.0.0.1:3900' }, 'STORAGE_S3_ENDPOINT'],
    [
      { STORAGE_S3_ENDPOINT: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com' },
      'STORAGE_S3_ENDPOINT',
    ],
    [{ STORAGE_S3_ENDPOINT: 'https://s3.eu-west-1.amazonaws.com' }, 'STORAGE_S3_ENDPOINT'],
    [{ BACKUP_S3_ENDPOINT: 'http://127.0.0.1:3900' }, 'BACKUP_S3_ENDPOINT'],
    [{ FILE_LINK_SIGNING_KEY: undefined }, 'FILE_LINK_SIGNING_KEY'],
    [{ EMAIL_DRIVER: 'log' }, 'EMAIL_DRIVER'],
    [{ COOKIE_SECURE: 'false' }, 'COOKIE_SECURE'],
    [{ COOKIE_DOMAIN: 'gaskiya.ng' }, 'COOKIE_DOMAIN'],
    [{ BACKUP_DRIVER: 'local' }, 'BACKUP_DRIVER'],
    // Backups (30 Dec 2026): to their own bucket, encrypted to an age public key.
    [{ BACKUP_ENCRYPTION_PUBLIC_KEY: undefined }, 'BACKUP_ENCRYPTION_PUBLIC_KEY'],
    [{ BACKUP_ENCRYPTION_PUBLIC_KEY: 'AGE-SECRET-KEY-1ABC' }, 'BACKUP_ENCRYPTION_PUBLIC_KEY'],
    [{ BACKUP_S3_BUCKET: 'gaskiya-prod-docs' }, 'BACKUP_S3_BUCKET'],
    [{ BACKUP_S3_SECRET_ACCESS_KEY: undefined }, 'BACKUP_S3_SECRET_ACCESS_KEY'],
    [{ STORAGE_S3_BUCKET: undefined }, 'STORAGE_S3_BUCKET'],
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
