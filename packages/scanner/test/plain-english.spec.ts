/**
 * Everything a store owner reads (summary, journey steps, checks, findings) must be plain English.
 * Technical wording belongs in the `technical` fields, which only the developer section shows.
 */
import { expect, test } from '@playwright/test';
import { UrlGuard } from '../src/guard/url-guard.js';
import { JARGON, jargonIn, ownerReport, ownerText } from '../src/report/view.js';
import { renderHtml } from '../src/report/html.js';
import { scan } from '../src/scan.js';
import type { ScanResult } from '../src/types.js';
import { MOCK_MODES, startMockStore, type MockMode } from './mock-store/server.js';

/** These stop the scan as unsafe, so there is no report to read. */
const UNSAFE: MockMode[] = ['redirect-internal', 'feed-redirect-internal'];

async function scanMode(mode: MockMode): Promise<ScanResult> {
  const store = await startMockStore(mode);
  try {
    return await scan({
      storeUrl: store.url, outDir: test.info().outputPath('report'), device: 'mobile', timeoutMs: 90_000, headless: true,
      noAi: true, elementTimeoutMs: 1_000, lcpSamples: 3, urlGuard: new UrlGuard({ allowLocal: true }),
    });
  } finally {
    await store.close();
  }
}

test('the jargon check itself catches every banned word', () => {
  for (const s of ['HTTP 500', 'robots.txt', 'JSON-LD', 'products.json', 'JavaScript errors', 'GTIN', 'LCP', 'median of 3', 'a selector', 'link(s)']) {
    expect(jargonIn(s), s).not.toEqual([]);
  }
  expect(jargonIn('Your store showed an error when we clicked Add to cart')).toEqual([]);
  expect(JARGON.length).toBeGreaterThanOrEqual(9);
});

for (const mode of MOCK_MODES.filter((m) => !UNSAFE.includes(m))) {
  test(`owner-facing text is plain English: ${mode}`, async () => {
    const r = await scanMode(mode);
    const texts = ownerText(ownerReport(r, { unlocked: true }));
    expect(texts.length).toBeGreaterThan(5);
    const bad = texts.flatMap((t) => jargonIn(t).map((w) => `${w}: ${t}`));
    expect(bad).toEqual([]);
  });
}

test('the rewrites read as intended, and the technical detail is kept for developers', async () => {
  const broken = await scanMode('broken-add-to-cart');
  const add = broken.steps.find((s) => s.name === 'Add to cart')!;
  expect(add.detail).toBe('Your store showed an error when we clicked Add to cart');
  expect(add.technical).toMatch(/HTTP 500/);
  const search = broken.steps.find((s) => s.name === 'Search')!;
  expect(search.detail).toMatch(/found 1 product$/);
  expect(renderHtml(broken)).toContain('HTTP 500'); // in Technical details

  const several = await scanMode('several-problems');
  const label = (id: string) => several.checks.find((c) => c.id === id)!;
  expect(label('robots-ai').label).toBe('AI assistants are allowed to read your product pages');
  expect(label('jsonld').label).toBe('Your product details are readable by AI assistants (name, price, stock, barcode)');
  expect(label('console').label).toBe('No hidden page errors while shopping');
  expect(label('lcp').detail).toMatch(/^Loads in \d+\.\d seconds \(good is under 2\.5\)$/);
  expect(label('lcp').technical).toMatch(/median of 3 loads/);
  const robots = several.findings.find((f) => f.id === 'robots-ai')!;
  expect(robots.fix).toContain('ask your developer or theme provider to allow these assistants');
  expect(robots.technical).toMatch(/robots\.txt/);

  // Steps after a problem say why we stopped; findings' "What we saw" has no "<step name>:" prefix.
  expect(broken.steps.find((s) => s.name === 'Cart')!.detail).toBe("We stopped here because Add to cart didn't work");
  expect(broken.findings[0].evidence).toBe('Your store showed an error when we clicked Add to cart');
  for (const f of [...broken.findings, ...several.findings]) expect(f.evidence ?? '').not.toMatch(/^(Home page|Find a product|Search|Product page|Add to cart|Cart|Checkout):/);

  // The technical fields never reach an owner page.
  const json = JSON.stringify(ownerReport(several, { unlocked: true }));
  expect(json).not.toContain('technical');
});

test('after bot protection stops us, later steps say so without blaming the store', async () => {
  const r = await scanMode('akamai');
  expect(r.steps.find((s) => s.name === 'Find a product')!.detail).toBe("We stopped here because your store's security check stopped us");
  expect(r.findings.find((f) => f.id === 'bot-wall')!.evidence).not.toMatch(/^Home page:/);
});
