import type { Page, Response } from 'playwright';

export interface ChallengeInfo {
  vendor: 'akamai' | 'cloudflare' | 'captcha' | 'shopify-bot-protection' | 'generic';
  /** Technical: what we detected (vendor, status). For Technical details. */
  reason: string;
  /** Owner-facing, plain English. */
  plain: string;
}

const PLAIN: Record<ChallengeInfo['vendor'], string> = {
  akamai: "Your store's security service (Akamai) turned our test shopper away",
  cloudflare: "Your store's security check (Cloudflare) stopped our test shopper",
  captcha: 'A "prove you\'re human" puzzle (CAPTCHA) stopped our test shopper',
  'shopify-bot-protection': "Shopify's bot protection stopped our test shopper",
  generic: 'Your store turned our test shopper away',
};
const found = (vendor: ChallengeInfo['vendor'], reason: string): ChallengeInfo => ({ vendor, reason, plain: PLAIN[vendor] });

/**
 * Detects bot-protection pages. We never try to solve or evade them:
 * a detected challenge ends the step as "blocked" and becomes a finding.
 */
export async function detectChallenge(page: Page, response?: Response | null): Promise<ChallengeInfo | null> {
  const status = response?.status();
  const headers = response ? await response.allHeaders().catch(() => ({} as Record<string, string>)) : {};
  const server = (headers['server'] ?? '').toLowerCase();

  const html = await page.content().catch(() => '');
  const title = (await page.title().catch(() => '')).toLowerCase();
  const text = html.toLowerCase();

  if (server.includes('akamaighost') && status === 403) {
    return found('akamai', 'Akamai returned 403 Access Denied');
  }
  if (/access denied/.test(title) && /reference\s*#/.test(text)) {
    return found('akamai', 'Akamai-style Access Denied page');
  }
  if (headers['cf-mitigated'] === 'challenge' || /just a moment/.test(title) || text.includes('/cdn-cgi/challenge-platform/')) {
    return found('cloudflare', 'Cloudflare challenge page');
  }

  const captchaFrame = await page
    .locator('iframe[src*="hcaptcha.com"], iframe[src*="recaptcha"], iframe[src*="challenges.cloudflare.com"], .h-captcha, .g-recaptcha, [data-sitekey]')
    .first()
    .isVisible({ timeout: 500 })
    .catch(() => false);
  if (captchaFrame) {
    return found('captcha', 'A CAPTCHA was shown');
  }

  if (page.url().includes('/challenge') && text.includes('shopify')) {
    return found('shopify-bot-protection', 'Shopify bot-protection challenge');
  }
  if (status === 403 || status === 429) {
    return found('generic', `Server refused the request (HTTP ${status})`);
  }
  return null;
}
