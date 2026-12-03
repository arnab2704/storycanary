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
  /** Reports, screenshots and report emails are deleted after this many days (12 months) by `npm run db:prune`. */
  recordRetentionDays: Number(process.env.STORECANARY_RECORD_RETENTION_DAYS ?? 365),
  maxConcurrentScans: 2,
};

/** Versioned wording: each record stores the version the person agreed to or was shown. */
/** consent-v1 had no Terms; consent-v2 adds "and I agree to the Terms" (linked to /terms). */
export const CONSENT_VERSION = 'consent-v2';
export const CONSENT_TEXT = "I own this store or have the owner's permission to test it, and I agree to the Terms";
export const CONSENT_MISSING = "Please tick the box to confirm you own this store or have the owner's permission to test it, and that you agree to the Terms.";
/**
 * One privacy line under the report's email form, covering the report email and the daily-checks tick-box.
 * Stored with each report email, waitlist sign-up and "not for me" answer.
 * privacy-v1 was the report-only line; waitlist-v1 the old separate waitlist card.
 */
export const PRIVACY_NOTICE_VERSION = 'privacy-v2';
export const PRIVACY_NOTICE =
  "We'll email you this report, and about daily checks if you tick the box. We store your email and IP address to prevent abuse. You can ask us to delete them at any time.";

/** Monitoring waitlist (Phase 0 validation): the tick-box wording, stored with each sign-up and "not for me" answer. */
export const WAITLIST_OFFER_VERSION = 'gbp19-month-first-free-v2';
export const WAITLIST_OFFER = 'Also check my store every day — £19/month, first month free';

export const LIMITS = {
  perDomain: { max: 1, windowMs: 24 * 60 * 60 * 1000 },
  perIp: { max: 5, windowMs: 24 * 60 * 60 * 1000 },
};

/**
 * "Who's behind this" on the landing page. Put the real photo at public/arnab.jpg (a square photo works best;
 * the file there now is a placeholder) and replace the LinkedIn placeholder below with the real profile address.
 */
export const FOUNDER = {
  name: 'Arnab',
  role: 'Test manager with 14 years in retail and banking QA',
  photo: '/arnab.jpg',
  linkedin: 'https://www.linkedin.com/in/REPLACE-ME',
};
