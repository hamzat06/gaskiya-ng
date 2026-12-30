import 'dotenv/config';
import { z } from 'zod';
import {
  ALL_PACK_KEYS,
  ALL_PLAN_KEYS,
  packEnvName,
  PLAN_CODE,
  planEnvName,
} from '../billing/plan-codes.js';

/**
 * Environment, validated once at boot. Only what today's code needs is required; later rows add
 * their own keys here. Values never get logged.
 */
/**
 * PAYSTACK_PLAN_<PLAN>_<INTERVAL>[_FOUNDING|_FOUNDING_25]: a Paystack plan code to use instead of finding the
 * plan by name (billing/plan-codes.ts). Optional, every one.
 */
const PlanCodeVars = Object.fromEntries(
  ALL_PLAN_KEYS.map((k) => [
    planEnvName(k),
    z
      .string()
      .regex(PLAN_CODE)
      .optional()
      .or(z.literal('').transform(() => undefined)),
  ]),
) as Record<string, z.ZodType<string | undefined>>;

/** PAYSTACK_PACK_25GB_MONTHLY etc.: optional, like the plan codes (found by name when unset). */
const PackCodeVars = Object.fromEntries(
  ALL_PACK_KEYS.map((k) => [
    packEnvName(k),
    z
      .string()
      .regex(PLAN_CODE)
      .optional()
      .or(z.literal('').transform(() => undefined)),
  ]),
) as Record<string, z.ZodType<string | undefined>>;

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  /**
   * Prefix for every Redis key and BullMQ queue. Leave unset: "gaskiya" (or "gaskiya-test" in
   * tests). The test runner sets one per worker so parallel test files never share keys or jobs.
   */
  REDIS_PREFIX: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  APP_BASE_DOMAIN: z.string().min(3).default('gaskiya.ng'),
  /** Where people open the web app, for links in emails, e.g. https://gaskiya.ng */
  WEB_BASE_URL: z.url().default('https://gaskiya.ng'),
  /** Regex for allowed browser origins (CORS), e.g. ^https://([a-z0-9-]+\.)?gaskiya\.ng$ */
  WEB_ORIGIN_PATTERN: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  /**
   * Encrypts authenticator keys at rest: 32 random bytes, base64 (`openssl rand -base64 32`).
   * Required on staging and production; local dev and tests derive one from JWT_REFRESH_SECRET.
   * To change it, move the old value to TOTP_ENCRYPTION_KEY_PREVIOUS first (README "Changing the
   * two-step key").
   */
  TOTP_ENCRYPTION_KEY: z
    .string()
    .optional()
    .refine((v) => !v || Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64'),
  /** The key being replaced, only while a key change is under way. Same format. */
  TOTP_ENCRYPTION_KEY_PREVIOUS: z
    .string()
    .optional()
    .refine((v) => !v || Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64'),
  COOKIE_DOMAIN: z.string().min(3),
  /** Secure cookies. Only ever false for a non-Chrome browser on plain-http local dev. */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  EMAIL_DRIVER: z.enum(['log', 'resend']).default('log'),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default('Gaskiya <no-reply@gaskiya.ng>'),
  /** Replies to any Gaskiya email go here, not to no-reply@. */
  EMAIL_REPLY_TO: z.string().default('Gaskiya Support <support@gaskiya.ng>'),
  /**
   * Virus scanning of uploads. `clamav` sends each file to a clamd daemon (CLAMAV_HOST:PORT)
   * before it can be opened. `off` (local dev, tests) marks uploads NOT_SCANNED. Required on
   * staging and production.
   */
  VIRUS_SCAN_DRIVER: z.enum(['off', 'clamav']).default('off'),
  CLAMAV_HOST: z.string().default('127.0.0.1'),
  CLAMAV_PORT: z.coerce.number().int().default(3310),
  /** SMS and WhatsApp stay off (log only) until Termii is approved: see notifications/channels.ts. */
  SMS_DRIVER: z.enum(['log', 'termii']).default('log'),
  WHATSAPP_DRIVER: z.enum(['log', 'termii']).default('log'),
  /** Each Termii account has its own base URL (Termii dashboard), e.g. https://xxxx.api.termii.com */
  TERMII_BASE_URL: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
  TERMII_API_KEY: z.string().optional(),
  /** The approved SMS sender ID ("Gaskiya"), 3 to 11 letters or digits. Empty until approved. */
  TERMII_SENDER_ID: z.string().max(11).optional(),
  /** The WhatsApp device (number) set up in Termii; needed to send WhatsApp. */
  TERMII_WHATSAPP_DEVICE_ID: z.string().optional(),
  /** Approved WhatsApp template IDs, one per message (notifications/phone-messages.ts). */
  TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER: z.string().optional(),
  /** Approved template for client updates ("{Firm}: Your matter … is next in …"). */
  TERMII_WHATSAPP_TEMPLATE_CLIENT_UPDATE: z.string().optional(),
  /**
   * Web push (decided 28 Dec 2026). Push is available once the three VAPID keys are set (the
   * browser needs the public key to subscribe). PUSH_DRIVER: `log` writes NotificationLog and
   * sends nothing (local dev, tests); `webpush` sends through the browser's push service.
   * Make keys with `pnpm --filter api exec web-push generate-vapid-keys`.
   */
  PUSH_DRIVER: z.enum(['log', 'webpush']).default('log'),
  WEB_PUSH_PUBLIC_KEY: z.string().optional(),
  WEB_PUSH_PRIVATE_KEY: z.string().optional(),
  /** Who the push services can contact about our sends: mailto:… or https://… */
  WEB_PUSH_SUBJECT: z
    .string()
    .regex(/^(mailto:|https:\/\/)/, 'Use mailto:… or https://…')
    .optional(),
  /** Staging only: comma-separated E.164 numbers that SMS and WhatsApp may go to. */
  SMS_ALLOWED_NUMBERS: z.string().default(''),
  /**
   * fake: a test checkout inside the app, no network (tests; local without a key).
   * paystack: Paystack's API. Test or live mode follows the key (sk_test_ / sk_live_).
   * off: no online payment (production until Paystack live mode is approved, 30 Dec 2026):
   *   firms stay on trials, which the console extends; adding the live key turns payments on.
   * Default: paystack when PAYSTACK_SECRET_KEY is set; else off on staging and production, fake
   * elsewhere. Tests always use fake.
   */
  PAYMENTS_DRIVER: z.enum(['fake', 'paystack', 'off']).optional(),
  PAYSTACK_SECRET_KEY: z
    .string()
    .regex(/^sk_(test|live)_[A-Za-z0-9]+$/)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  PAYSTACK_BASE_URL: z.url().default('https://api.paystack.co'),
  /**
   * Where document files live (decided 30 Dec 2026: Cloudflare R2).
   * local: files in STORAGE_LOCAL_DIR on this machine (API tests).
   * s3: an S3-compatible bucket: Cloudflare R2 on staging and production, the local Garage
   *   (docker-compose.yml, `pnpm storage:setup`) in development, browser checks and CI.
   * bunny: the old private zone, until it is removed.
   */
  STORAGE_DRIVER: z.enum(['local', 's3', 'bunny']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('.storage'),
  /** e.g. https://<account id>.eu.r2.cloudflarestorage.com, or http://127.0.0.1:3900 locally. */
  STORAGE_S3_ENDPOINT: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
  STORAGE_S3_BUCKET: z.string().optional(),
  STORAGE_S3_ACCESS_KEY_ID: z.string().optional(),
  STORAGE_S3_SECRET_ACCESS_KEY: z.string().optional(),
  BUNNY_STORAGE_ZONE: z.string().optional(),
  BUNNY_STORAGE_KEY: z.string().optional(),
  /** Empty for the main region (Falkenstein); otherwise e.g. "uk", "ny", "jh". */
  BUNNY_STORAGE_REGION: z.string().optional(),
  /**
   * Signs the API's own 5-minute download links (HMAC; was BUNNY_SIGNING_KEY until 30 Dec 2026).
   * Required outside development and tests.
   */
  FILE_LINK_SIGNING_KEY: z
    .string()
    .min(32)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /**
   * Nightly database backups (SPEC "Backups"). off: none (tests, and local unless asked).
   * local: encrypted dumps in BACKUP_LOCAL_DIR. s3: a private bucket of their own (Cloudflare R2
   * on staging and production, decided 30 Dec 2026; the local Garage elsewhere).
   * Staging and production must use s3.
   */
  BACKUP_DRIVER: z.enum(['off', 'local', 's3']).default('off'),
  BACKUP_LOCAL_DIR: z.string().default('.backups'),
  /** The backups bucket: never the documents one, with its own token. */
  BACKUP_S3_ENDPOINT: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
  BACKUP_S3_BUCKET: z.string().optional(),
  BACKUP_S3_ACCESS_KEY_ID: z.string().optional(),
  BACKUP_S3_SECRET_ACCESS_KEY: z.string().optional(),
  /**
   * Every dump is encrypted to this age public key ("age1…") before it leaves the server
   * (decided 30 Dec 2026). The private key never goes on Railway: the owner keeps it, and a
   * restore asks for it (RUNBOOK "Backups"). Required with BACKUP_DRIVER on staging and
   * production; development and tests use a key derived from JWT_ACCESS_SECRET.
   */
  BACKUP_ENCRYPTION_PUBLIC_KEY: z
    .string()
    .regex(/^age1[02-9ac-hj-np-z]{20,}$/, 'must be an age public key (age1…)')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** Folder holding pg_dump and pg_restore, when the ones on PATH are older than the server. */
  PG_BIN_DIR: z.string().optional(),
  SENTRY_DSN: z
    .url()
    .optional()
    .or(z.literal('').transform(() => undefined)),
  SENTRY_ENVIRONMENT: z.string().optional(),
  RAILWAY_GIT_COMMIT_SHA: z.string().optional(),
  /** Inspector: on by default in development and staging, off in production and tests. */
  INSPECTOR_ENABLED: z.enum(['true', 'false']).optional(),
  /** Required outside development; sent as the Basic-auth password. */
  INSPECTOR_TOKEN: z
    .string()
    .min(24)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /**
   * Operator console API (/ops/*). Only the "ops-api" deployment sets true; the public API never
   * serves /ops. Needs OPS_JWT_SECRET and OPS_PROXY_SECRET.
   */
  OPS_ENABLED: z.enum(['true', 'false']).default('false'),
  /** Signs operator tokens. Must differ from the firm JWT secrets. */
  OPS_JWT_SECRET: z
    .string()
    .min(32)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /**
   * Shared with the console (apps/ops). Its proxy sends it on every /ops request; the ops API
   * answers 404 without it and trusts X-Forwarded-For only with it.
   */
  OPS_PROXY_SECRET: z
    .string()
    .min(32)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** The email provider's daily send limit (Resend free: 100). Shown and alerted on at 70/90 %. */
  EMAIL_DAILY_LIMIT: z.coerce.number().int().positive().default(100),
  /** The pricing page's founding band shows the places left only when this is "true". */
  FOUNDING_OFFER_PUBLIC: z.enum(['true', 'false']).default('false'),
  /**
   * Emergency only: lets production start although an account uses a known test password
   * (src/config/test-password-check.ts). Leave unset; fix the accounts, then remove it.
   */
  ALLOW_TEST_PASSWORD_ACCOUNTS: z.enum(['true', 'false']).default('false'),
  ...PlanCodeVars,
  ...PackCodeVars,
});
export type Env = z.infer<typeof Env>;

let cached: Env | undefined;

export function env(): Env {
  cached ??= validateEnv(process.env);
  return cached;
}

/** The Redis key and BullMQ prefix (REDIS_PREFIX, else "gaskiya", or "gaskiya-test" in tests). */
export function redisPrefix(): string {
  const e = env();
  return e.REDIS_PREFIX ?? (e.NODE_ENV === 'test' ? 'gaskiya-test' : 'gaskiya');
}

/** Parses and cross-checks a set of variables. Throws naming the variables, never their values. */
export function validateEnv(source: Record<string, string | undefined>): Env {
  const parsed = Env.safeParse(source);
  if (!parsed.success) {
    // Names only, never values.
    const names = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid environment variables: ${names}`);
  }
  if (
    parsed.data.STORAGE_DRIVER === 'bunny' &&
    (!parsed.data.BUNNY_STORAGE_ZONE || !parsed.data.BUNNY_STORAGE_KEY)
  ) {
    throw new Error(
      'Invalid environment variables: BUNNY_STORAGE_ZONE, BUNNY_STORAGE_KEY (needed when STORAGE_DRIVER=bunny)',
    );
  }
  if (
    parsed.data.STORAGE_DRIVER === 's3' &&
    (!parsed.data.STORAGE_S3_ENDPOINT ||
      !parsed.data.STORAGE_S3_BUCKET ||
      !parsed.data.STORAGE_S3_ACCESS_KEY_ID ||
      !parsed.data.STORAGE_S3_SECRET_ACCESS_KEY)
  ) {
    throw new Error(
      'Invalid environment variables: STORAGE_S3_ENDPOINT, STORAGE_S3_BUCKET, STORAGE_S3_ACCESS_KEY_ID, STORAGE_S3_SECRET_ACCESS_KEY (needed when STORAGE_DRIVER=s3)',
    );
  }
  if (
    !parsed.data.FILE_LINK_SIGNING_KEY &&
    (parsed.data.NODE_ENV === 'production' || parsed.data.NODE_ENV === 'staging')
  ) {
    throw new Error('Invalid environment variables: FILE_LINK_SIGNING_KEY');
  }
  if (
    !parsed.data.TOTP_ENCRYPTION_KEY &&
    (parsed.data.NODE_ENV === 'production' || parsed.data.NODE_ENV === 'staging')
  ) {
    throw new Error('Invalid environment variables: TOTP_ENCRYPTION_KEY');
  }
  if (parsed.data.TOTP_ENCRYPTION_KEY_PREVIOUS) {
    if (!parsed.data.TOTP_ENCRYPTION_KEY) {
      throw new Error(
        'Invalid environment variables: TOTP_ENCRYPTION_KEY (needed with TOTP_ENCRYPTION_KEY_PREVIOUS)',
      );
    }
    if (parsed.data.TOTP_ENCRYPTION_KEY_PREVIOUS === parsed.data.TOTP_ENCRYPTION_KEY) {
      throw new Error(
        'Invalid environment variables: TOTP_ENCRYPTION_KEY_PREVIOUS (same as the current key)',
      );
    }
  }
  const deployed = parsed.data.NODE_ENV === 'production' || parsed.data.NODE_ENV === 'staging';
  if (deployed && parsed.data.BACKUP_DRIVER !== 's3') {
    throw new Error('Invalid environment variables: BACKUP_DRIVER (must be s3)');
  }
  if (deployed && !parsed.data.BACKUP_ENCRYPTION_PUBLIC_KEY) {
    throw new Error('Invalid environment variables: BACKUP_ENCRYPTION_PUBLIC_KEY');
  }
  if (
    parsed.data.BACKUP_DRIVER === 's3' &&
    (!parsed.data.BACKUP_S3_ENDPOINT ||
      !parsed.data.BACKUP_S3_BUCKET ||
      !parsed.data.BACKUP_S3_ACCESS_KEY_ID ||
      !parsed.data.BACKUP_S3_SECRET_ACCESS_KEY)
  ) {
    throw new Error(
      'Invalid environment variables: BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID, BACKUP_S3_SECRET_ACCESS_KEY (needed when BACKUP_DRIVER=s3)',
    );
  }
  if (
    parsed.data.BACKUP_DRIVER === 's3' &&
    parsed.data.STORAGE_DRIVER === 's3' &&
    parsed.data.BACKUP_S3_BUCKET === parsed.data.STORAGE_S3_BUCKET
  ) {
    throw new Error(
      'Invalid environment variables: BACKUP_S3_BUCKET (must differ from STORAGE_S3_BUCKET)',
    );
  }
  if (
    parsed.data.VIRUS_SCAN_DRIVER !== 'clamav' &&
    (parsed.data.NODE_ENV === 'production' || parsed.data.NODE_ENV === 'staging')
  ) {
    throw new Error('Invalid environment variables: VIRUS_SCAN_DRIVER (must be clamav)');
  }
  // Termii keys present but no base URL: a half-done setup. Fail at boot, not at the first send.
  const termiiOn = parsed.data.SMS_DRIVER === 'termii' || parsed.data.WHATSAPP_DRIVER === 'termii';
  if (termiiOn && parsed.data.TERMII_API_KEY && !parsed.data.TERMII_BASE_URL) {
    throw new Error('Invalid environment variables: TERMII_BASE_URL (needed with TERMII_API_KEY)');
  }
  if (
    parsed.data.WHATSAPP_DRIVER === 'termii' &&
    parsed.data.TERMII_API_KEY &&
    parsed.data.TERMII_SENDER_ID &&
    !parsed.data.TERMII_WHATSAPP_DEVICE_ID
  ) {
    throw new Error(
      'Invalid environment variables: TERMII_WHATSAPP_DEVICE_ID (needed when WHATSAPP_DRIVER=termii)',
    );
  }
  if (
    parsed.data.PUSH_DRIVER === 'webpush' &&
    (!parsed.data.WEB_PUSH_PUBLIC_KEY ||
      !parsed.data.WEB_PUSH_PRIVATE_KEY ||
      !parsed.data.WEB_PUSH_SUBJECT)
  ) {
    throw new Error(
      'Invalid environment variables: WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY, WEB_PUSH_SUBJECT (needed when PUSH_DRIVER=webpush)',
    );
  }
  if (parsed.data.OPS_ENABLED === 'true') {
    const d = parsed.data;
    const missing = [
      !d.OPS_JWT_SECRET && 'OPS_JWT_SECRET',
      !d.OPS_PROXY_SECRET && 'OPS_PROXY_SECRET',
    ].filter(Boolean);
    if (missing.length)
      throw new Error(
        `Invalid environment variables: ${missing.join(', ')} (needed when OPS_ENABLED=true)`,
      );
    if (
      d.OPS_JWT_SECRET === d.JWT_ACCESS_SECRET ||
      d.OPS_JWT_SECRET === d.JWT_REFRESH_SECRET ||
      d.OPS_PROXY_SECRET === d.OPS_JWT_SECRET
    )
      throw new Error(
        'Invalid environment variables: OPS_JWT_SECRET (must differ from JWT_ACCESS_SECRET, JWT_REFRESH_SECRET and OPS_PROXY_SECRET)',
      );
  }
  if (parsed.data.EMAIL_DRIVER === 'resend' && !parsed.data.RESEND_API_KEY) {
    throw new Error(
      'Invalid environment variables: RESEND_API_KEY (needed when EMAIL_DRIVER=resend)',
    );
  }
  const key = parsed.data.PAYSTACK_SECRET_KEY;
  if (key?.startsWith('sk_live_') && parsed.data.NODE_ENV !== 'production') {
    throw new Error('PAYSTACK_SECRET_KEY is a live key; live keys are only allowed in production');
  }
  // Production takes live keys only: with a test key, Paystack's test cards would buy real plans.
  if (key?.startsWith('sk_test_') && parsed.data.NODE_ENV === 'production') {
    throw new Error(
      'PAYSTACK_SECRET_KEY is a test key; production takes a live key, or none (payments off)',
    );
  }
  const deployedEnv = parsed.data.NODE_ENV === 'production' || parsed.data.NODE_ENV === 'staging';
  parsed.data.PAYMENTS_DRIVER ??=
    key && parsed.data.NODE_ENV !== 'test' ? 'paystack' : deployedEnv ? 'off' : 'fake';
  if (parsed.data.PAYMENTS_DRIVER === 'paystack' && !key) {
    throw new Error(
      'Invalid environment variables: PAYSTACK_SECRET_KEY (needed when PAYMENTS_DRIVER=paystack)',
    );
  }
  // Staging and production never run on the local stand-ins (security review, 28 Dec).
  if (deployed) {
    const wrong = [
      parsed.data.PAYMENTS_DRIVER === 'fake' && 'PAYMENTS_DRIVER (must be paystack or off)',
      parsed.data.STORAGE_DRIVER !== 's3' && 'STORAGE_DRIVER (must be s3)',
      // Cloudflare R2 in the EU jurisdiction only (decided 30 Dec 2026): never another store,
      // and never a bucket outside the EU.
      parsed.data.STORAGE_DRIVER === 's3' &&
        !isEuR2(parsed.data.STORAGE_S3_ENDPOINT) &&
        'STORAGE_S3_ENDPOINT (must be https://<account id>.eu.r2.cloudflarestorage.com)',
      parsed.data.BACKUP_DRIVER === 's3' &&
        !isEuR2(parsed.data.BACKUP_S3_ENDPOINT) &&
        'BACKUP_S3_ENDPOINT (must be https://<account id>.eu.r2.cloudflarestorage.com)',
      parsed.data.EMAIL_DRIVER !== 'resend' && 'EMAIL_DRIVER (must be resend)',
      !parsed.data.COOKIE_SECURE && 'COOKIE_SECURE (must be true)',
      !parsed.data.COOKIE_DOMAIN.startsWith('.') && 'COOKIE_DOMAIN (must start with a dot)',
    ].filter(Boolean);
    if (wrong.length) throw new Error(`Invalid environment variables: ${wrong.join(', ')}`);
  }
  return parsed.data;
}

/** Cloudflare R2's S3 endpoint for an EU-jurisdiction bucket: https://<account id>.eu.r2… */
export function isEuR2(endpoint: string | undefined): boolean {
  return !!endpoint && /^https:\/\/[0-9a-f]{32}\.eu\.r2\.cloudflarestorage\.com\/?$/.test(endpoint);
}

export function inspectorEnabled(): boolean {
  const { INSPECTOR_ENABLED, NODE_ENV } = env();
  if (INSPECTOR_ENABLED) return INSPECTOR_ENABLED === 'true';
  return NODE_ENV === 'development' || NODE_ENV === 'staging';
}

/** The operator console API is served (the "ops-api" deployment, or local dev). */
export function opsEnabled(): boolean {
  return env().OPS_ENABLED === 'true';
}
