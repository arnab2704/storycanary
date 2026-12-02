import type { ShopifyJourneyContext } from '../journey/shopify.js';
import type { CheckResult, Finding, StepResult } from '../types.js';
import { AI_AGENTS, isAllowed, parseRobots } from './robots.js';

const ROBOTS_LABEL = 'AI assistants are allowed to read your product pages';

export interface CheckInput {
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
      return {
        id: `step-${s.name.toLowerCase().replace(/\s+/g, '-')}`, category: 'checkout' as const, severity: p.severity, title: p.title, fix: p.fix,
        evidence: `${s.name}: ${s.detail ?? ''}`,
        ...(s.technical ? { technical: s.technical } : {}),
      };
    });
}

export async function runChecks(input: CheckInput): Promise<CheckOutput> {
  const checks: CheckResult[] = [];
  const findings: Finding[] = [];
  const { ctx } = input;

  // --- AI-agent readiness -------------------------------------------------
  const blockedStep = input.steps.find((s) => s.status === 'blocked');
  checks.push({
    id: 'bot-wall',
    category: 'ai-readiness',
    label: 'No security check or "prove you\'re human" puzzle before checkout',
    status: input.blocked ? 'fail' : 'pass',
    detail: input.blocked ? blockedStep?.detail : undefined,
    ...(input.blocked && blockedStep?.technical ? { technical: blockedStep.technical } : {}),
  });
  if (input.blocked) {
    findings.push({
      id: 'bot-wall',
      category: 'ai-readiness',
      severity: 'high',
      title: 'Your bot protection blocked our test shopper',
      fix: 'AI shopping assistants such as ChatGPT and Gemini will likely be blocked too. If you want sales from AI assistants, ask your security provider to allow trusted shopping assistants. To keep checking your store, add StoreCanary to your allowlist.',
      evidence: blockedStep ? `${blockedStep.name}: ${blockedStep.detail}` : undefined,
      ...(blockedStep?.technical ? { technical: blockedStep.technical } : {}),
    });
  }

  const robotsRes = await ctx.get(`${ctx.origin}/robots.txt`).catch(() => null);
  if (robotsRes?.ok()) {
    const groups = parseRobots(await robotsRes.text());
    const productPath = ctx.productUrl ? new URL(ctx.productUrl).pathname : '/products/';
    const blockedAgents = AI_AGENTS.filter((a) => !isAllowed(groups, a.ua, productPath));
    const names = blockedAgents.map((a) => a.name).join(', ');
    const technical = `robots.txt rules for ${productPath}${blockedAgents.length ? `: disallowed for ${blockedAgents.map((a) => a.ua).join(', ')} (Shopify: edit robots.txt.liquid)` : ''}`;
    checks.push({
      id: 'robots-ai',
      category: 'ai-readiness',
      label: ROBOTS_LABEL,
      status: blockedAgents.length ? 'fail' : 'pass',
      detail: blockedAgents.length ? `Not allowed: ${names}` : `All ${AI_AGENTS.length} AI assistants we check are allowed`,
      technical,
    });
    if (blockedAgents.length) {
      const n = blockedAgents.length;
      findings.push({
        id: 'robots-ai',
        category: 'ai-readiness',
        severity: n >= 3 ? 'high' : 'medium',
        title: `Your store tells ${n} AI shopping assistant${n === 1 ? '' : 's'} not to read your products`,
        fix: `${n === 1 ? 'This assistant is' : 'These assistants are'} not allowed to read your product pages: ${names}. If you want them to recommend your products, ask your developer or theme provider to allow these assistants.`,
        evidence: "Your store's instructions for AI assistants, checked for your product pages",
        technical,
      });
    }
  } else {
    checks.push({
      id: 'robots-ai', category: 'ai-readiness', label: ROBOTS_LABEL, status: 'skipped',
      detail: "Your store doesn't publish instructions for AI assistants, so we couldn't check this",
      technical: robotsRes ? `robots.txt returned HTTP ${robotsRes.status()}` : 'robots.txt could not be fetched',
    });
  }

  if (ctx.productHtml) {
    const product = extractProductJsonLd(ctx.productHtml);
    const offers = product ? ([] as any[]).concat(product.offers ?? [])[0] : undefined;
    // [owner wording, technical field name]
    const missing: [string, string][] = [];
    if (product) {
      if (!product.name) missing.push(['name', 'name']);
      if (!offers?.price && !offers?.lowPrice) missing.push(['price', 'offers.price']);
      if (!offers?.priceCurrency) missing.push(['currency', 'offers.priceCurrency']);
      if (!offers?.availability) missing.push(['stock', 'offers.availability']);
      if (!product.gtin && !product.gtin13 && !product.gtin12 && !product.sku && !offers?.sku) missing.push(['barcode or product code', 'gtin/sku']);
    }
    const ok = product && !missing.length;
    const owner = missing.map((m) => m[0]).join(', ');
    const technical = product ? `Product JSON-LD${missing.length ? `, missing: ${missing.map((m) => m[1]).join(', ')}` : ' complete'}` : 'No Product JSON-LD on the product page';
    checks.push({
      id: 'jsonld',
      category: 'ai-readiness',
      label: 'Your product details are readable by AI assistants (name, price, stock, barcode)',
      status: ok ? 'pass' : 'fail',
      detail: ok ? 'All there' : product ? `Missing: ${owner}` : 'None of your product details are readable',
      technical,
    });
    if (!ok) {
      findings.push({
        id: 'jsonld',
        category: 'ai-readiness',
        severity: product ? 'medium' : 'high',
        title: product ? 'Some product details are missing for AI assistants' : 'AI assistants cannot read your product details',
        fix: product
          ? `Your product pages are missing: ${owner}. AI assistants compare these details when they pick a shop. Most Shopify themes add them automatically, so check your theme is up to date and that your products have barcodes or product codes.`
          : 'AI assistants have to guess your price and stock, because your product pages don\'t list them in a form they can read. Update to a current Shopify theme, or ask your developer to add product details for AI assistants.',
        evidence: 'Checked on your product page',
        technical,
      });
    }
  }

  // --- Speed and trust ----------------------------------------------------
  // lcpMs is already the median of the samples: a single slow load never creates a finding on its own.
  const lcp = input.metrics.lcpMs;
  if (lcp !== undefined) {
    const status = lcp > 2500 ? 'fail' : 'pass';
    const samples = input.metrics.lcpSamplesMs ?? [lcp];
    const secs = (lcp / 1000).toFixed(1);
    const technical = `LCP ${secs}s, ${samples.length > 1 ? `median of ${samples.length} loads: ${samples.map((s) => `${(s / 1000).toFixed(1)}s`).join(', ')}` : '1 load'} (${input.device})`;
    const timed = samples.length > 1 ? `We loaded your home page ${samples.length} times and used the middle result` : 'We loaded your home page once';
    const device = input.device === 'mobile' ? 'on a phone' : 'on a computer';
    checks.push({ id: 'lcp', category: 'speed-trust', label: `Your home page shows its main content quickly (${device})`, status, detail: `Loads in ${secs} seconds (good is under 2.5)`, technical });
    if (status === 'fail') {
      findings.push({
        id: 'lcp',
        category: 'speed-trust',
        severity: lcp > 4000 ? 'high' : 'medium',
        title: `Your home page takes ${secs} seconds to show its main content`,
        fix: 'Slow pages lose shoppers before they see a product. Compress the large image at the top of your home page, remove apps you no longer use, and avoid videos that play by themselves at the top of the page.',
        evidence: `${timed}. Good is under 2.5 seconds.`,
        technical,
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

  const CONSOLE_LABEL = 'No hidden page errors while shopping';
  const nErr = ctx.consoleErrors.length;
  if (nErr) {
    const errors = `${nErr} hidden page error${nErr === 1 ? '' : 's'}`;
    const technical = `JavaScript console errors: ${ctx.consoleErrors.slice(0, 3).map((e) => e.slice(0, 200)).join(' | ')}`;
    checks.push({ id: 'console', category: 'speed-trust', label: CONSOLE_LABEL, status: 'fail', detail: `We saw ${errors}`, technical });
    findings.push({
      id: 'console',
      category: 'speed-trust',
      severity: 'low',
      title: `${errors} while shopping`,
      fix: 'Shoppers don\'t see these errors, but they often come from apps or theme edits and can break buttons on some devices. Ask your developer to look into them.',
      evidence: 'Seen while our test shopper went from your home page to checkout',
      technical,
    });
  } else {
    checks.push({ id: 'console', category: 'speed-trust', label: CONSOLE_LABEL, status: 'pass' });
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
