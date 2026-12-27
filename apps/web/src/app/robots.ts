import { parseFirmSlug } from '@gaskiya/shared';
import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { BASE_DOMAIN, apexUrl } from '@/lib/urls';

/**
 * The main site may be indexed, except sign-in pages. A firm subdomain ({slug}.gaskiya.ng) is
 * private, so its robots.txt shuts everything out.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? '';
  if (parseFirmSlug(host, BASE_DOMAIN)) {
    return { rules: { userAgent: '*', disallow: '/' } };
  }
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/login',
        '/signup',
        '/verify',
        '/forgot-password',
        '/reset-password',
        '/invite',
        '/two-step',
        '/choose-firm',
        '/no-firm',
        '/firm/',
      ],
    },
    sitemap: apexUrl('/sitemap.xml'),
  };
}
