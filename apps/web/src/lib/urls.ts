import { parseFirmSlug } from '@gaskiya/shared';

export const WEB_URL = process.env.NEXT_PUBLIC_WEB_URL ?? 'https://gaskiya.ng';
export const BASE_DOMAIN = process.env.NEXT_PUBLIC_BASE_DOMAIN ?? 'gaskiya.ng';
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'https://api.gaskiya.ng';

/** A page on the main site, e.g. apexUrl('/login'). */
export function apexUrl(path = '/'): string {
  return new URL(path, WEB_URL).toString();
}

/** A page on a firm's subdomain, e.g. firmUrl('myfirm', '/settings/sessions'). */
export function firmUrl(slug: string, path = '/'): string {
  const url = new URL(path, WEB_URL);
  url.hostname = `${slug}.${url.hostname}`;
  return url.toString();
}

/** The firm slug of the page the browser is on, or null on the main site. */
export function currentSlug(): string | null {
  if (typeof window === 'undefined') return null;
  return parseFirmSlug(window.location.host, BASE_DOMAIN);
}

/** Only allow `next=` redirects back to Gaskiya itself. */
export function safeNext(next: string | null | undefined): string | null {
  if (!next) return null;
  try {
    const url = new URL(next, WEB_URL);
    const host = url.hostname;
    const base = new URL(WEB_URL).hostname;
    return host === base || host.endsWith(`.${base}`) ? url.toString() : null;
  } catch {
    return null;
  }
}
