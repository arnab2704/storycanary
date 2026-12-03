/**
 * npm run screenshots — the four pages on a phone and a computer, written to reports/web-screenshots/.
 * Tagged @screenshots so `npm test` skips it. Scans local mock stores only.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { startMockStore, type MockMode } from '@storecanary/scanner/mock-store';

const OUT = fileURLToPath(new URL('../../../reports/web-screenshots/', import.meta.url));
const SIZES = {
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 },
} as const;

const stores: Record<string, { url: string; close: () => Promise<void> }> = {};
test.beforeAll(async () => {
  for (const mode of ['broken-add-to-cart', 'several-problems'] as MockMode[]) stores[mode] = await startMockStore(mode);
});
test.afterAll(async () => {
  await Promise.all(Object.values(stores).map((s) => s.close()));
});

async function scan(page: Page, url: string) {
  await page.getByLabel("Your store's web address").fill(url);
  await page.getByLabel("I own this store or have the owner's permission to test it").check();
  await page.getByRole('button', { name: 'Scan my store' }).click();
  await page.waitForURL(/\/scan\//);
}

for (const [size, opts] of Object.entries(SIZES)) {
  test(`@screenshots ${size}`, async ({ browser, baseURL }: { browser: Browser; baseURL?: string }) => {
    test.setTimeout(300_000);
    const ctx = await browser.newContext({ ...opts, baseURL });
    const page = await ctx.newPage();

    // 1. Landing page
    await page.goto('/');
    await page.getByLabel("Your store's web address").fill(stores['broken-add-to-cart'].url);
    await page.getByLabel("I own this store or have the owner's permission to test it").check();
    await page.screenshot({ path: `${OUT}/1-landing-${size}.png`, fullPage: true });

    // 2. Scan in progress: some steps done, one running, the rest waiting
    await page.getByRole('button', { name: 'Scan my store' }).click();
    await page.waitForURL(/\/scan\//);
    const steps = page.getByRole('list', { name: 'Shopping journey' }).getByRole('listitem');
    await expect(steps.nth(1).getByText('Pass')).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: `${OUT}/2-progress-${size}.png`, fullPage: true });

    // 3. Report (broken add-to-cart)
    await page.waitForURL(/\/r\//, { timeout: 120_000 });
    await page.locator('.journey img').last().scrollIntoViewIfNeeded();
    await page.waitForFunction(() => [...document.images].every((i) => i.complete));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${OUT}/3-report-${size}.png`, fullPage: true });

    // 4. Email capture: a store with several problems, so the full fix list is locked
    await page.goto('/');
    await scan(page, stores['several-problems'].url);
    await page.waitForURL(/\/r\//, { timeout: 120_000 });
    for (const img of await page.locator('.journey img').all()) await img.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => [...document.images].every((i) => i.complete));
    await page.evaluate(() => {
      const el = document.querySelector('#fix');
      if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 16);
    });
    await page.screenshot({ path: `${OUT}/4-email-capture-${size}.png` });

    await page.goto('/example');
    for (const img of await page.locator('.journey img').all()) await img.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => [...document.images].every((i) => i.complete));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${OUT}/5-example-report-${size}.png`, fullPage: true });
    await ctx.close();
  });
}

// The About page on its own (no scan needed): npm run screenshots -- --grep "@screenshots about"
for (const [size, opts] of Object.entries(SIZES)) {
  test(`@screenshots about ${size}`, async ({ browser, baseURL }: { browser: Browser; baseURL?: string }) => {
    const ctx = await browser.newContext({ ...opts, baseURL });
    const page = await ctx.newPage();
    await page.goto('/about');
    await expect(page.getByRole('img', { name: 'Arnab, founder' })).toBeVisible();
    await page.screenshot({ path: `${OUT}/about-${size}.png`, fullPage: true });
    await ctx.close();
  });
}
