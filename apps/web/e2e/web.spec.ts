import { expect, test, type Page } from '@playwright/test';
import { startMockStore, type MockMode } from '@storecanary/scanner/mock-store';
import { jargonIn } from '@storecanary/scanner/view';

/** Every banned word in what the page shows (visible text only), with the line it is on. */
async function jargonOnPage(page: Page): Promise<string[]> {
  const text = await page.locator('body').innerText();
  return text.split('\n').flatMap((line) => jargonIn(line).map((w) => `${w}: ${line}`));
}

const stores: Record<string, { url: string; close: () => Promise<void> }> = {};
test.beforeAll(async () => {
  for (const mode of ['healthy', 'broken-add-to-cart', 'several-problems'] as MockMode[]) stores[mode] = await startMockStore(mode);
});
test.afterAll(async () => {
  await Promise.all(Object.values(stores).map((s) => s.close()));
});

async function startScan(page: Page, url: string) {
  await page.goto('/');
  await page.getByLabel("Your store's web address").fill(url);
  await page.getByLabel("I own this store or have the owner's permission to test it").check();
  await page.getByRole('button', { name: 'Scan my store' }).click();
  await page.waitForURL(/\/scan\/[\w-]+$/);
}

test('healthy store: live progress, then a report with no issues', async ({ page }) => {
  await startScan(page, stores.healthy.url);
  await expect(page.getByRole('heading', { name: /Checking 127\.0\.0\.1/ })).toBeVisible();
  const steps = page.getByRole('list', { name: 'Shopping journey' }).getByRole('listitem');
  await expect(steps).toHaveCount(7);
  // Steps turn from Waiting/Checking into results while we watch.
  await expect(steps.first().getByText('Pass')).toBeVisible({ timeout: 60_000 });
  await page.waitForURL(/\/r\/[\w-]+$/, { timeout: 120_000 });
  await expect(page.getByRole('img', { name: 'Score 100 out of 100' })).toBeVisible();
  await expect(page.locator('.good-news')).toHaveText(/No issues found/);
  await expect(page.getByRole('button', { name: 'Email me this report' })).toBeVisible();
  await expect(page.locator('.journey li')).toHaveCount(7);
  await expect(page.locator('.journey img').first()).toHaveJSProperty('complete', true);
});

test('broken add-to-cart: live progress shows the problem, later steps are not reached, the report shows the fix', async ({ page }) => {
  await startScan(page, stores['broken-add-to-cart'].url);
  const steps = page.getByRole('list', { name: 'Shopping journey' }).getByRole('listitem');
  await expect(steps.filter({ hasText: 'Add to cart' }).getByText('Problem')).toBeVisible({ timeout: 60_000 });
  await expect(steps.nth(4)).toContainText('Your store showed an error when we clicked Add to cart');
  expect(await jargonOnPage(page)).toEqual([]); // the progress page, with a problem on it
  await page.waitForURL(/\/r\/[\w-]+$/, { timeout: 120_000 });
  await expect(page.getByRole('heading', { name: '"Add to cart" does not work' })).toBeVisible();
  expect(await jargonOnPage(page)).toEqual([]); // the report page
  await expect(page.locator('.journey li').filter({ hasText: 'Checkout' }).getByText('Not reached')).toBeVisible();
  await expect(page.getByRole('img', { name: /Score \d+ out of 100/ })).toBeVisible();
});

