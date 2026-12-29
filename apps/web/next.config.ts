import { withSentryConfig } from '@sentry/nextjs/config';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  devIndicators: { position: 'bottom-right' },
  // The e2e stack (`pnpm dev:e2e`) builds into its own folder so it can run beside `pnpm dev`:
  // `next dev` locks its folder.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  transpilePackages: ['@gaskiya/shared'],
  poweredByHeader: false,
  // Marketing speed (29 Dec 2026): the site's one small stylesheet goes into the page instead of
  // blocking the first paint, and screenshots are served as AVIF where the browser takes it.
  experimental: { inlineCss: true },
  images: { formats: ['image/avif', 'image/webp'] },
  // No other site may show Gaskiya inside a frame (clickjacking).
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        // The client's case update page: never indexed, cached or sent as a Referer.
        source: '/case-update',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  silent: true,
  // Source maps upload only when a token is present (CI/hosting), never from laptops.
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
  telemetry: false,
});
