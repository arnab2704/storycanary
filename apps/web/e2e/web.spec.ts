import { expect, test, type Page } from '@playwright/test';
import { startMockStore, type MockMode } from '@storecanary/scanner/mock-store';
import { jargonIn } from '@storecanary/scanner/view';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { FOUNDER, PRIVACY_NOTICE } from '../lib/config';
import { SqliteStore } from '../lib/store';

/** Page views so far, read from the test server's own database. */
function views() {
  const store = new SqliteStore(path.join(process.env.E2E_DATA_DIR!, 'storecanary.db'));
  try {
    return store.views();
  } finally {
    store.close();
  }
}

/** Every banned word in what the page shows (visible text only), with the line it is on. */
async function jargonOnPage(page: Page): Promise<string[]> {
  const text = await page.locator('body').innerText();
  return text.split('\n').flatMap((line) => jargonIn(line).map((w) => `${w}: ${line}`));
}

/** Emails the test server saved to its outbox (the dev driver), as { file, eml } for .eml files, oldest first. */
function outbox(kind?: string) {
  const dir = path.join(process.env.E2E_DATA_DIR!, 'outbox');
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.eml') && (!kind || f.includes(`-${kind}-`))).sort();
  } catch {
    // nothing sent yet
  }
  return files.map((file) => ({ file, eml: readFileSync(path.join(dir, file), 'utf8') }));
}

/** The decoded text/plain part of an .eml. */
const plainText = (eml: string) => {
  const part = eml.split('Content-Type: text/plain; charset=utf-8')[1];
  const body = part.split('\r\n\r\n')[1].split('\r\n--')[0];
  return Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8');
};

const stores: Record<string, { url: string; close: () => Promise<void> }> = {};
test.beforeAll(async () => {
  for (const mode of ['healthy', 'broken-add-to-cart', 'several-problems', 'small-screen-no-add-to-cart'] as MockMode[]) stores[mode] = await startMockStore(mode);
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
  await expect(page.locator('.devices-line')).toHaveText('We check on an Android phone, then on a desktop computer.');
  // Each step shows one result per device, turning from Waiting/Checking into results while we watch.
  await expect(steps.first().locator('.chip')).toHaveCount(2);
  await expect(steps.first().locator('.chip[data-device="mobile-chrome"]')).toHaveText('Android phone: Pass', { timeout: 60_000 });
  await expect(steps.first().locator('.chip[data-device="desktop-chrome"]')).toHaveText('Desktop computer: Pass', { timeout: 60_000 });
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '14');
  await page.waitForURL(/\/r\/[\w-]+$/, { timeout: 120_000 });
  await expect(page.getByRole('img', { name: 'Score 100 out of 100' })).toBeVisible();
  await expect(page.locator('.devices-note')).toHaveText(
    'We checked on an Android phone and a desktop computer. Daily checks add iPhone, iPad and Mac (Safari engine).',
  );
  // Both devices side by side for each step, each with its own screenshot.
  const home = page.locator('.journey li').first();
  await expect(home.locator('.device-result .device')).toHaveText(['Android phone', 'Desktop computer']);
  await expect(home.locator('.device-result .chip')).toHaveText(['Pass', 'Pass']);
  await expect(home.locator('img')).toHaveCount(2);
  const [left, right] = await home.locator('.device-result').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
  expect(right.left).toBeGreaterThan(left.left); // side by side, not stacked
  expect(Math.abs(right.top - left.top)).toBeLessThan(2);
  await expect(page.locator('.report-head .verdict')).toHaveText('Looking good');
  await expect(page.locator('.report-head .verdict')).toHaveClass(/good/);
  await expect(page.locator('.good-news')).toHaveText(/No issues found/);
  await expect(page.getByRole('button', { name: 'Email me this report' })).toBeVisible();
  await expect(page.locator('.journey li')).toHaveCount(7);
  await expect(page.locator('.journey img').first()).toHaveJSProperty('complete', true);
});

