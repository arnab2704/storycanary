import type { Page, Response } from 'playwright';

export interface ChallengeInfo {
  vendor: 'akamai' | 'cloudflare' | 'captcha' | 'shopify-bot-protection' | 'generic';
  reason: string;
}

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
    return { vendor: 'akamai', reason: 'Akamai returned 403 Access Denied' };
  }
  if (/access denied/.test(title) && /reference\s*#/.test(text)) {
    return { vendor: 'akamai', reason: 'Akamai-style Access Denied page' };
  }
  if (headers['cf-mitigated'] === 'challenge' || /just a moment/.test(title) || text.includes('/cdn-cgi/challenge-platform/')) {
    return { vendor: 'cloudflare', reason: 'Cloudflare challenge page' };
  }

  const captchaFrame = await page
    .locator('iframe[src*="hcaptcha.com"], iframe[src*="recaptcha"], iframe[src*="challenges.cloudflare.com"], .h-captcha, .g-recaptcha, [data-sitekey]')
    .first()
    .isVisible({ timeout: 500 })
    .catch(() => false);
  if (captchaFrame) {
    return { vendor: 'captcha', reason: 'A CAPTCHA was shown' };
  }

  if (page.url().includes('/challenge') && text.includes('shopify')) {
    return { vendor: 'shopify-bot-protection', reason: 'Shopify bot-protection challenge' };
  }
  if (status === 403 || status === 429) {
    return { vendor: 'generic', reason: `Server refused the request (HTTP ${status})` };
  }
  return null;
}
