/**
 * Device profiles: --devices runs them one after another into one report. WebKit profiles are named
 * "(Safari engine)" for owners, never a "real" device. Mock stores only.
 */
import { expect, test } from '@playwright/test';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { andList, DEVICE_IDS, DEVICES, deviceLabel, parseDevices, type DeviceId } from '../src/devices.js';
import { UrlGuard } from '../src/guard/url-guard.js';
import { mergeRuns, onlyOn } from '../src/report/merge.js';
import { jargonIn, ownerReport, ownerText } from '../src/report/view.js';
import { scan } from '../src/scan.js';
import type { DeviceRun, Finding, StepResult } from '../src/types.js';
import { startMockStore, type MockMode } from './mock-store/server.js';

test.describe.configure({ mode: 'serial' });

const out = () => mkdtempSync(path.join(tmpdir(), 'storecanary-devices-'));
const run = (mode: MockMode, devices: DeviceId[], extra: { lcpSamples?: number } = {}) =>
  startMockStore(mode, 0).then(async (store) => {
    try {
      const dir = out();
      return { dir, result: await scan({ storeUrl: store.url, outDir: dir, devices, timeoutMs: 60_000, headless: true, noAi: true, lcpSamples: extra.lcpSamples ?? 1 }) };
    } finally {
      await store.close();
    }
  });

test.describe('profiles and names', () => {
  test('five profiles; WebKit ones are called "(Safari engine)" for owners', () => {
    expect(DEVICE_IDS).toEqual(['mobile-chrome', 'desktop-chrome', 'iphone-safari', 'ipad-safari', 'desktop-safari']);
    expect(DEVICE_IDS.map((d) => DEVICES[d].label)).toEqual(['Android phone', 'Desktop computer', 'iPhone (Safari engine)', 'iPad (Safari engine)', 'Mac (Safari engine)']);
    for (const d of DEVICE_IDS) {
      expect(DEVICES[d].engine).toBe(d.endsWith('safari') ? 'webkit' : 'chromium');
      expect(jargonIn(DEVICES[d].label)).toEqual([]);
    }
    expect(jargonIn('Tested on a real iPhone')).toEqual(['real iPhone']);
    expect(jargonIn('WebKit')).toEqual(['WebKit']);
  });

  test('--devices parsing: order kept, repeats dropped, old names accepted, unknown names refused', () => {
    expect(parseDevices('iphone-safari, mobile-chrome,iphone-safari')).toEqual(['iphone-safari', 'mobile-chrome']);
    expect(parseDevices('mobile,desktop')).toEqual(['mobile-chrome', 'desktop-chrome']);
    expect(() => parseDevices('android-firefox')).toThrow(/Unknown device "android-firefox"/);
    expect(() => parseDevices(' , ')).toThrow(/No devices/);
    expect(deviceLabel('mobile')).toBe('Android phone'); // reports saved before profiles existed
    expect(andList(['A', 'B', 'C'])).toBe('A, B and C');
  });
});

