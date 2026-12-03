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
  /** The site's public address, for links in emails (the report button, the leave link, the privacy policy). */
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/+$/, ''),
};

/**
 * Email delivery. EMAIL_DRIVER picks the driver: "dev" (default) saves each email to data/outbox/ and, when
 * MAILPIT_SMTP is set (e.g. localhost:1025), also sends it to Mailpit; "resend" sends through Resend's API.
 */
export const emailEnv = () => ({
  driver: process.env.EMAIL_DRIVER || 'dev',
  from: process.env.EMAIL_FROM || 'StoreCanary <reports@storecanary.localhost>',
  replyTo: process.env.EMAIL_REPLY_TO || undefined,
  resendApiKey: process.env.RESEND_API_KEY || undefined,
  mailpitSmtp: process.env.MAILPIT_SMTP || undefined,
  /** Optional logo at the top of emails (a full https:// address). No other images are ever used. */
  logoUrl: process.env.EMAIL_LOGO_URL || undefined,
  outboxDir: path.join(config.dataDir, 'outbox'),
});

/** At most this many emails to one address, and from one visitor IP address, in any 24 hours. */
export const EMAIL_LIMITS = {
  perAddress: { max: 3, windowMs: 24 * 60 * 60 * 1000 },
  perIp: { max: 20, windowMs: 24 * 60 * 60 * 1000 },
};

/**
 * The brand and who runs the site, all from .env so a rename or a new company needs no code change (see
 * .env.example). Unset values are left out of the pages: the site never shows a placeholder like "[Operator]".
 */
export interface SiteInfo {
  /** BRAND_NAME: the product's name everywhere the site says it. */
  brandName: string;
  /** The site's public address (PUBLIC_BASE_URL), without a trailing slash. */
  baseUrl: string;
  /** LINKEDIN_URL: the founder's profile (https:// only). No button when unset. */
  linkedinUrl?: string;
  /** CONTACT_EMAIL: shown on /about as a mailto link. No "Get in touch" section when unset. */
  contactEmail?: string;
  /** The legal small print on /about. No line at all without OPERATOR_NAME. */
  operator: { name?: string; address?: string; companyNumber?: string; icoNumber?: string };
}

type Env = Record<string, string | undefined>;
const envValue = (env: Env, key: string) => env[key]?.trim() || undefined;

export function siteInfo(env: Env = process.env): SiteInfo {
  const linkedin = envValue(env, 'LINKEDIN_URL');
  const contact = envValue(env, 'CONTACT_EMAIL');
  return {
    brandName: envValue(env, 'BRAND_NAME') ?? 'StoreCanary',
    baseUrl: (envValue(env, 'PUBLIC_BASE_URL') ?? 'http://localhost:3000').replace(/\/+$/, ''),
    linkedinUrl: linkedin && /^https:\/\/[^\s"<>]+$/i.test(linkedin) ? linkedin : undefined,
    contactEmail: contact && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(contact) ? contact : undefined,
    operator: {
      name: envValue(env, 'OPERATOR_NAME'),
      address: envValue(env, 'OPERATOR_ADDRESS'),
      companyNumber: envValue(env, 'OPERATOR_COMPANY_NUMBER'),
      icoNumber: envValue(env, 'OPERATOR_ICO_NUMBER'),
    },
  };
}

/** What's missing for a live site; logged once at startup in production (instrumentation.ts). */
export function siteConfigWarnings(site: SiteInfo): string[] {
  const out: string[] = [];
  if (!site.operator.name) out.push('OPERATOR_NAME is not set: the "operated by" line on /about is hidden, and emails say "[Operator]".');
  if (!site.contactEmail) out.push('CONTACT_EMAIL is not set (or not an email address): /about has no "Get in touch" section.');
  if (!site.linkedinUrl) out.push('LINKEDIN_URL is not set (or not https://): the LinkedIn links are hidden.');
  return out;
}

export const BRAND_NAME = siteInfo().brandName;

/**
 * Who sends the emails, shown in every email's footer: OPERATOR_NAME in .env. Until it's set, emails say
 * "[Operator]" (and a production start logs a warning), so fill it in before sending real emails.
 */
export const OPERATOR = {
  name: siteInfo().operator.name ?? '[Operator]',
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
 * "Who's behind this" on the landing page and /about. Put the real photo at public/founder.jpg (a square photo
 * works best; the file there now is a placeholder). The LinkedIn address is LINKEDIN_URL in .env.
 */
export const FOUNDER = {
  name: 'Arnab',
  role: 'Test manager with 14 years in retail and banking QA',
  photo: '/founder.jpg',
  linkedin: siteInfo().linkedinUrl,
};
