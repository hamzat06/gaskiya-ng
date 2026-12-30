import { CONTACTS, SECURITY_TXT_EXPIRES } from '@gaskiya/shared';

/**
 * /.well-known/security.txt (RFC 9116; decided 30 Dec 2026), built from the shared contacts at
 * build time: a static file, not an API (no request data, nothing fetched). Expires is set in
 * packages/shared/src/contacts.ts.
 */
export const dynamic = 'force-static';

export function GET(): Response {
  const body = [
    `Contact: mailto:${CONTACTS.security}`,
    `Expires: ${SECURITY_TXT_EXPIRES}`,
    'Preferred-Languages: en',
    `Canonical: ${process.env.NEXT_PUBLIC_WEB_URL ?? 'https://gaskiya.ng'}/.well-known/security.txt`,
    '',
  ].join('\n');
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