test.describe('combining devices', () => {
  const step = (name: string, status: StepResult['status'], detail = name): StepResult => ({ name, status, durationMs: 1, detail });
  const atc: Finding = { id: 'step-add-to-cart', category: 'checkout', severity: 'critical', title: '"Add to cart" does not work', fix: 'Fix it.' };
  const robots: Finding = { id: 'robots', category: 'ai-readiness', severity: 'high', title: 'AI assistants are blocked', fix: 'Allow them.' };
  const deviceRun = (device: DeviceId, steps: StepResult[], findings: Finding[]): DeviceRun => ({ device, durationMs: 1, steps, checks: [], findings, metrics: {}, score: 0, blocked: false });

  test('a step takes the worse result; a finding on some devices says which; the score is the worse one', () => {
    const phone = deviceRun('mobile-chrome', [step('Home page', 'pass'), step('Add to cart', 'fail', 'Button hidden'), step('Checkout', 'skipped')], [atc, robots]);
    const computer = deviceRun('desktop-chrome', [step('Home page', 'pass'), step('Add to cart', 'pass'), step('Checkout', 'pass')], [robots]);
    const m = mergeRuns([phone, computer]);
    expect(m.steps.map((s) => `${s.name}:${s.status}`)).toEqual(['Home page:pass', 'Add to cart:fail', 'Checkout:skipped']);
    expect(m.steps[1].detail).toBe('Button hidden');
    expect(m.findings.map((f) => f.title)).toEqual(['"Add to cart" does not work — only on Android phone', 'AI assistants are blocked']);
    expect(m.findings.map((f) => f.devices)).toEqual([['mobile-chrome'], ['mobile-chrome', 'desktop-chrome']]);
    expect(m.score).toBe(40); // the phone can't buy, so the combined score is capped like the phone's
  });

  test('seen on most devices: it names the one that was fine instead of listing the rest', () => {
    const all: DeviceId[] = [...DEVICE_IDS];
    expect(onlyOn(['mobile-chrome', 'desktop-chrome', 'iphone-safari', 'ipad-safari'], all)).toBe('on every device except Mac (Safari engine)');
    expect(onlyOn(['iphone-safari', 'ipad-safari'], all)).toBe('only on iPhone (Safari engine) and iPad (Safari engine)');
    expect(onlyOn(['mobile-chrome'], ['mobile-chrome', 'desktop-chrome'])).toBe('only on Android phone'); // two devices: always "only on"
    const m = mergeRuns(all.map((d) => deviceRun(d, [step('Home page', 'pass')], d === 'desktop-safari' ? [] : [robots])));
    expect(m.findings[0].title).toBe('AI assistants are blocked — on every device except Mac (Safari engine)');
  });

  test('bot protection on one device stays "blocked", never a failure', () => {
    const a = deviceRun('mobile-chrome', [step('Home page', 'blocked')], []);
    const b = deviceRun('desktop-chrome', [step('Home page', 'pass')], []);
    const m = mergeRuns([{ ...a, blocked: true }, b]);
    expect(m.steps[0].status).toBe('blocked');
    expect(m.blocked).toBe(true);
  });

  test('a check failing on some devices says which', () => {
    const c = (status: 'pass' | 'fail') => ({ id: 'trust-links', category: 'speed-trust' as const, label: 'Returns policy linked', status, ...(status === 'fail' ? { detail: 'No returns link' } : {}) });
    const m = mergeRuns([
      { ...deviceRun('iphone-safari', [], []), checks: [c('fail')] },
      { ...deviceRun('desktop-safari', [], []), checks: [c('pass')] },
    ]);
    expect(m.checks).toEqual([{ ...c('fail'), detail: 'No returns link (only on iPhone (Safari engine))' }]);
  });
});

for (const mode of ['healthy', 'broken-add-to-cart'] as MockMode[]) {
  test(`${mode} store on every profile, one after another, into one report`, async () => {
    test.setTimeout(240_000);
    const { dir, result } = await run(mode, [...DEVICE_IDS]);
    expect(result.devices!.map((d) => d.device)).toEqual(DEVICE_IDS);
    for (const d of result.devices!) {
      const byName = Object.fromEntries(d.steps.map((s) => [s.name, s.status]));
      if (mode === 'healthy') {
        expect(Object.values(byName).every((s) => s === 'pass'), `${d.device}: ${JSON.stringify(byName)}`).toBe(true);
        expect(d.steps).toHaveLength(7);
      } else {
        expect(byName['Add to cart'], d.device).toBe('fail');
        expect(byName.Checkout, d.device).toBe('skipped');
      }
      // Each device has its own screenshots in the shared folder.
      for (const s of d.steps.filter((x) => x.screenshot)) {
        expect(s.screenshot!.startsWith(`${d.device}-`)).toBe(true);
        expect(existsSync(path.join(dir, s.screenshot!))).toBe(true);
      }
    }
    // Seen on every device, so no "only on".
    expect(result.findings.some((f) => f.title.includes('only on'))).toBe(false);
    if (mode === 'healthy') expect(result.score).toBe(100);
    else expect(result.findings[0].title).toBe('"Add to cart" does not work');
    const owner = ownerReport(result, { unlocked: true });
    expect(owner.devices.map((d) => d.label)).toEqual(DEVICE_IDS.map((d) => DEVICES[d].label));
    expect(owner.steps[0].byDevice).toHaveLength(5);
    expect(ownerText(owner).flatMap(jargonIn)).toEqual([]);
  });
}

