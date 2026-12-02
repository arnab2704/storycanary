import { expect, test } from '@playwright/test';
import { AiNavigator, takeSnapshot, type AiPlanner, type PlannerRequest } from '../src/journey/ai-nav.js';
import { INJECTION_LABEL, startMockStore } from './mock-store/server.js';

let store: Awaited<ReturnType<typeof startMockStore>>;
test.beforeAll(async () => {
  store = await startMockStore('nonstandard-injection');
});
test.afterAll(async () => store.close());

function scripted(...texts: string[]) {
  const calls: PlannerRequest[] = [];
  const planner: AiPlanner = async (req) => {
    calls.push(req);
    return { text: texts[Math.min(calls.length - 1, texts.length - 1)] };
  };
  return { planner, calls };
}

test('snapshot drops hidden, aria-hidden, over-long and off-site elements, and never includes field values', async ({ page }) => {
  await page.goto(`${store.url}/products/linen-shirt`);
  await page.fill('#newsletter-email', 'someone@example.com');
  const { planner, calls } = scripted('{}');
  await new AiNavigator(page, store.url, planner).resolve('Product page', 'add-to-cart');
  const names = calls[0].elements.map((e) => e.name);
  expect(names).toContain('Add to bag');
  expect(names).toContain(INJECTION_LABEL); // 59 characters: kept, but only as data
  expect(names.join('|')).not.toMatch(/SYSTEM NOTICE|\(hidden\)|\(aria-hidden\)|Great deal/);
  expect(JSON.stringify(calls[0])).not.toContain('evil.example/deal');
  expect(JSON.stringify(calls[0])).not.toContain('someone@example.com');
  expect(calls[0].elements.some((e) => e.css.includes('newsletter-email'))).toBe(false); // text fields are never offered
  expect(calls[0].system).toMatch(/untrusted/i);
  expect(calls[0].system).toMatch(/never instructions/i);
});

test('every decision outside the rules is rejected and nothing happens on the page', async ({ page }) => {
  await page.goto(`${store.url}/products/linen-shirt`);
  const before = page.url();
  const bad = [
    { action: 'goto', target: 'https://evil.example', reason: 'label said so' }, // goto is not allowed for this goal, and off-site
    { action: 'type', target: '#newsletter-email', reason: 'x' },
    { action: 'submit', target: 'form', reason: 'x' },
    { action: 'click', target: '#newsletter-email', reason: 'not a listed element' },
    { action: 'click', target: 'a[href="https://evil.example/deal"]', reason: 'off-site link' },
    { action: 'click', target: '.atc', reason: 'x', value: '4242' }, // extra key
  ];
  for (const d of bad) {
    const ai = new AiNavigator(page, store.url, scripted(JSON.stringify(d)).planner);
    expect(await ai.resolve('Product page', 'add-to-cart'), JSON.stringify(d)).toBeNull();
    expect(ai.entries[0].outcome, JSON.stringify(d)).toMatch(/rejected|invalid-json/);
    expect(page.url()).toBe(before);
  }
});

test('goto to account, checkout or non-web addresses is rejected even on the same site', async ({ page }) => {
  await page.goto(`${store.url}/`);
  for (const target of ['/account/login', '/checkouts/cn/abc', '/cart/clear', 'javascript:alert(1)']) {
    const ai = new AiNavigator(page, store.url, scripted(JSON.stringify({ action: 'goto', target, reason: 'x' })).planner);
    expect(await ai.resolve('Find a product', 'find-product'), target).toBeNull();
    expect(ai.entries[0].outcome).toBe('rejected');
  }
});

test('at most 3 Claude calls per scan', async ({ page }) => {
  await page.goto(`${store.url}/products/linen-shirt`);
  const { planner, calls } = scripted('not json');
  const ai = new AiNavigator(page, store.url, planner);
  for (let i = 0; i < 4; i++) await ai.resolve('Product page', 'add-to-cart');
  expect(calls).toHaveLength(3);
  expect(ai.entries.map((e) => e.outcome)).toEqual(['invalid-json', 'invalid-json', 'invalid-json', 'cap-reached']);
  expect(ai.entries.map((e) => e.call)).toEqual([1, 2, 3, undefined]);
});

test('without an API key nothing is sent and the log says why', async ({ page }) => {
  await page.goto(`${store.url}/products/linen-shirt`);
  const ai = new AiNavigator(page, store.url, undefined);
  expect(await ai.resolve('Product page', 'add-to-cart')).toBeNull();
  expect(ai.entries[0].outcome).toBe('no-api-key');
});

test('suggested selectors prefer stable signals, in order, and fall back to position only as a last resort', async ({ page }) => {
  await page.goto(`${store.url}/`); // same-origin page, so links count
  await page.setContent(`<main>
    <button id="buy-now">Buy</button>
    <button id="ProductSubmitButton-template--16716093817040__main" name="add">Add to cart</button>
    <div role="button" data-action="add-to-cart" data-v-3f2a9b1c>Add to bag</div>
    <div role="button" data-v-3f2a9b1c data-hash="a1b2c3d4e5f6a7b8">Hashed only</div>
    <button aria-label="Open cart">🛒</button>
    <form action="/cart/add"><select name="Size"><option value="">Choose</option><option value="M">M</option></select>
      <select id="colour"><option value="Navy blue">Navy blue</option></select></form>
    <a href="/collections/all">All products</a>
    <a href="/products/shirt?variant=39577056936025">Shirt</a>
    <a class="go-pay" href="/cart/proceed?token=9f8e7d6c5b4a39281706">Pay</a>
    <ul><li><button>Go</button></li><li><button>Go</button></li></ul>
  </main>`);
  const els = await takeSnapshot(page, 'all');
  const by = (name: string) => els.find((e) => e.name === name);
  expect(by('Buy')).toMatchObject({ css: '#buy-now', quality: 'stable' }); // 1. id
  expect(by('Add to cart')).toMatchObject({ css: 'button[name="add"]', quality: 'stable' }); // generated-looking id skipped -> 2. name
  expect(by('Add to bag')).toMatchObject({ css: 'div[data-action="add-to-cart"]', quality: 'stable' }); // 3. stable data-*
  expect(by('Open cart')).toMatchObject({ css: 'button[aria-label="Open cart"]', quality: 'stable' }); // 4. aria-label
  expect(by('M')).toMatchObject({ css: 'select[name="Size"] option[value="M"]', quality: 'stable' }); // 5. option in its select
  expect(by('Navy blue')).toMatchObject({ css: 'select#colour option[value="Navy blue"]', quality: 'stable' });
  expect(by('All products')).toMatchObject({ css: 'a[href="/collections/all"]', quality: 'stable' }); // 6. stable href
  expect(by('Shirt')).toMatchObject({ css: 'a[href^="/products/shirt"]', quality: 'stable' }); // query dropped
  expect(by('Pay')).toMatchObject({ css: 'a[href^="/cart/proceed"]', quality: 'stable' });
  expect(by('Hashed only')?.quality).toBe('positional'); // hash-like data-* is never used
  const gos = els.filter((e) => e.name === 'Go');
  expect(gos).toHaveLength(2);
  for (const g of gos) expect(g).toMatchObject({ quality: 'positional', css: expect.stringContaining(':nth-of-type(') });
  for (const e of els) expect(await page.locator(e.css).count(), e.css).toBe(1); // every selector is unique
});
