import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, devices, webkit, type Browser, type BrowserContextOptions, type Page } from 'playwright';
import { detectChallenge } from './detect/challenge.js';
import { median } from './metrics.js';
import { findingsFromSteps, runChecks } from './checks/index.js';
import { isShopify, runShopifyJourney, type ShopifyJourneyContext } from './journey/shopify.js';
import { AiNavigator, claudePlanner } from './journey/ai-nav.js';
import { StepRunner } from './journey/runner.js';
import { browserGet } from './journey/store-get.js';
import { BrowserGuard } from './guard/browser-guard.js';
import { UnsafeUrlError } from './guard/url-guard.js';
import { renderHtml } from './report/html.js';
import { mergeRuns } from './report/merge.js';
import { score, sortFindings } from './report/score.js';
import { writeSummary } from './report/summary.js';
import { DEVICES, toDeviceId, type DeviceId } from './devices.js';
import { USER_AGENT_SUFFIX, type AiNavEntry, type DeviceRun, type ScanFacts, type ScanOptions, type ScanResult } from './types.js';

/** Wait after the load event before reading Largest Contentful Paint. */
const LCP_SETTLE_MS = 1_000;

/** The devices a scan covers, in order: `devices`, else `device`, else mobile-chrome. */
export function scanDevices(opts: Pick<ScanOptions, 'device' | 'devices'>): DeviceId[] {
  if (opts.devices?.length) return [...new Set(opts.devices)];
  return [toDeviceId(opts.device ?? 'mobile-chrome') ?? 'mobile-chrome'];
}

/**
 * Scans the store on each device, one after another (never in parallel), and writes one report.
 * Speed: `lcpSamples` (default 3) home-page loads on the first device, 1 on each of the others.
 */
export async function scan(opts: ScanOptions): Promise<ScanResult> {
  const started = Date.now();
  const origin = new URL(opts.storeUrl).origin;
  const ids = scanDevices(opts);
  // The guard pins the store's address with Chromium-only switches; WebKit cannot take them yet.
  if (opts.urlGuard && ids.some((d) => DEVICES[d].engine !== 'chromium')) {
    throw new Error(`Guarded scans run on Chromium devices only, not ${ids.filter((d) => DEVICES[d].engine !== 'chromium').join(', ')}`);
  }
  // Safety first: refuse an unsafe store address before any browser starts, then route all browser traffic
  // through the guard (see guard/browser-guard.ts).
  const guard = opts.urlGuard ? await BrowserGuard.start(opts.urlGuard, await opts.urlGuard.check(opts.storeUrl)) : undefined;
  try {
    await mkdir(opts.outDir, { recursive: true });
    const runs: DeviceScan[] = [];
    for (const [i, id] of ids.entries()) {
      runs.push(await scanDevice(opts, { id, origin, guard, lcpSamples: i === 0 ? (opts.lcpSamples ?? 3) : 1, shotPrefix: ids.length > 1 ? `${id}-` : '' }));
    }
    return await writeReport(opts, started, runs, guard);
  } finally {
    await guard?.close();
  }
}

interface DeviceScan {
  run: DeviceRun;
  platform: ScanResult['platform'];
  ai?: AiNavEntry[];
}

interface DeviceSetup {
  id: DeviceId;
  origin: string;
  guard: BrowserGuard | undefined;
  lcpSamples: number;
  shotPrefix: string;
}

