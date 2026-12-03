import { defineConfig, devices } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * End-to-end: a real browser against a real `next dev`, scanning local mock stores (never real stores).
 * Its own port, build folder and a fresh data folder, so it never touches `npm run dev` or your local data.
 */
const dataDir = process.env.E2E_DATA_DIR ?? mkdtempSync(path.join(tmpdir(), 'storecanary-e2e-'));
process.env.E2E_DATA_DIR = dataDir; // the config is loaded again in each test worker: keep the same folder

/**
 * Site settings for the test server and the tests (which read lib/config too): a LinkedIn address and contact
 * email, and no operator, so /about is checked with its small print hidden. Set here so a local .env can't change them.
 */
const SITE_ENV = {
  BRAND_NAME: 'StoreCanary',
  LINKEDIN_URL: 'https://www.linkedin.com/in/storecanary-e2e',
  CONTACT_EMAIL: 'hello@storecanary.example',
  OPERATOR_NAME: '',
  OPERATOR_ADDRESS: '',
  OPERATOR_COMPANY_NUMBER: '',
  OPERATOR_ICO_NUMBER: '',
};
Object.assign(process.env, SITE_ENV);

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:3100', ...devices['Desktop Chrome'] },
  webServer: {
    command: 'npx next dev --port 3100',
    url: 'http://localhost:3100',
    reuseExistingServer: false,
    timeout: 120_000,
    env: { DEV_ALLOW_LOCAL: '1', STORECANARY_DATA_DIR: dataDir, NEXT_DIST_DIR: '.next-e2e', ANTHROPIC_API_KEY: '', PUBLIC_BASE_URL: 'http://localhost:3100', EMAIL_DRIVER: 'dev', MAILPIT_SMTP: '', RESEND_API_KEY: '', ...SITE_ENV },
  },
});
