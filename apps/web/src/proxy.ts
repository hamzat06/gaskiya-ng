import { parseFirmSlug } from '@gaskiya/shared';
import { type NextRequest, NextResponse } from 'next/server';

const BASE_DOMAIN = process.env.NEXT_PUBLIC_BASE_DOMAIN ?? 'gaskiya.ng';
const WEB_URL = process.env.NEXT_PUBLIC_WEB_URL ?? 'https://gaskiya.ng';
export const FIRM_SLUG_HEADER = 'x-firm-slug';

/**
 * Routing by host (CLAUDE.md "Frontend conventions"):
 * - {slug}.gaskiya.ng/... is served from the internal /firm/[slug]/... pages.
 *   No session cookie -> gaskiya.ng/login?next=<this page>.
 *   Whether the user may see this firm is decided by the API on every request; the firm layout
 *   shows "You don't have access to this firm" when it says no.
 * - gaskiya.ng/... serves the main site. /firm/... is not reachable there directly.
 * Any x-firm-slug the browser sent is dropped; pages only ever see the one read here.
 */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete(FIRM_SLUG_HEADER);
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '';
  const slug = parseFirmSlug(host, BASE_DOMAIN);
  const { pathname, search } = request.nextUrl;

  // Local development: plain localhost:3000 (or 127.0.0.1) can't use the API, which only accepts
  // *.gaskiya.localhost. Send the browser to the address that works.
  const bareHost = host.replace(/:\d+$/, '');
  if (
    BASE_DOMAIN.endsWith('.localhost') &&
    (bareHost === 'localhost' || bareHost === '127.0.0.1')
  ) {
    const port = host.match(/:\d+$/)?.[0] ?? '';
    return NextResponse.redirect(
      `${request.nextUrl.protocol}//${BASE_DOMAIN}${port}${pathname}${search}`,
    );
  }

  if (!slug) {
    if (pathname === '/firm' || pathname.startsWith('/firm/')) {
      return new NextResponse('Not found', { status: 404 });
    }
    return NextResponse.next({ request: { headers } });
  }

  // Any signed-in account counts (gsk_refresh, gsk_refresh_1 …): the API picks the one for this firm.
  const hasSession = request.cookies
    .getAll()
    .some((c) => /^gsk_(access|refresh)(_\d)?$/.test(c.name));
  if (!hasSession) {
    const here = `${request.nextUrl.protocol}//${host}${pathname}${search}`;
    const login = new URL('/login', WEB_URL);
    login.searchParams.set('next', here);
    return NextResponse.redirect(login);
  }

  headers.set(FIRM_SLUG_HEADER, slug);
  const target = request.nextUrl.clone();
  target.pathname = `/firm/${slug}${pathname === '/' ? '' : pathname}`;
  return NextResponse.rewrite(target, { request: { headers } });
}

export const config = {
  // The service worker, app manifest and offline page are the same on every address, and the
  // browser fetches them without a page, so they skip the firm routing.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|sw\\.js|manifest\\.webmanifest|offline\\.html|.*\\.(?:png|jpg|svg|ico|webp|txt)$).*)',
  ],
};
