import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { UnsafeUrlError, UrlGuard } from '../src/guard/url-guard.js';
import { scan } from '../src/scan.js';
import type { ScanOptions, ScanProgress } from '../src/types.js';
import { startMockStore, type MockMode } from './mock-store/server.js';

/** DEV_ALLOW_LOCAL: the mock store on 127.0.0.1 is allowed, every other internal address is not. Fake DNS only. */
const devGuard = (names: Record<string, string[]> = {}) =>
  new UrlGuard({
    allowLocal: true,
    lookup: async (h) => {
      if (names[h]) return names[h];
      throw new Error('ENOTFOUND');
    },
  });

const opts = (storeUrl: string, extra: Partial<ScanOptions> = {}): ScanOptions => ({
  storeUrl, outDir: test.info().outputPath('report'), device: 'mobile', timeoutMs: 90_000, headless: true, noAi: true, elementTimeoutMs: 1_000, lcpSamples: 1, ...extra,
});

async function withStore<T>(mode: MockMode, fn: (url: string) => Promise<T>): Promise<T> {
  const store = await startMockStore(mode);
  try {
    return await fn(store.url);
  } finally {
    await store.close();
  }
}

test('a redirect chain that ends at the cloud metadata address stops the scan as unsafe', async () => {
  const err = await withStore('redirect-internal', (url) => scan(opts(url, { urlGuard: devGuard() })).catch((e) => e));
  expect(err).toBeInstanceOf(UnsafeUrlError);
  expect(err.reason).toBe('private-address');
  expect(err.url).toContain('169.254.169.254');
});

test('no request ever reaches an internal server, even through a redirect (control: it is reachable)', async () => {
  let hits = 0;
  const internal = createServer((_, res) => {
    hits++;
    res.end('secret');
  });
  await new Promise<void>((r) => internal.listen(0, '::1', r));
  const internalUrl = `http://[::1]:${(internal.address() as AddressInfo).port}/secret`;
  const store = createServer((_, res) => {
    res.writeHead(302, { location: internalUrl });
    res.end();
  });
  await new Promise<void>((r) => store.listen(0, '127.0.0.1', r));
  try {
    expect(await (await fetch(internalUrl)).text()).toBe('secret'); // the internal server really is reachable
    hits = 0;
    const err = await scan(opts(`http://127.0.0.1:${(store.address() as AddressInfo).port}/`, { urlGuard: devGuard() })).catch((e) => e);
    expect(err).toBeInstanceOf(UnsafeUrlError);
    expect(hits).toBe(0);
  } finally {
    store.closeAllConnections();
    internal.closeAllConnections();
    await new Promise((r) => store.close(r));
    await new Promise((r) => internal.close(r));
  }
});

test("the scanner's own requests (the product feed) are guarded too, including their redirects", async () => {
  const err = await withStore('feed-redirect-internal', (url) => scan(opts(url, { urlGuard: devGuard() })).catch((e) => e));
  expect(err).toBeInstanceOf(UnsafeUrlError);
  expect(err.url).toContain('10.0.0.1');
});

test('a private address that is not the store (an image) is just not loaded: the scan carries on and passes', async () => {
  const r = await withStore('private-image', (url) => scan(opts(url, { urlGuard: devGuard() })));
  expect(r.steps.map((s) => s.status)).toEqual(Array(7).fill('pass'));
  expect(r.blockedRequests).toEqual([expect.objectContaining({ url: 'http://10.0.0.1/pixel.png', reason: 'private-address' })]);
});

test('the browser is pinned to the address the guard approved (it never looks the store up itself)', async () => {
  // "shop.test" exists only in the guard's fake DNS. The scan can only work if Chromium uses the pinned address,
  // for the journey, the product feed and cart checks, and the extra speed-test browser.
  const r = await withStore('healthy', (url) => {
    const port = new URL(url).port;
    return scan(opts(`http://shop.test:${port}/`, { urlGuard: devGuard({ 'shop.test': ['127.0.0.1'] }), lcpSamples: 2 }));
  });
  expect(r.steps.map((s) => s.status)).toEqual(Array(7).fill('pass'));
  expect(r.metrics.lcpSamplesMs).toHaveLength(2);
  expect(r.blockedRequests ?? []).toEqual([]);
});

test('an unsafe store address is refused before a browser is started', async () => {
  const err = await scan(opts('http://10.0.0.1/', { urlGuard: devGuard() })).catch((e) => e);
  expect(err).toBeInstanceOf(UnsafeUrlError);
});

test('progress: every step reports "running" and then its result, in journey order', async () => {
  const events: ScanProgress[] = [];
  const r = await withStore('broken-add-to-cart', (url) => scan(opts(url, { onProgress: (e) => events.push(e) })));
  const names = r.steps.map((s) => s.name);
  expect(events.filter((e) => e.status !== 'running').map((e) => e.step)).toEqual(names);
  expect(events.filter((e) => e.status !== 'running').map((e) => e.status)).toEqual(r.steps.map((s) => s.status));
  // Each step that ran said "running" first; skipped steps never ran.
  for (const s of r.steps.filter((x) => x.status !== 'skipped')) {
    const i = events.findIndex((e) => e.step === s.name && e.status === 'running');
    const j = events.findIndex((e) => e.step === s.name && e.status === s.status);
    expect(i, s.name).toBeGreaterThanOrEqual(0);
    expect(i).toBeLessThan(j);
  }
  expect(events.find((e) => e.step === 'Add to cart' && e.status === 'fail')?.detail).toBeTruthy();
});
