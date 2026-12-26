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
  COOKIE_DOMAIN: z.string().min(3),
  /** Secure cookies. Only ever false for a non-Chrome browser on plain-http local dev. */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  EMAIL_DRIVER: z.enum(['log', 'resend']).default('log'),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default('Gaskiya <no-reply@gaskiya.ng>'),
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
  if (parsed.data.EMAIL_DRIVER === 'resend' && !parsed.data.RESEND_API_KEY) {
    throw new Error(
      'Invalid environment variables: RESEND_API_KEY (needed when EMAIL_DRIVER=resend)',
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
