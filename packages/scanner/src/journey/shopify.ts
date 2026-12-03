import type { Locator, Page } from 'playwright';
import { detectChallenge } from '../detect/challenge.js';
import { aiNote, type AiNavigator } from './ai-nav.js';
import { ElementNotFound, StepAbort, StepRunner, VariantRequired } from './runner.js';
import type { StoreGet } from './store-get.js';

/** Selectors that cover Shopify's Dawn theme and most Online Store 2.0 themes. */
export const SEL = {
  price: '[data-product-price], .price, .product__price, [class*="price"]',
  addToCart: 'form[action*="/cart/add"] [type="submit"], button[name="add"]',
  cartLine: '[data-cart-item], .cart-item, tr.cart__row, [id^="CartItem-"]',
  checkoutButton: 'button[name="checkout"], input[name="checkout"], a[href*="/checkout"]',
  checkoutContact: 'input[type="email"], input[name="email"], #email, input[autocomplete="email"]',
  productLink: 'a[href*="/products/"]',
};

/** Themes keep hidden copies of buttons (cart popups, quick-add modals), so only a visible match counts. */
const visible = (page: Page, selector: string) => page.locator(selector).filter({ visible: true }).first();
/** Waits up to `ms` for the locator to appear (Locator.isVisible does not wait). */
const shows = (loc: Locator, ms: number) => loc.waitFor({ state: 'visible', timeout: ms }).then(() => true, () => false);

/** Polls until the button is enabled (choosing an option usually enables it via script). */
async function enabledWithin(button: Locator, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    if (!(await button.isDisabled().catch(() => true))) return true;
  }
  return false;
}

export interface ShopifyJourneyContext {
  origin: string;
  productUrl?: string;
  productTitle?: string;
  searchTerm?: string;
  consoleErrors: string[];
  /** Fetches store URLs (product feed, /cart.js) through the scan's browser; see store-get.ts. */
  get: StoreGet;
  /** HTML of the product page, kept for AI-readiness checks. */
  productHtml?: string;
  cartText?: string;
  homeHtml?: string;
  /** Set when --ai-nav found the element; later steps click exactly this. */
  addToCartSelector?: string;
  checkoutSelector?: string;
}

export async function isShopify(page: Page): Promise<boolean> {
  return page
    .evaluate(() => Boolean((window as any).Shopify) || !!document.querySelector('link[href*="cdn.shopify.com"], script[src*="cdn.shopify.com"]'))
    .catch(() => false);
}

/**
 * home -> search -> product -> add to cart -> cart -> checkout.
 * Stops on the checkout page. It never types personal data or submits payment.
 */
export interface JourneyOptions {
  searchTerm?: string;
  ai?: AiNavigator;
  /** How long to wait for a price, button or link to appear (default 5000; tests use less). */
  elementTimeoutMs?: number;
}

