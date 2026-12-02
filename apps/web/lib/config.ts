import { existsSync } from 'node:fs';
import path from 'node:path';

/** Repo root, whether we run from apps/web (next dev, tests) or the repo root. */
export const REPO_ROOT = path.resolve(process.cwd(), process.cwd().replace(/\\/g, '/').endsWith('apps/web') ? '../..' : '.');

// One .env at the repo root for everything (the scanner worker reads it too). Real environment variables win.
const rootEnv = path.join(REPO_ROOT, '.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const wantsLocal = process.env.DEV_ALLOW_LOCAL === '1';
if (wantsLocal && process.env.NODE_ENV === 'production') {
  console.warn('DEV_ALLOW_LOCAL=1 is ignored in production.');
}

export const config = {
  /** DEV_ALLOW_LOCAL=1 (never in production): allow exactly 127.0.0.1 (the mock store) and skip its per-domain limit. */
  devAllowLocal: wantsLocal && process.env.NODE_ENV !== 'production',
  dataDir: process.env.STORECANARY_DATA_DIR ?? path.join(REPO_ROOT, 'data'),
  scannerDir: process.env.STORECANARY_SCANNER_DIR ?? path.join(REPO_ROOT, 'packages', 'scanner'),
  /** IP addresses (visitor, consent and lead) are removed after this many days by `npm run db:prune`. */
  retentionDays: Number(process.env.STORECANARY_RETENTION_DAYS ?? 90),
  maxConcurrentScans: 2,
};

/** Versioned wording: each record stores the version the person agreed to or was shown. */
export const CONSENT_VERSION = 'consent-v1';
export const CONSENT_TEXT = "I own this store or have the owner's permission to test it";
export const PRIVACY_NOTICE_VERSION = 'privacy-v1';
export const PRIVACY_NOTICE =
  "We'll email you this report. We store your email and IP address to prevent abuse. You can ask us to delete them at any time.";

/** Monitoring waitlist (Phase 0 validation). Stored with each sign-up and "not for me" answer. */
export const WAITLIST_NOTICE_VERSION = 'waitlist-v1';
export const WAITLIST_NOTICE =
  "We'll only email you about daily checks. We store your email and IP address to prevent abuse. You can ask us to delete them at any time.";
export const WAITLIST_OFFER_VERSION = 'gbp19-month-first-free-v1';
export const WAITLIST_OFFER = '£19/month, first month free — join the early-access list';

export const LIMITS = {
  perDomain: { max: 1, windowMs: 24 * 60 * 60 * 1000 },
  perIp: { max: 5, windowMs: 24 * 60 * 60 * 1000 },
};
