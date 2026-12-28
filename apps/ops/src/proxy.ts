import { type NextRequest, NextResponse } from 'next/server';

/**
 * Passes /ops/* to the ops API (decided 28 Dec 2026), so the operator cookies are host-only on
 * this address and the ops API itself need not be on the internet.
 * - Only /ops/* is forwarded (the matcher below).
 * - Only the operator cookies (gsk_ops_*) go along. Firm cookies (gsk_access, gsk_refresh, …)
 *   are on .gaskiya.ng and reach this host too; they are never forwarded.
 * - Only a short list of headers is forwarded, plus the shared secret and the real client IP
 *   (X-Forwarded-For), which the ops API trusts only with that secret.
 */
const FORWARD = ['content-type', 'accept', 'user-agent', 'x-request-id'];

function clientIp(req: NextRequest): string | null {
  // The hosting edge's own view of the caller: X-Real-IP, else the last X-Forwarded-For hop it
  // added (earlier entries can be written by the caller).
  const real = req.headers.get('x-real-ip')?.trim();
  if (real) return real;
  const hops = req.headers
    .get('x-forwarded-for')
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return hops?.length ? hops[hops.length - 1]! : null;
}

export function proxy(req: NextRequest) {
  const api = process.env.OPS_API_URL;
  const secret = process.env.OPS_PROXY_SECRET;
  if (!api || !secret) {
    return NextResponse.json(
      {
        error: {
          code: 'INTERNAL',
          message: 'The console is not set up (OPS_API_URL, OPS_PROXY_SECRET).',
        },
      },
      { status: 503 },
    );
  }
  const headers = new Headers();
  for (const h of FORWARD) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  const cookies = req.cookies
    .getAll()
    .filter((c) => c.name.startsWith('gsk_ops_'))
    .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
    .join('; ');
  if (cookies) headers.set('cookie', cookies);
  const ip = clientIp(req);
  if (ip) headers.set('x-forwarded-for', ip);
  headers.set('x-ops-proxy', secret);
  const target = new URL(req.nextUrl.pathname + req.nextUrl.search, api);
  // `request.headers` replaces the incoming headers entirely (anything not listed is dropped).
  return NextResponse.rewrite(target, { request: { headers } });
}

export const config = { matcher: ['/ops/:path*'] };
