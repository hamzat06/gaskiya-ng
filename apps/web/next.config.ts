import { withSentryConfig } from '@sentry/nextjs/config';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  devIndicators: { position: 'bottom-right' },
  transpilePackages: ['@gaskiya/shared'],
  poweredByHeader: false,
};

export default withSentryConfig(nextConfig, {
  silent: true,
  // Source maps upload only when a token is present (CI/hosting), never from laptops.
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
  telemetry: false,
});
