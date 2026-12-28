import type { NextConfig } from 'next';

/**
 * The operator console (ops.gaskiya.ng). Pages only; every /ops/* request is passed to the
 * ops API by src/proxy.ts, so the browser only ever talks to this host.
 */
const nextConfig: NextConfig = {
  devIndicators: false,
  transpilePackages: ['@gaskiya/shared'],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
    ];
  },
};

export default nextConfig;
