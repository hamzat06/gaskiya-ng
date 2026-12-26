import { parseFirmSlug } from '@gaskiya/shared';
import { type NextRequest, NextResponse } from 'next/server';

const BASE_DOMAIN = process.env.NEXT_PUBLIC_BASE_DOMAIN ?? 'gaskiya.ng';
export const FIRM_SLUG_HEADER = 'x-firm-slug';

/**
 * Reads the firm slug from {slug}.gaskiya.ng and passes it to the app in a request header.
 * Any x-firm-slug the browser sent is thrown away first, so pages only ever see ours.
 *
 * Day 1 only reads the slug. Session and access redirects (no session -> gaskiya.ng/login,
 * no membership -> "You don't have access to this firm") arrive with auth on 28 Dec.
 */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete(FIRM_SLUG_HEADER);
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  const slug = parseFirmSlug(host, BASE_DOMAIN);
  if (slug) headers.set(FIRM_SLUG_HEADER, slug);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|ico|webp)$).*)'],
};
