import 'dotenv/config';
import { z } from 'zod';

/**
 * Environment, validated once at boot. Only what today's code needs is required; later rows add
 * their own keys here. Values never get logged.
 */
const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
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
  /** SMS and WhatsApp stay off (log only) until Termii is approved: see notifications/channels.ts. */
  SMS_DRIVER: z.enum(['log', 'termii']).default('log'),
  WHATSAPP_DRIVER: z.enum(['log', 'termii']).default('log'),
  TERMII_API_KEY: z.string().optional(),
  TERMII_SENDER_ID: z.string().optional(),
  /**
   * fake: a test checkout inside the app, no network (tests; local without a key).
   * paystack: Paystack's API. Test or live mode follows the key (sk_test_ / sk_live_).
   * Default: paystack when PAYSTACK_SECRET_KEY is set, else fake. Tests always use fake.
   */
  PAYMENTS_DRIVER: z.enum(['fake', 'paystack']).optional(),
  PAYSTACK_SECRET_KEY: z
    .string()
    .regex(/^sk_(test|live)_[A-Za-z0-9]+$/)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  PAYSTACK_BASE_URL: z.url().default('https://api.paystack.co'),
  /** local: files in STORAGE_LOCAL_DIR on this machine (dev and tests). bunny: the private zone. */
  STORAGE_DRIVER: z.enum(['local', 'bunny']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('.storage'),
  BUNNY_STORAGE_ZONE: z.string().optional(),
  BUNNY_STORAGE_KEY: z.string().optional(),
  /** Empty for the main region (Falkenstein); otherwise e.g. "uk", "ny", "jh". */
  BUNNY_STORAGE_REGION: z.string().optional(),
  /** Signs 5-minute download links. Required outside development and tests. */
  BUNNY_SIGNING_KEY: z
    .string()
    .min(32)
    .optional()
    .or(z.literal('').transform(() => undefined)),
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
});
export type Env = z.infer<typeof Env>;

let cached: Env | undefined;

export function env(): Env {
  if (cached) return cached;
  const parsed = Env.safeParse(process.env);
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
    !parsed.data.BUNNY_SIGNING_KEY &&
    (parsed.data.NODE_ENV === 'production' || parsed.data.NODE_ENV === 'staging')
  ) {
    throw new Error('Invalid environment variables: BUNNY_SIGNING_KEY');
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
  if (parsed.data.EMAIL_DRIVER === 'resend' && !parsed.data.RESEND_API_KEY) {
    throw new Error(
      'Invalid environment variables: RESEND_API_KEY (needed when EMAIL_DRIVER=resend)',
    );
  }
  const key = parsed.data.PAYSTACK_SECRET_KEY;
  if (key?.startsWith('sk_live_') && parsed.data.NODE_ENV !== 'production') {
    throw new Error('PAYSTACK_SECRET_KEY is a live key; live keys are only allowed in production');
  }
  parsed.data.PAYMENTS_DRIVER ??= key && parsed.data.NODE_ENV !== 'test' ? 'paystack' : 'fake';
  if (parsed.data.PAYMENTS_DRIVER === 'paystack' && !key) {
    throw new Error(
      'Invalid environment variables: PAYSTACK_SECRET_KEY (needed when PAYMENTS_DRIVER=paystack)',
    );
  }
  cached = parsed.data;
  return cached;
}

export function inspectorEnabled(): boolean {
  const { INSPECTOR_ENABLED, NODE_ENV } = env();
  if (INSPECTOR_ENABLED) return INSPECTOR_ENABLED === 'true';
  return NODE_ENV === 'development' || NODE_ENV === 'staging';
}
