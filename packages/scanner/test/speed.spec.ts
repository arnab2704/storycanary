import { expect, test } from '@playwright/test';
import { runChecks } from '../src/checks/index.js';
import { median } from '../src/metrics.js';
import { scan } from '../src/scan.js';
import { startMockStore } from './mock-store/server.js';

test('median of the LCP samples', () => {
  expect(median([1200, 6000, 1300])).toBe(1300);
  expect(median([1000, 2000])).toBe(1500);
  expect(median([900])).toBe(900);
  expect(median([])).toBeUndefined();
});

/** runChecks with only speed metrics; robots.txt "not found" so nothing else is flagged. */
async function speedFindings(samples: number[]) {
  const get = async () => ({ ok: () => false, status: () => 404, text: async () => '', json: async () => null });
  const out = await runChecks({
    ctx: { origin: 'https://example.test', consoleErrors: [], get }, steps: [], blocked: false, device: 'mobile',
    metrics: { lcpMs: median(samples), lcpSamplesMs: samples },
  });
  return { finding: out.findings.find((f) => f.id === 'lcp'), check: out.checks.find((c) => c.id === 'lcp') };
}

test('one slow load out of three does not create a speed finding', async () => {
  const { finding, check } = await speedFindings([1200, 6000, 1300]);
  expect(finding).toBeUndefined();
  expect(check).toMatchObject({ status: 'pass', detail: 'Loads in 1.3 seconds (good is under 2.5)', technical: expect.stringContaining('median of 3 loads: 1.2s, 6.0s, 1.3s') });
});

test('a slow median does create a speed finding, with all samples as evidence', async () => {
  const { finding } = await speedFindings([3100, 2900, 1200]);
  expect(finding).toMatchObject({ severity: 'medium', title: 'Your home page takes 2.9 seconds to show its main content' });
  expect(finding?.evidence).toContain('3 times');
  expect(finding?.technical).toContain('3.1s, 2.9s, 1.2s');
});

test('a scan measures the home page 3 times and reports the median', async () => {
  const store = await startMockStore('healthy');
  try {
    const r = await scan({ storeUrl: store.url, outDir: test.info().outputPath('report'), device: 'mobile', timeoutMs: 90_000, headless: true, noAi: true, elementTimeoutMs: 1_000 });
    expect(r.metrics.lcpSamplesMs).toHaveLength(3);
    expect(r.metrics.lcpMs).toBe(median(r.metrics.lcpSamplesMs!));
    expect(r.steps.every((s) => s.status === 'pass')).toBe(true);
  } finally {
    await store.close();
  }
});
