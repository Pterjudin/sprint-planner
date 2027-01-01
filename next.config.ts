import type { NextConfig } from 'next';

const isDemo = process.env.APP_BUILD === 'demo';

const config: NextConfig = {
  output: process.env.BUILD_STANDALONE ? 'standalone' : undefined,
  poweredByHeader: false,
  env: { APP_BUILD: isDemo ? 'demo' : 'production' },
  // Files ending in .demo.ts hold the local login. Other builds never compile them.
  pageExtensions: isDemo ? ['demo.ts', 'ts', 'tsx'] : ['ts', 'tsx'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
        ],
      },
    ];
  },
};

export default config;
