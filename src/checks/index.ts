import type { APIRequestContext } from 'playwright';
import type { ShopifyJourneyContext } from '../journey/shopify.js';
import type { CheckResult, Finding, StepResult } from '../types.js';
import { AI_AGENTS, isAllowed, parseRobots } from './robots.js';

export interface CheckInput {
  request: APIRequestContext;
  ctx: ShopifyJourneyContext;
  steps: StepResult[];
  blocked: boolean;
  /** lcpMs is the median of lcpSamplesMs (up to 3 home-page loads). */
  metrics: { lcpMs?: number; lcpSamplesMs?: number[]; pageWeightKb?: number };
  device: 'desktop' | 'mobile';
}

export interface CheckOutput {
  checks: CheckResult[];
  findings: Finding[];
}

/** Turns failed journey steps into owner-facing findings. */
export function findingsFromSteps(steps: StepResult[]): Finding[] {
  const plain: Record<string, { title: string; fix: string; severity: Finding['severity'] }> = {
    'Home page': { severity: 'critical', title: 'Your home page did not load for us', fix: 'Open your store in a private browser window. If it fails there too, contact Shopify support or your developer right away.' },
    'Find a product': { severity: 'high', title: 'We could not find any product to buy', fix: 'Make sure at least one product is published to the Online Store sales channel and linked from your home page.' },
    Search: { severity: 'medium', title: 'Search did not return products', fix: 'Shoppers who search and find nothing usually leave. Check the Search & Discovery app and make sure product titles contain the words people search for.' },
    'Product page': { severity: 'critical', title: 'Shoppers cannot buy from your product page', fix: 'The price or "Add to cart" button is missing or disabled. Check stock levels and your theme\'s product template.' },
    'Add to cart': { severity: 'critical', title: '"Add to cart" does not work', fix: 'Clicking "Add to cart" left the cart empty. This usually comes from a recently installed app or theme edit. Undo recent changes or contact your developer today.' },
    Cart: { severity: 'critical', title: 'The cart page is broken', fix: 'Shoppers cannot see their items or reach checkout from the cart. Check your cart template and any cart-related apps.' },
    Checkout: { severity: 'critical', title: 'Shoppers cannot reach checkout', fix: 'The checkout button did not open a working checkout. Check checkout settings, payment setup and any checkout apps.' },
  };
  return steps
    .filter((s) => s.status === 'fail')
    .map((s) => {
      const p = plain[s.name] ?? { severity: 'high' as const, title: `${s.name} failed`, fix: 'Check this page manually.' };
      return { id: `step-${s.name.toLowerCase().replace(/\s+/g, '-')}`, category: 'checkout' as const, severity: p.severity, title: p.title, fix: p.fix, evidence: `${s.name}: ${s.detail ?? ''}` };
    });
}

