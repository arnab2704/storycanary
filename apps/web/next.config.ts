import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';

const config: NextConfig = {
  // The scanner package ships TypeScript source; the web app only imports its pure modules
  // (report view, URL guard, worker protocol, types). Scans themselves run in a separate worker process.
  transpilePackages: ['@storecanary/scanner'],
  turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
  poweredByHeader: false,
  devIndicators: false,
  agentRules: false,
  // The end-to-end tests run their own dev server next to `npm run dev`; each needs its own build folder.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
};

export default config;
