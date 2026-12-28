import { z } from 'zod';

/** Subdomains that can never be a firm slug (list confirmed 28 Dec 2026). */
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
  'test',
  'dev',
  'pricing',
  'ops', // the operator console (ops.gaskiya.ng)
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

/** The WHATWG URL parser (browsers, Node); this package builds without DOM or Node types. */
declare const URL: new (input: string) => {
  protocol: string;
  host: string;
  hostname: string;
  port: string;
  username: string;
  password: string;
  pathname: string;
  search: string;
  hash: string;
};

/**
 * Where to land after signing in to a firm from a link (a hearing reminder, say): the link's page,
 * but only on that firm's own address. `next` may be a full URL or a path. Anything else (another
 * site, another firm, a look-alike host, a login in the URL, `//evil.com`, `javascript:`) gives
 * null, and the caller lands on the firm's dashboard instead.
 */
export function firmRedirect(
  next: string | null | undefined,
  slug: string,
  webUrl: string,
): string | null {
  if (!next || next.length > 2000) return null;
  try {
    const web = new URL(webUrl);
    const home = `${web.protocol}//${slug}.${web.host}`;
    // A bare path stays on the firm; "//host" and "\\host" are other sites to a browser.
    const isPath = next.startsWith('/') && !/^[/\\]{2}/.test(next) && !next.includes('\\');
    const url = new URL(isPath ? `${home}${next}` : next);
    const sameFirm =
      url.protocol === web.protocol &&
      url.hostname === `${slug}.${web.hostname}` &&
      url.port === web.port &&
      !url.username &&
      !url.password;
    return sameFirm ? `${home}${url.pathname}${url.search}${url.hash}` : null;
  } catch {
    return null;
  }
}