test('several problems: the top fix is free, the rest needs an email; technical details never reach the page', async ({ page }) => {
  await startScan(page, stores['several-problems'].url);
  await page.waitForURL(/\/r\/[\w-]+$/, { timeout: 120_000 });
  await expect(page.getByRole('heading', { name: 'The most important fix' })).toBeVisible();
  await expect(page.locator('.finding')).toHaveCount(1);
  const html = await page.content();
  for (const secret of ['Technical details', 'AI navigation', 'internalNote', 'inputTokens', 'blockedRequests']) expect(html).not.toContain(secret);

  const gate = page.locator('.gate');
  await expect(gate.getByRole('heading', { name: /more fix(es)? in your full report/ })).toBeVisible();
  await expect(gate.getByText("We'll email you this report. We store your email and IP address to prevent abuse. You can ask us to delete them at any time.")).toBeVisible();
  const lockedCount = Number((await gate.getByRole('heading').textContent())!.match(/\d+/)![0]);

  await gate.getByPlaceholder('you@yourstore.com').fill('not an email');
  await gate.getByRole('button', { name: 'Show all fixes' }).click();
  await expect(gate.getByRole('alert')).toHaveText('Please enter a valid email address.');
  await gate.getByPlaceholder('you@yourstore.com').fill('owner@mockthreads.example');
  await gate.getByRole('button', { name: 'Show all fixes' }).click();
  await expect(page.getByRole('heading', { name: 'What to fix, most important first' })).toBeVisible();
  await expect(page.locator('.finding')).toHaveCount(lockedCount + 1);
  expect(await jargonOnPage(page)).toEqual([]); // every fix, unlocked

  // Monitoring waitlist, under the findings: join with an email address.
  const card = page.locator('.waitlist');
  await expect(card.getByRole('heading', { name: 'Want us to check this every day?' })).toBeVisible();
  await expect(card).toContainText("We'll alert you the moment customers can't buy.");
  await expect(card).toContainText('£19/month, first month free — join the early-access list');
  await card.getByPlaceholder('you@yourstore.com').fill('bad');
  await card.getByRole('button', { name: 'Join the list' }).click();
  await expect(card.getByRole('alert')).toHaveText('Please enter a valid email address.');
  await card.getByPlaceholder('you@yourstore.com').fill('owner@mockthreads.example');
  await card.getByRole('button', { name: 'Join the list' }).click();
  await expect(card.getByRole('heading', { name: "You're on the early-access list" })).toBeVisible();
  await page.reload();
  await expect(page.locator('.waitlist').getByRole('heading', { name: "You're on the early-access list" })).toBeVisible(); // remembered

  // A visitor without the cookie still sees the locked version.
  const fresh = await page.context().browser()!.newContext();
  const other = await fresh.newPage();
  await other.goto(page.url());
  await expect(other.getByRole('heading', { name: 'The most important fix' })).toBeVisible();

  // "Not for me" asks what would make it worth it (optional), and is stored apart from sign-ups.
  const card2 = other.locator('.waitlist');
  await card2.getByRole('button', { name: 'Not for me' }).click();
  await card2.getByLabel('What would make it worth it?').fill('A weekly check would be enough');
  await card2.getByRole('button', { name: 'Send' }).click();
  await expect(card2.getByRole('heading', { name: 'Thanks for telling us' })).toBeVisible();
  await fresh.close();
});

test('the form explains what is wrong: no consent, unsafe address', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel("Your store's web address").fill(stores.healthy.url);
  await page.getByRole('button', { name: 'Scan my store' }).click();
  await expect(page.locator('#form-error')).toContainText('Please tick the box');

  await page.getByLabel("Your store's web address").fill('http://169.254.169.254/latest/meta-data/');
  await page.getByLabel("I own this store or have the owner's permission to test it").check();
  await page.getByRole('button', { name: 'Scan my store' }).click();
  await expect(page.locator('#form-error')).toContainText("We can't test this address");
  expect(page.url()).not.toMatch(/\/scan\//);
});

test('the server refuses a scan without consent even if the page is bypassed', async ({ request }) => {
  const res = await request.post('/api/scans', { data: { url: stores.healthy.url } });
  expect(res.status()).toBe(400);
  expect((await res.json()).code).toBe('consent');
});

test('screenshots of a report only serve files the report lists', async ({ request }) => {
  const res = await request.get('/r/doesnotexist/shots/..%2F..%2F.env');
  expect(res.status()).toBe(404);
});