async function scanDevice(opts: ScanOptions, d: DeviceSetup): Promise<DeviceScan> {
  const profile = DEVICES[d.id];
  const engine = profile.engine === 'webkit' ? webkit : chromium;
  const launch = () => engine.launch({ headless: opts.headless, ...d.guard?.launchOptions() });
  const browser = await launch();
  try {
    return await journey(opts, d, browser, launch);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

async function journey(opts: ScanOptions, d: DeviceSetup, browser: Browser, launch: () => Promise<Browser>): Promise<DeviceScan> {
  const { origin, guard } = d;
  const started = Date.now();
  const profile = DEVICES[d.id];
  const base: BrowserContextOptions = { ...(profile.descriptor ? devices[profile.descriptor] : {}), ...profile.overrides };
  delete (base as { defaultBrowserType?: string }).defaultBrowserType;
  const defaultUa = base.userAgent ?? (await browser.newPage().then(async (p) => { const ua = await p.evaluate(() => navigator.userAgent); await p.close(); return ua; }));
  /** Every browser context identifies itself the same way and records Largest Contentful Paint. */
  const newContext = async (b: Browser = browser) => {
    const c = await b.newContext({
      ...base,
      // Honest identification: a real browser UA plus our bot token, so stores can allowlist us.
      userAgent: `${defaultUa} ${USER_AGENT_SUFFIX}`,
      extraHTTPHeaders: opts.allowlistToken ? { 'X-StoreCanary-Token': opts.allowlistToken } : undefined,
      locale: 'en-GB',
    });
    c.setDefaultTimeout(15_000);
    guard?.watch(c);
    await c.addInitScript(() => {
      (window as any).__lcp = 0;
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) (window as any).__lcp = e.startTime;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
      } catch {}
    });
    return c;
  };
  /** LCP of the page's current load, after letting it settle. 0 when unavailable. */
  const readLcp = async (p: Page) => {
    await p.waitForTimeout(LCP_SETTLE_MS);
    return Math.round(await p.evaluate(() => (window as any).__lcp as number).catch(() => 0));
  };
  const context = await newContext();

  const page = await context.newPage();
  const ctx: ShopifyJourneyContext = { origin, consoleErrors: [], get: browserGet(context) };
  page.on('console', (m) => {
    // "Failed to load resource" is the browser echoing an HTTP status we already handle; not a script bug.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) ctx.consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => ctx.consoleErrors.push(e.message));

  let homeBytes = 0;
  let measuringHome = true;
  page.on('requestfinished', async (req) => {
    if (!measuringHome) return;
    const sizes = await req.sizes().catch(() => null);
    if (sizes) homeBytes += sizes.responseBodySize + sizes.responseHeadersSize;
  });

  const metrics: ScanResult['metrics'] = {};
  const lcpSamples: number[] = [];
  let platform: ScanResult['platform'] = 'unknown';

  // Measure the home page and detect the platform as soon as the first step finishes.
  const onProgress = opts.onProgress && ((e: Parameters<NonNullable<ScanOptions['onProgress']>>[0]) => opts.onProgress!({ ...e, device: d.id }));
  const runner = new StepRunner(page, opts.outDir, async (name, ok) => {
    if (name !== 'Home page') return;
    measuringHome = false;
    metrics.pageWeightKb = Math.round(homeBytes / 1024);
    if (!ok) return;
    const lcp = await readLcp(page);
    if (lcp > 0) lcpSamples.push(lcp);
    if (await isShopify(page)) platform = 'shopify';
  }, onProgress, d.shotPrefix);

  // Claude-assisted navigation: opt-in, and only ever sent when an API key (or a test planner) exists.
  const ai = opts.aiNav ? new AiNavigator(page, origin, opts.aiPlanner ?? (process.env.ANTHROPIC_API_KEY ? claudePlanner() : undefined)) : undefined;

  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Scan exceeded its ${opts.timeoutMs / 1000}s time budget`)), opts.timeoutMs);
  });
  try {
    await Promise.race([runShopifyJourney(page, runner, ctx, { searchTerm: opts.searchTerm, ai, elementTimeoutMs: opts.elementTimeoutMs }), deadline, ...(guard ? [guard.stopped] : [])]);
  } catch (err) {
    if (err instanceof UnsafeUrlError) throw err; // the store sent us somewhere we don't go: no report

    runner.steps.push({
      name: 'Scan', status: 'fail', durationMs: Date.now() - started,
      detail: /time budget/.test((err as Error).message) ? 'Our check ran out of time before it reached checkout' : 'Our check stopped before it reached checkout',
      technical: (err as Error).message,
    });
  } finally {
    clearTimeout(timer);
  }

  // LCP varies a lot from load to load, so take more samples and use the median. Each extra load gets its
  // own browser: a fresh context alone still shares the browser's DNS and open connections, which made
  // later samples look faster than a real first visit. Extra loads run after the journey so they never
  // touch the cart, and are skipped if the home page failed or was blocked, or the time budget is nearly used.
  const wanted = d.lcpSamples;
  if (lcpSamples.length && runner.stepPassed('Home page')) {
    while (lcpSamples.length < wanted && Date.now() - started < opts.timeoutMs - 25_000) {
      const coldBrowser = await launch();
      const c = await newContext(coldBrowser);
      try {
        const p = await c.newPage();
        const res = await p.goto(origin + '/', { waitUntil: 'load', timeout: 10_000 });
        if (!res?.ok() || (await detectChallenge(p, res))) break;
        const lcp = await readLcp(p);
        if (lcp > 0) lcpSamples.push(lcp);
        else break;
      } catch {
        break; // a slow or failed extra load just means fewer samples
      } finally {
        await coldBrowser.close();
      }
    }
  }
  if (lcpSamples.length) {
    metrics.lcpMs = median(lcpSamples);
    metrics.lcpSamplesMs = lcpSamples;
  }

  guard?.throwIfStopped();
  const { checks, findings: checkFindings } = await runChecks({ ctx, steps: runner.steps, blocked: runner.blocked, metrics, device: d.id });
  guard?.throwIfStopped();
  await browser.close();

  const findings = sortFindings([...findingsFromSteps(runner.steps), ...checkFindings]);
  return {
    run: { device: d.id, durationMs: Date.now() - started, steps: runner.steps, checks, findings, metrics, score: score(findings), blocked: runner.blocked },
    platform,
    ...(ai ? { ai: ai.entries } : {}),
  };
}

/** One report for all devices: combined results, one summary, report.json and report.html. */
async function writeReport(opts: ScanOptions, started: number, scans: DeviceScan[], guard: BrowserGuard | undefined): Promise<ScanResult> {
  const runs = scans.map((x) => x.run);
  const first = runs[0];
  const combined = runs.length > 1 ? mergeRuns(runs) : first;
  const aiEntries = scans.flatMap((x) => x.ai ?? []);
  const partial: ScanFacts = {
    storeUrl: opts.storeUrl,
    platform: scans.find((x) => x.platform !== 'unknown')?.platform ?? 'unknown',
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    device: first.device,
    ...(runs.length > 1 ? { devices: runs } : {}),
    steps: combined.steps,
    checks: combined.checks,
    findings: combined.findings,
    metrics: first.metrics,
    ...(opts.aiNav ? { aiNavigation: aiEntries } : {}),
    score: combined.score,
    blocked: combined.blocked,
    ...(guard ? { blockedRequests: guard.blocked } : {}),
  };
  const { usage: summaryUsage, ...summary } = await writeSummary(partial, { noAi: opts.noAi, client: opts.summaryClient });

  // Spend guard: every Claude request this scan made (summary + --ai-nav). A failed request counts as a call.
  const sent = aiEntries.filter((e) => e.call !== undefined);
  const usage: ScanResult['usage'] = {
    calls: summaryUsage.calls + sent.length,
    inputTokens: summaryUsage.inputTokens + sent.reduce((n, e) => n + (e.inputTokens ?? 0), 0),
    outputTokens: summaryUsage.outputTokens + sent.reduce((n, e) => n + (e.outputTokens ?? 0), 0),
  };
  const result: ScanResult = { ...partial, ...summary, usage };

  await writeFile(`${opts.outDir}/report.json`, JSON.stringify(result, null, 2));
  await writeFile(`${opts.outDir}/report.html`, renderHtml(result));
  return result;
}
