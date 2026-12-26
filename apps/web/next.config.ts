import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@gaskiya/shared'],
  poweredByHeader: false,
};

export default nextConfig;
