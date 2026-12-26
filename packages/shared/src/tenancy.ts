import { z } from 'zod';

/** Subdomains that can never be a firm slug. */
export const RESERVED_SLUGS = [
  'www',
  'api',
  'app',
  'admin',
  'login',
  'signup',
  'auth',
  'mail',
  'email',
  'static',
  'assets',
  'cdn',
  'status',
  'help',
  'support',
  'docs',
  'blog',
  'billing',
  'staging',
] as const;

/** 3–30 characters, a–z, 0–9 and hyphens, not starting or ending with a hyphen. */
export const FirmSlug = z
  .string()
  .min(3)
  .max(30)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, 'Use lower-case letters, numbers and hyphens only')
  .refine((s) => !(RESERVED_SLUGS as readonly string[]).includes(s), 'This name is reserved');
export type FirmSlug = z.infer<typeof FirmSlug>;

/**
 * Reads the firm slug from a Host header such as "myfirm.gaskiya.ng" or "myfirm.gaskiya.ng:3000".
 * Returns null for the apex domain, reserved names, nested subdomains and foreign hosts.
 * Does not check the slug's format: that is for sign-up, not for routing.
 */
export function parseFirmSlug(host: string | null | undefined, baseDomain: string): string | null {
  if (!host) return null;
  const hostname = host.split(':')[0]!.toLowerCase().replace(/\.$/, '');
  const base = baseDomain.toLowerCase();
  if (!hostname.endsWith(`.${base}`)) return null;
  const sub = hostname.slice(0, -(base.length + 1));
  if (!sub || sub.includes('.')) return null;
  if ((RESERVED_SLUGS as readonly string[]).includes(sub)) return null;
  return sub;
}