export async function runChecks(input: CheckInput): Promise<CheckOutput> {
  const checks: CheckResult[] = [];
  const findings: Finding[] = [];
  const { ctx } = input;

  // --- AI-agent readiness -------------------------------------------------
  checks.push({
    id: 'bot-wall',
    category: 'ai-readiness',
    label: 'No bot wall or CAPTCHA before checkout',
    status: input.blocked ? 'fail' : 'pass',
    detail: input.blocked ? input.steps.find((s) => s.status === 'blocked')?.detail : undefined,
  });
  if (input.blocked) {
    findings.push({
      id: 'bot-wall',
      category: 'ai-readiness',
      severity: 'high',
      title: 'Your bot protection blocked our test shopper',
      fix: 'AI shopping assistants such as ChatGPT and Gemini will likely be blocked too. If you want AI-driven sales, ask your security provider to allow trusted shopping agents. To keep monitoring, add StoreCanary to your allowlist.',
      evidence: input.steps.find((s) => s.status === 'blocked')?.detail,
    });
  }

  const robotsRes = await input.request.get(`${ctx.origin}/robots.txt`, { failOnStatusCode: false }).catch(() => null);
  if (robotsRes?.ok()) {
    const groups = parseRobots(await robotsRes.text());
    const productPath = ctx.productUrl ? new URL(ctx.productUrl).pathname : '/products/';
    const blockedAgents = AI_AGENTS.filter((a) => !isAllowed(groups, a.ua, productPath));
    checks.push({
      id: 'robots-ai',
      category: 'ai-readiness',
      label: 'robots.txt lets AI assistants read product pages',
      status: blockedAgents.length ? 'fail' : 'pass',
      detail: blockedAgents.length ? `Blocked: ${blockedAgents.map((a) => a.name).join(', ')}` : `All ${AI_AGENTS.length} AI agents allowed`,
    });
    if (blockedAgents.length) {
      findings.push({
        id: 'robots-ai',
        category: 'ai-readiness',
        severity: blockedAgents.length >= 3 ? 'high' : 'medium',
        title: `Your robots.txt blocks ${blockedAgents.length} AI shopping assistant(s)`,
        fix: `These assistants cannot read your product pages: ${blockedAgents.map((a) => a.name).join(', ')}. If you want them to recommend your products, edit robots.txt.liquid in your theme to allow them.`,
        evidence: `robots.txt rules for ${productPath}`,
      });
    }
  } else {
    checks.push({ id: 'robots-ai', category: 'ai-readiness', label: 'robots.txt lets AI assistants read product pages', status: 'skipped', detail: 'No robots.txt found' });
  }

  if (ctx.productHtml) {
    const product = extractProductJsonLd(ctx.productHtml);
    const offers = product ? ([] as any[]).concat(product.offers ?? [])[0] : undefined;
    const missing: string[] = [];
    if (!product) missing.push('Product structured data');
    else {
      if (!product.name) missing.push('name');
      if (!offers?.price && !offers?.lowPrice) missing.push('price');
      if (!offers?.priceCurrency) missing.push('currency');
      if (!offers?.availability) missing.push('availability');
      if (!product.gtin && !product.gtin13 && !product.gtin12 && !product.sku && !offers?.sku) missing.push('GTIN or SKU');
    }
    checks.push({
      id: 'jsonld',
      category: 'ai-readiness',
      label: 'Product data machines can read (name, price, currency, stock, GTIN/SKU)',
      status: missing.length ? 'fail' : 'pass',
      detail: missing.length ? `Missing: ${missing.join(', ')}` : 'Complete',
    });
    if (missing.length) {
      findings.push({
        id: 'jsonld',
        category: 'ai-readiness',
        severity: product ? 'medium' : 'high',
        title: product ? 'Your product data is incomplete for AI assistants' : 'AI assistants cannot read your product details',
        fix: product
          ? `Your product pages are missing: ${missing.join(', ')}. AI assistants compare these fields when they pick a shop. Most Shopify themes add them automatically; check your theme is up to date and that products have barcodes (GTIN) or SKUs.`
          : 'Your product pages have no structured product data, so AI assistants have to guess your price and stock. Update to a current Shopify theme or add Product structured data.',
        evidence: 'Product page JSON-LD',
      });
    }
  }

  // --- Speed and trust ----------------------------------------------------
  // lcpMs is already the median of the samples: a single slow load never creates a finding on its own.
  const lcp = input.metrics.lcpMs;
  if (lcp !== undefined) {
    const status = lcp > 2500 ? 'fail' : 'pass';
    const samples = input.metrics.lcpSamplesMs ?? [lcp];
    const loads = samples.length > 1 ? `median of ${samples.length} loads: ${samples.map((s) => `${(s / 1000).toFixed(1)}s`).join(', ')}` : '1 load';
    checks.push({ id: 'lcp', category: 'speed-trust', label: `Home page main content loads quickly (${input.device})`, status, detail: `${(lcp / 1000).toFixed(1)}s, ${loads} (good is under 2.5s)` });
    if (status === 'fail') {
      findings.push({
        id: 'lcp',
        category: 'speed-trust',
        severity: lcp > 4000 ? 'high' : 'medium',
        title: `Your home page takes ${(lcp / 1000).toFixed(1)}s to show its main content`,
        fix: 'Slow pages lose shoppers before they see a product. Compress your hero image, remove apps you no longer use, and avoid auto-playing videos at the top of the page.',
        evidence: `Time to show the main content of the home page (${loads})`,
      });
    }
  }

  if (input.metrics.pageWeightKb !== undefined && input.metrics.pageWeightKb > 5000) {
    findings.push({
      id: 'weight',
      category: 'speed-trust',
      severity: 'medium',
      title: `Your home page downloads ${(input.metrics.pageWeightKb / 1024).toFixed(1)} MB`,
      fix: 'That is heavy on mobile data. Resize large images and remove unused apps and scripts.',
      evidence: 'Total bytes downloaded on the home page',
    });
  }

  if (ctx.cartText !== undefined) {
    const showsCost = /(shipping|delivery)[^.\n]{0,40}(£|\$|€|free)/i.test(ctx.cartText) || /free (shipping|delivery)/i.test(ctx.cartText);
    checks.push({ id: 'shipping-early', category: 'speed-trust', label: 'Shipping cost shown before checkout', status: showsCost ? 'pass' : 'fail' });
    if (!showsCost) {
      findings.push({
        id: 'shipping-early',
        category: 'speed-trust',
        severity: 'low',
        title: 'Shipping cost only appears at checkout',
        fix: 'Surprise costs are a leading reason shoppers abandon their cart. Show shipping prices (or a free-shipping threshold) on the product or cart page.',
        evidence: 'Cart page text',
      });
    }
  }

  if (ctx.homeHtml) {
    // Only real links count: page scripts are full of the word "return".
    const links = [...ctx.homeHtml.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)].map(
      (m) => `${m[1]} ${m[2].replace(/<[^>]+>/g, ' ')}`.toLowerCase(),
    );
    const hasReturns = links.some((l) => /refund|return/.test(l));
    const hasContact = links.some((l) => /contact|mailto:|tel:/.test(l));
    checks.push({ id: 'trust-links', category: 'speed-trust', label: 'Returns policy and contact details linked from the home page', status: hasReturns && hasContact ? 'pass' : 'fail' });
    if (!hasReturns || !hasContact) {
      const missing = [!hasReturns && 'returns policy', !hasContact && 'contact details'].filter(Boolean).join(' and ');
      findings.push({
        id: 'trust-links',
        category: 'speed-trust',
        severity: 'low',
        title: `No ${missing} linked from your home page`,
        fix: `Shoppers and AI assistants look for ${missing} before trusting a new shop. Add links in your footer.`,
        evidence: 'Home page links',
      });
    }
  }

  if (ctx.consoleErrors.length) {
    checks.push({ id: 'console', category: 'speed-trust', label: 'No JavaScript errors during the journey', status: 'fail', detail: `${ctx.consoleErrors.length} error(s), first: ${ctx.consoleErrors[0].slice(0, 120)}` });
    findings.push({
      id: 'console',
      category: 'speed-trust',
      severity: 'low',
      title: `${ctx.consoleErrors.length} script error(s) while shopping`,
      fix: 'Errors like these often come from apps or theme edits and can break buttons on some devices. Share the details with your developer.',
      evidence: ctx.consoleErrors.slice(0, 3).join(' | '),
    });
  } else {
    checks.push({ id: 'console', category: 'speed-trust', label: 'No JavaScript errors during the journey', status: 'pass' });
  }

  return { checks, findings };
}

export function extractProductJsonLd(html: string): any | null {
  const blocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  for (const block of blocks) {
    let data: any;
    try {
      data = JSON.parse(block);
    } catch {
      continue;
    }
    const nodes = ([] as any[]).concat(data, data?.['@graph'] ?? []);
    const isType = (n: any, t: string) => n && ([] as string[]).concat(n['@type'] ?? []).includes(t);
    const product = nodes.find((n) => isType(n, 'Product'));
    if (product) return product;
    // Shopify themes now publish a ProductGroup; price, stock and GTIN live on each variant.
    const group = nodes.find((n) => isType(n, 'ProductGroup'));
    if (group) {
      const variant = ([] as any[]).concat(group.hasVariant ?? []).find((v) => isType(v, 'Product')) ?? {};
      return { ...variant, ...group, offers: group.offers ?? variant.offers };
    }
  }
  return null;
}
