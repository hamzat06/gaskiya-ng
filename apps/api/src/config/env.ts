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
  cached = parsed.data;
  return cached;
}

export function inspectorEnabled(): boolean {
  const { INSPECTOR_ENABLED, NODE_ENV } = env();
  if (INSPECTOR_ENABLED) return INSPECTOR_ENABLED === 'true';
  return NODE_ENV === 'development' || NODE_ENV === 'staging';
}
