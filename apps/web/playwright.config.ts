import { defineConfig } from '@playwright/test';

/** Unit tests for the web app's server code (no browser, no Next.js). End-to-end tests: playwright.e2e.config.ts. */
export default defineConfig({
  testDir: './test',
  timeout: 30_000,
  fullyParallel: true,
  reporter: [['list']],
});
