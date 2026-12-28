import type { MetadataRoute } from 'next';
import { apexUrl } from '@/lib/urls';

/** Public pages of the main site. Firm subdomains are private and never listed. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: apexUrl('/'), changeFrequency: 'monthly', priority: 1 },
    { url: apexUrl('/pricing'), changeFrequency: 'monthly', priority: 0.8 },
    { url: apexUrl('/help'), changeFrequency: 'monthly', priority: 0.6 },
    { url: apexUrl('/help/accounts-and-firms'), changeFrequency: 'monthly', priority: 0.5 },
    { url: apexUrl('/privacy'), changeFrequency: 'yearly', priority: 0.3 },
    { url: apexUrl('/terms'), changeFrequency: 'yearly', priority: 0.3 },
  ];
}