test('broken add-to-cart: live progress shows the problem, later steps are not reached, the report shows the fix', async ({ page }) => {
  await startScan(page, stores['broken-add-to-cart'].url);
  const steps = page.getByRole('list', { name: 'Shopping journey' }).getByRole('listitem');
  await expect(steps.filter({ hasText: 'Add to cart' }).getByText('Problem').first()).toBeVisible({ timeout: 60_000 });
  await expect(steps.nth(4)).toContainText('Your store showed an error when we clicked Add to cart');
  expect(await jargonOnPage(page)).toEqual([]); // the progress page, with a problem on it
  await page.waitForURL(/\/r\/[\w-]+$/, { timeout: 120_000 });
  await expect(page.getByRole('heading', { name: '"Add to cart" does not work' })).toBeVisible();
  await expect(page.locator('.report-head .verdict')).toHaveText("Urgent: customers can't buy");
  await expect(page.locator('.report-head .verdict')).toHaveClass(/bad/);
  await expect(page.locator('.finding .ev')).toHaveText('What we saw: Your store showed an error when we clicked Add to cart');
  await expect(page.locator('.journey li').filter({ hasText: 'Checkout' })).toContainText("We stopped here because Add to cart didn't work");
  expect(await jargonOnPage(page)).toEqual([]); // the report page
  await expect(page.locator('.journey li').filter({ hasText: 'Checkout' }).locator('.chip')).toHaveText(['Not reached', 'Not reached']);
  await expect(page.locator('.finding h3')).toHaveText('"Add to cart" does not work'); // on both devices, so no "only on"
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
  await expect(gate.getByText(PRIVACY_NOTICE)).toBeVisible();
  await expect(page.locator('#lead-email')).toHaveCount(1); // one email form on the page
  const daily = gate.getByRole('checkbox', { name: 'Also check my store every day — £19/month, first month free' });
  await expect(daily).not.toBeChecked();
  const lockedCount = Number((await gate.getByRole('heading').textContent())!.match(/\d+/)![0]);

  await gate.getByPlaceholder('you@yourstore.com').fill('not an email');
  await gate.getByRole('button', { name: 'Email me this report' }).click();
  await expect(gate.getByRole('alert')).toHaveText('Please enter a valid email address.');
  await gate.getByPlaceholder('you@yourstore.com').fill('owner@mockthreads.example');
  await daily.check();
  await gate.getByRole('button', { name: 'Email me this report' }).click();
  await expect(page.getByRole('heading', { name: 'What to fix, most important first' })).toBeVisible();
  await expect(page.locator('.finding')).toHaveCount(lockedCount + 1);
  await expect(page.locator('.good-news')).toHaveText(
    "We've emailed you a copy of this report. If it isn't there in a few minutes, check your spam folder. You're also on the early-access list for daily checks.",
  );
  await expect(page.locator('#lead-email')).toHaveCount(0);
  expect(await jargonOnPage(page)).toEqual([]); // every fix, unlocked

  // One email: the report (every fix, a button to the report) with the list confirmation and leave link inside it.
  const reportId = page.url().split('/r/')[1];
  const [report] = outbox('report').filter((m) => m.eml.includes('To: owner@mockthreads.example'));
  expect(report.eml).toMatch(/^Subject: =\?UTF-8\?B\?/m);
  const text = plainText(report.eml);
  expect(text).toMatch(/^Score: \d+\/100 — /m);
  expect(text).toContain(`See your full report: http://localhost:3100/r/${reportId}`);
  expect(text.match(/^\d+\. \[/gm)).toHaveLength(lockedCount + 1);
  expect(text).toContain("YOU'RE ON THE EARLY-ACCESS LIST FOR DAILY CHECKS");
  expect(outbox('waitlist-confirm')).toHaveLength(0); // no second email
  const leavePage = text.match(/click here to leave: (\S+)/)![1];
  const oneClick = report.eml.match(/^List-Unsubscribe: <(\S+)>/m)![1];
  expect(report.eml).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click');
  expect(oneClick).toBe(leavePage.replace('/leave/', '/api/leave/'));

  const db = <T,>(fn: (store: SqliteStore) => T): T => {
    const store = new SqliteStore(path.join(process.env.E2E_DATA_DIR!, 'storecanary.db'));
    try {
      return fn(store);
    } finally {
      store.close();
    }
  };
  const onList = () => db((s) => s.waitlist().filter((w) => w.email === 'owner@mockthreads.example').length);
  const stops = () => db((s) => s.stops('owner@mockthreads.example'));
  expect(onList()).toBe(1);

  // A GET alone never removes anyone: not the leave page, not the one-click address.
  const leaving = await page.context().newPage();
  await leaving.goto(leavePage);
  await expect(leaving.getByRole('heading', { name: 'Leave the daily-checks list?' })).toBeVisible();
  const get = await leaving.request.get(oneClick, { maxRedirects: 0 });
  expect(get.status()).toBe(303);
  expect(get.headers().location).toBe(leavePage);
  expect(onList()).toBe(1);
  expect(stops()).toEqual({ list: false, all: false });

  // "Leave the list" (a POST) removes them, and stops list emails only.
  await leaving.getByRole('button', { name: 'Leave the list' }).click();
  await expect(leaving.getByRole('heading', { name: "You've left the list" })).toBeVisible();
  expect(onList()).toBe(0);
  expect(stops()).toEqual({ list: true, all: false });

  // Mail apps' one-click unsubscribe (RFC 8058) is a POST too; doing it again changes nothing.
  const post = await leaving.request.post(oneClick, { form: { 'List-Unsubscribe': 'One-Click' } });
  expect(post.status()).toBe(200);
  expect(stops()).toEqual({ list: true, all: false });

  // "Stop all emails" on the same page blocks everything, reports included.
  await leaving.goto(leavePage);
  await leaving.getByRole('button', { name: 'Stop all emails from StoreCanary' }).click();
  await expect(leaving.getByRole('heading', { name: "We won't email you again" })).toBeVisible();
  expect(stops()).toEqual({ list: true, all: true });
  await leaving.close();

  // A visitor without the cookie still sees the locked version.
  const fresh = await page.context().browser()!.newContext();
  const other = await fresh.newPage();
  await other.goto(page.url());
  await expect(other.getByRole('heading', { name: 'The most important fix' })).toBeVisible();

  // "Not for me", under the box, asks what would make it worth it (optional).
  const gate2 = other.locator('.gate');
  await gate2.getByRole('button', { name: 'Not for me' }).click();
  await gate2.getByLabel('What would make it worth it?').fill('A weekly check would be enough');
  await gate2.getByRole('button', { name: 'Send' }).click();
  await expect(gate2.getByText('Thanks for telling us.')).toBeVisible();
  await expect(gate2.getByRole('checkbox')).toHaveCount(0);
  await expect(gate2.getByRole('button', { name: 'Email me this report' })).toBeVisible(); // the report email still works
  await other.reload();
  await expect(other.locator('.gate').getByText('Thanks for telling us.')).toBeVisible(); // remembered
  await fresh.close();
});

test('a report with nothing locked offers the same single form; views are counted once each', async ({ page }) => {
  const before = views();
  await startScan(page, stores.healthy.url);
  await page.waitForURL(/\/r\/[\w-]+$/, { timeout: 120_000 });
  await expect(page.locator('.report-head h1')).toBeVisible();
  // The landing page, then moving on from the progress page to the report.
  expect(views()).toEqual({ ...before, landing: before.landing + 1, report: before.report + 1 });
  const gate = page.locator('.gate');
  await expect(gate.getByRole('heading', { name: 'Get this report by email' })).toBeVisible();
  await expect(page.locator('#lead-email')).toHaveCount(1);
  await expect(gate.getByRole('checkbox', { name: /Also check my store every day/ })).not.toBeChecked();
  await gate.getByPlaceholder('you@yourstore.com').fill('shop@mockthreads.example');
  await gate.getByRole('button', { name: 'Email me this report' }).click();
  await expect(page.locator('.good-news').last()).toHaveText("We've emailed you a copy of this report. If it isn't there in a few minutes, check your spam folder."); // box left unticked
  expect(outbox('waitlist-confirm').filter((m) => m.eml.includes('To: shop@'))).toHaveLength(0);
  expect(views().report).toBe(before.report + 1); // the page refreshing itself after the email is not a new view
});

test('a GET alone never removes anyone from the list: only the buttons (POST) do', async ({ page, request }) => {
  const file = path.join(process.env.E2E_DATA_DIR!, 'storecanary.db');
  const db = <T,>(fn: (store: SqliteStore) => T): T => {
    const store = new SqliteStore(file);
    try {
      return fn(store);
    } finally {
      store.close();
    }
  };
  const email = 'get-check@mockthreads.example';
  const token = db((s) => {
    const now = Date.now();
    s.create({ id: 'getcheck01', storeUrl: 'https://get-check.example/', domain: 'get-check.example', device: 'mobile-chrome', createdAt: now, visitorIp: '203.0.113.1', consentAt: now, consentIp: '203.0.113.1', consentVersion: 'consent-v2' });
    const leaveToken = s.leaveToken(email, now);
    s.joinWaitlist({ scanId: 'getcheck01', email, noticeVersion: 'privacy-v2', offerVersion: 'test', createdAt: now, leaveToken });
    return leaveToken;
  });
  const onList = () => db((s) => s.onWaitlist(email));

  for (const url of [`/leave/${token}`, `/api/leave/${token}`]) {
    await page.goto(url); // the API address only sends the browser on to the leave page
    await expect(page).toHaveURL(new RegExp(`/leave/${token}$`));
    await expect(page.getByRole('heading', { name: 'Leave the daily-checks list?' })).toBeVisible();
    expect((await request.get(url, { maxRedirects: 0 })).status()).toBeLessThan(400);
    expect(onList()).toBe(true);
  }
  expect(db((s) => s.stops(email))).toEqual({ list: false, all: false });

  await page.getByRole('button', { name: 'Leave the list' }).click();
  await expect(page).toHaveURL(/\/left$/);
  expect(onList()).toBe(false);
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

test('legal pages: /privacy and /terms render content/*.md, and every page links to both in the footer', async ({ page }) => {
  for (const [path, heading] of [['/privacy', 'Privacy policy'], ['/terms', 'Terms of use']]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.locator('.legal')).toContainText('apps/web/content'); // the placeholder text from the file
  }
  for (const path of ['/', '/privacy', '/terms', '/r/doesnotexist', '/scan/doesnotexist']) {
    await page.goto(path);
    const footer = page.getByRole('navigation', { name: 'Footer' });
    await expect(footer.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/privacy');
    await expect(footer.getByRole('link', { name: 'Terms of use' })).toHaveAttribute('href', '/terms');
    await expect(footer.getByRole('link', { name: 'About' })).toHaveAttribute('href', '/about');
  }
});

test('About page: linked from the header, every section, structured data, and no placeholder small print', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'About' }).click();
  await expect(page).toHaveURL(/\/about$/);
  const title = 'About StoreCanary — a test shopper for small online stores';
  await expect(page).toHaveTitle(title);
  // As a search engine sees it (a fresh load): one title and one description. In-app navigation can leave the
  // landing page's description in place until a reload, which only the visitor's own tab ever sees.
  await page.goto('/about');
  await expect(page).toHaveTitle(title);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', title);

  await expect(page.getByRole('heading', { level: 1, name: 'We help small online stores make sure customers can buy.' })).toBeVisible();
  await expect(page.locator('.about-hero')).toContainText('StoreCanary gives every store owner a test shopper');
  await expect(page.getByRole('heading', { name: 'Why I built this' })).toBeVisible();
  const photo = page.getByRole('img', { name: 'Arnab, founder' });
  await expect(photo).toHaveAttribute('src', '/founder.jpg');
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByRole('link', { name: 'Connect on LinkedIn' })).toHaveAttribute('href', 'https://www.linkedin.com/in/storecanary-e2e');
  await expect(page.locator('.icon-list.values li')).toHaveCount(4);
  await expect(page.getByRole('link', { name: 'Read our privacy policy' })).toHaveAttribute('href', '/privacy');
  await expect(page.getByRole('link', { name: 'hello@storecanary.example' })).toHaveAttribute('href', 'mailto:hello@storecanary.example');
  await expect(page.getByText('We read every message.')).toBeVisible();

  // No OPERATOR_NAME in this test server's settings: the line is left out, never shown as "[Operator]".
  const text = await page.locator('body').innerText();
  expect(text).not.toContain('[Operator]');
  expect(text).not.toContain('operated by');
  expect(await jargonOnPage(page)).toEqual([]);

  const ld = page.locator('script[type="application/ld+json"]');
  await expect(ld).toHaveCount(1);
  expect(JSON.parse((await ld.textContent())!)).toEqual({
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'StoreCanary',
    url: 'http://localhost:3100/',
    logo: 'http://localhost:3100/logo.png',
    contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: 'hello@storecanary.example' },
    sameAs: ['https://www.linkedin.com/in/storecanary-e2e'],
  });
  const logo = await page.request.get('/logo.png');
  expect(logo.status()).toBe(200);
  expect(logo.headers()['content-type']).toBe('image/png');
});