export async function runShopifyJourney(page: Page, runner: StepRunner, ctx: ShopifyJourneyContext, opts: JourneyOptions = {}): Promise<void> {
  const { searchTerm, ai } = opts;
  const wait = opts.elementTimeoutMs ?? 5_000;
  // Quick look-ups (is there a product or collection link?) and the slower checkout page scale with it.
  const quickWait = Math.min(3_000, wait);
  const checkoutWait = wait * 2;

  await runner.run('Home page', async () => {
    await runner.goto(ctx.origin + '/');
    await page.waitForLoadState('load', { timeout: 15_000 }).catch(() => undefined);
    ctx.homeHtml = await page.content();
    return `Loaded "${await page.title()}"`;
  });

  await runner.run('Find a product', async () => {
    const res = await ctx.get(`${ctx.origin}/products.json?limit=10`).catch(() => null);
    if (res?.ok()) {
      const data = (await res.json().catch(() => null)) as { products?: Array<{ handle: string; title: string; variants?: Array<{ available?: boolean }> }> } | null;
      const product = data?.products?.find((p) => p.variants?.some((v) => v.available !== false)) ?? data?.products?.[0];
      if (product) {
        ctx.productUrl = `${ctx.origin}/products/${product.handle}`;
        ctx.productTitle = product.title;
      }
    }
    const linkOnPage = async () => {
      const href = await page.locator(SEL.productLink).first().getAttribute('href', { timeout: quickWait }).catch(() => null);
      if (href) ctx.productUrl = new URL(href, ctx.origin).toString();
    };
    if (!ctx.productUrl) await linkOnPage();
    if (!ctx.productUrl) {
      // Some home pages (e.g. Craft) link only to collections: open the first one, then the standard "all products" page.
      const collection = await page.locator('a[href*="/collections/"]').first().getAttribute('href', { timeout: quickWait }).catch(() => null);
      for (const path of [collection, '/collections/all']) {
        if (!path || ctx.productUrl) continue;
        const res = await runner.goto(new URL(path, ctx.origin).toString()).catch((err) => {
          if (err instanceof StepAbort && err.status === 'blocked') throw err; // a bot wall is never "no products"
          return null;
        });
        if (res) await linkOnPage();
      }
    }
    let note: string | undefined;
    if (!ctx.productUrl && ai) {
      // Ask from the home page, not from whichever fallback page we ended on.
      if (page.url() !== ctx.origin + '/') await runner.goto(ctx.origin + '/');
      const pick = await ai.resolve('Find a product', 'find-product');
      if (pick) {
        if (pick.kind === 'goto') await runner.goto(pick.url);
        else {
          const before = page.url();
          await Promise.all([page.waitForURL((u) => u.href !== before, { timeout: 10_000 }).catch(() => undefined), ai.click(pick)]);
          await page.waitForLoadState('domcontentloaded').catch(() => undefined);
        }
        if (/\/products\/[^/]+/.test(new URL(page.url()).pathname)) ctx.productUrl = page.url();
        else await linkOnPage();
        if (ctx.productUrl) {
          ai.used(pick);
          note = aiNote(pick);
        }
      }
    }
    if (!ctx.productUrl) throw new ElementNotFound('No product could be found from the catalogue, the home page or a collection page');
    const slug = new URL(ctx.productUrl).pathname.split('/').filter(Boolean).pop()?.replace(/[-_]+/g, ' ');
    return { detail: ctx.productTitle ? `Picked "${ctx.productTitle}"` : slug ? `Picked "${slug}"` : 'Picked a product', technical: ctx.productUrl, internalNote: note };
  });

  // Search is useful but not essential to buying, so a failure here does not stop the journey.
  await runner.run(
    'Search',
    async () => {
      // Without a catalogue title, fall back to a word from the product's web address (e.g. "flatware-set").
      const words = ctx.productTitle?.split(/\s+/) ?? new URL(ctx.productUrl!).pathname.split('/').pop()!.split('-');
      const term = searchTerm ?? words.find((w) => w.length > 3) ?? 'shirt';
      ctx.searchTerm = term;
      await runner.goto(`${ctx.origin}/search?q=${encodeURIComponent(term)}&type=product`);
      // Count products, not links: a theme often links each product twice (image and title).
      const hrefs = await page.locator(SEL.productLink).evaluateAll((as) => as.map((a) => new URL((a as HTMLAnchorElement).href).pathname));
      const hits = new Set(hrefs).size;
      if (hits === 0) throw new StepAbort('fail', `Searching for "${term}" found no products`);
      return { detail: `Searching for "${term}" found ${hits} product${hits === 1 ? '' : 's'}`, technical: `${hrefs.length} product links on the search page` };
    },
    false,
  );

  await runner.run('Product page', async () => {
    await runner.goto(ctx.productUrl!);
    ctx.productHtml = await page.content();
    const price = visible(page, SEL.price);
    if (!(await shows(price, wait))) throw new StepAbort('fail', 'No price is visible on the product page');
    const notes: string[] = [];
    let button = visible(page, SEL.addToCart);
    if (!(await shows(button, wait))) {
      const pick = await ai?.resolve('Product page', 'add-to-cart');
      if (pick?.kind !== 'click' || !(await shows(pick.locator, 2_000))) throw new ElementNotFound('No "Add to cart" button is visible');
      button = pick.locator;
      ctx.addToCartSelector = pick.css;
      ai!.used(pick);
      notes.push(aiNote(pick));
    }
    if (await button.isDisabled()) {
      // Often a size or colour must be chosen first. With --ai-nav, let Claude pick an available option.
      const pick = await ai?.resolve('Product page', 'select-option');
      if (pick?.kind === 'click') {
        await ai!.click(pick);
        if (await enabledWithin(button, 3_000)) {
          ai!.used(pick);
          notes.push(aiNote(pick));
        }
      }
      if (await button.isDisabled()) throw new VariantRequired('The "Add to cart" button can\'t be pressed (the product may be sold out, or a size or colour must be chosen first)');
    }
    // WebKit drops the space after Dawn's visually hidden "Regular price" label: "Regular price$465.00".
    const shown = (await price.innerText()).replace(/\s+/g, ' ').replace(/([a-z])([£$€¥])/gi, '$1 $2').trim().slice(0, 40);
    return { detail: `Price shown: ${shown}`, internalNote: notes.join('; ') || undefined };
  });

  await runner.run('Add to cart', async () => {
    const added = page.waitForResponse((r) => r.url().includes('/cart/add') && r.request().method() === 'POST', { timeout: 10_000 }).catch(() => null);
    await (ctx.addToCartSelector ? page.locator(ctx.addToCartSelector) : visible(page, SEL.addToCart)).click();
    const res = await added;
    // Themes either post via AJAX (200) or submit the form and redirect (302); only 4xx/5xx is a failure.
    if (res && res.status() >= 400) {
      throw new StepAbort('fail', 'Your store showed an error when we clicked Add to cart', `POST /cart/add returned HTTP ${res.status()}`);
    }
    await page.waitForLoadState('load', { timeout: 10_000 }).catch(() => undefined);
    const cart = await ctx.get(`${ctx.origin}/cart.js`).catch(() => null);
    const count = cart?.ok() ? ((await cart.json().catch(() => ({}))) as { item_count?: number }).item_count ?? 0 : 0;
    if (count < 1) throw new StepAbort('fail', 'We clicked "Add to cart" but the cart is still empty', cart ? `/cart.js item_count ${count}` : '/cart.js could not be read');
    return `The cart has ${count} item${count === 1 ? '' : 's'}`;
  });

  await runner.run('Cart', async () => {
    await runner.goto(`${ctx.origin}/cart`);
    if ((await page.locator(SEL.cartLine).count()) === 0) throw new StepAbort('fail', 'The cart page shows no items');
    ctx.cartText = await page.locator('body').innerText();
    if (!(await shows(visible(page, SEL.checkoutButton), wait))) {
      const pick = await ai?.resolve('Cart', 'checkout');
      if (pick?.kind !== 'click' || !(await shows(pick.locator, 2_000))) throw new ElementNotFound('No checkout button on the cart page');
      ctx.checkoutSelector = pick.css;
      ai!.used(pick);
      return { detail: 'Item listed, checkout button visible', internalNote: aiNote(pick) };
    }
    return 'Item listed, checkout button visible';
  });

  await runner.run('Checkout', async () => {
    const button = ctx.checkoutSelector ? page.locator(ctx.checkoutSelector) : visible(page, SEL.checkoutButton);
    await Promise.all([page.waitForURL(/\/checkouts?\b/, { timeout: 20_000 }), button.click()]);
    await page.waitForLoadState('domcontentloaded');
    const challenge = await detectChallenge(page);
    if (challenge) throw new StepAbort('blocked', challenge.reason);
    if (!(await shows(visible(page, SEL.checkoutContact), checkoutWait))) {
      throw new StepAbort('fail', 'The checkout page opened, but the form for contact details did not appear');
    }
    const hasPayment = /payment/i.test(await page.locator('body').innerText());
    // Stop here. We never enter personal details or submit payment on a live store.
    return hasPayment ? 'Checkout loaded with payment section; stopped before entering any details' : 'Checkout loaded; stopped before entering any details';
  });
}