test('Add to cart hidden on small screens: found only on the phones, and the report says so', async () => {
  test.setTimeout(240_000);
  const { result } = await run('small-screen-no-add-to-cart', [...DEVICE_IDS]);
  const failed = result.devices!.filter((d) => d.steps.some((s) => s.status === 'fail')).map((d) => d.device);
  expect(failed).toEqual(['mobile-chrome', 'iphone-safari']); // 412 and 390 wide; the iPad is 810 wide
  const top = result.findings[0];
  expect(top.severity).toBe('critical');
  expect(top.title).toMatch(/ — only on Android phone and iPhone \(Safari engine\)$/);
  expect(top.devices).toEqual(['mobile-chrome', 'iphone-safari']);
  expect(result.score).toBeLessThanOrEqual(40); // the worse of the devices
  const owner = ownerReport(result, { unlocked: true });
  expect(owner.verdict).toBe("Urgent: customers can't buy");
  expect(ownerText(owner).flatMap(jargonIn)).toEqual([]);
  expect(JSON.stringify(owner)).not.toMatch(/real iphone|webkit/i);
});

test('speed: 3 home-page loads on the first device, 1 on each of the others', async () => {
  test.setTimeout(120_000);
  const { result } = await run('healthy', ['mobile-chrome', 'desktop-chrome'], { lcpSamples: 3 });
  const [first, second] = result.devices!;
  expect(first.metrics.lcpSamplesMs).toHaveLength(3);
  expect(second.metrics.lcpSamplesMs).toHaveLength(1);
  expect(result.metrics).toEqual(first.metrics);
  // Speed is checked per kind of device, so both rows are kept.
  expect(result.checks.filter((c) => c.id === 'lcp').map((c) => c.label)).toEqual([
    'Your home page shows its main content quickly (on a phone)',
    'Your home page shows its main content quickly (on a computer)',
  ]);
});

test('progress events say which device they are for', async () => {
  test.setTimeout(120_000);
  const store = await startMockStore('healthy', 0);
  const seen: string[] = [];
  try {
    await scan({ storeUrl: store.url, outDir: out(), devices: ['mobile-chrome', 'desktop-chrome'], timeoutMs: 60_000, headless: true, noAi: true, lcpSamples: 1, onProgress: (e) => { if (e.status !== 'running') seen.push(`${e.device}:${e.step}`); } });
  } finally {
    await store.close();
  }
  expect(seen.slice(0, 2)).toEqual(['mobile-chrome:Home page', 'mobile-chrome:Find a product']);
  expect(seen.filter((s) => s.startsWith('desktop-chrome:'))).toHaveLength(7);
  expect(seen.indexOf('desktop-chrome:Home page')).toBeGreaterThan(seen.indexOf('mobile-chrome:Checkout')); // never in parallel
});

test('a guarded (web) scan refuses Safari-engine profiles rather than run them without the guard', async () => {
  const guard = new UrlGuard({ allowLocal: true });
  await expect(scan({ storeUrl: 'http://127.0.0.1:9/', outDir: out(), devices: ['mobile-chrome', 'iphone-safari'], timeoutMs: 10_000, headless: true, noAi: true, urlGuard: guard })).rejects.toThrow(
    /Chromium devices only, not iphone-safari/,
  );
});