test('the consent box says "and I agree to the Terms", linked to /terms', async ({ page }) => {
  await page.goto('/');
  const box = page.getByLabel("I own this store or have the owner's permission to test it, and I agree to the Terms");
  await expect(box).not.toBeChecked();
  await expect(page.locator('label.consent').getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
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

test('landing page: "See an example report" opens the fixed sample, which is never a new scan', async ({ page }) => {
  await page.goto('/');
  const before = views();
  await page.getByRole('link', { name: 'See an example report' }).click();
  await page.waitForURL(/\/example$/);
  await expect(page.locator('.example-note')).toContainText('This is an example report');
  await expect(page.getByRole('heading', { level: 1, name: 'mockthreads.example' })).toBeVisible();
  await expect(page.locator('.report-head .verdict')).toHaveText('Worth fixing');
  await expect(page.getByRole('heading', { name: 'What to fix, most important first' })).toBeVisible();
  await expect(page.locator('.finding')).toHaveCount(3); // every fix shown, no email needed
  await expect(page.locator('#lead-email')).toHaveCount(0);
  await expect(page.locator('.journey li')).toHaveCount(7);
  await expect(page.locator('.journey img').last()).toHaveJSProperty('complete', true);
  expect(await page.locator('.journey img').last().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect(await jargonOnPage(page)).toEqual([]);
  const html = await page.content();
  for (const secret of ['127.0.0.1', 'Technical details', 'JSON-LD', 'robots.txt']) expect(html).not.toContain(secret);
  expect(views().example).toBe(before.example + 1);
  expect((await page.request.get('/example/shots/..%2Freport.json')).status()).toBe(404);
});

test("landing page: who's behind this, with photo and LinkedIn link", async ({ page }) => {
  await page.goto('/');
  const who = page.locator('section.founder');
  await expect(who.getByRole('heading', { name: "Who's behind this" })).toBeVisible();
  await expect(who).toContainText(`I'm Arnab, a test manager with 14 years in retail and banking QA.`);
  await expect(who.getByRole('link', { name: 'Find me on LinkedIn' })).toHaveAttribute('href', FOUNDER.linkedin!) // LINKEDIN_URL from playwright.e2e.config.ts;
  const photo = who.getByRole('img', { name: 'Photo of Arnab' });
  await expect(photo).toHaveAttribute('src', '/founder.jpg');
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});

test('page views: a person counts, link previews and robots do not', async ({ page, request }) => {
  const before = views();
  await page.goto('/');
  await page.reload();
  await request.get('/', { headers: { 'user-agent': 'Googlebot/2.1' } });
  expect(views().landing).toBe(before.landing + 2);
  const cookies = await page.context().cookies();
  expect(cookies).toEqual([]); // counting sets no cookies
});

test('a problem on only one device: the report says which, and shows the other device working', async ({ page }) => {
  await startScan(page, stores['small-screen-no-add-to-cart'].url);
  await page.waitForURL(/\/r\/[\w-]+$/, { timeout: 120_000 });
  await expect(page.locator('.finding h3').first()).toHaveText('Shoppers cannot buy from your product page — only on Android phone');
  await expect(page.locator('.report-head .verdict')).toHaveText("Urgent: customers can't buy");
  // Match the step by its name only: later steps' notes mention "the product page" too.
  const stepNamed = (name: string) => page.locator('.journey li').filter({ has: page.locator('.top .name', { hasText: new RegExp(`${name}$`) }) });
  const product = stepNamed('Product page');
  await expect(product.locator('.device-result .chip')).toHaveText(['Problem', 'Pass']);
  await expect(stepNamed('Checkout').locator('.device-result .chip')).toHaveText(['Not reached', 'Pass']);
  expect(await jargonOnPage(page)).toEqual([]);
  expect(await page.locator('body').innerText()).not.toMatch(/real iphone|webkit/i);
});

test('landing lists: neutral 20px icons, centred on the first line of text; no green or red', async ({ page }) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    for (const [list, colour] of [['What we check', 'rgb(28, 31, 36)'], ['What we never do', 'rgb(93, 100, 112)']] as const) {
      const items = page.getByRole('region', { name: list }).getByRole('listitem');
      await expect(items).toHaveCount(4);
      for (const li of await items.all()) {
        const m = await li.evaluate((el) => {
          const svg = el.querySelector('svg')!;
          const text = el.querySelector('span')!;
          const range = document.createRange();
          range.selectNodeContents(text);
          const firstLine = range.getClientRects()[0];
          const icon = svg.getBoundingClientRect();
          return {
            w: icon.width, h: icon.height, hidden: svg.getAttribute('aria-hidden'), stroke: svg.getAttribute('stroke-width'),
            colour: getComputedStyle(svg).color, iconMid: icon.top + icon.height / 2, lineMid: firstLine.top + firstLine.height / 2,
            textLeft: text.getBoundingClientRect().left, iconRight: icon.right,
          };
        });
        expect(m).toMatchObject({ w: 20, h: 20, hidden: 'true', stroke: '1.75', colour });
        expect(Math.abs(m.iconMid - m.lineMid), `${list} at ${width}px`).toBeLessThanOrEqual(1.5);
        expect(m.textLeft - m.iconRight).toBeCloseTo(12, 0);
      }
    }
  }
});
