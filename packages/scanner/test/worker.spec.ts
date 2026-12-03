import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { decodeEvent, JOURNEY_STEPS, type ScanJob, type WorkerEvent } from '../src/worker-protocol.js';
import { startMockStore, type MockMode } from './mock-store/server.js';

/** Runs src/worker.ts the way the web app does: job on stdin, events on stdout. */
function runWorker(job: object, env: NodeJS.ProcessEnv = {}): Promise<{ code: number | null; events: WorkerEvent[] }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], { env: { ...process.env, ANTHROPIC_API_KEY: '', ...env } });
    const events: WorkerEvent[] = [];
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        const e = decodeEvent(buf.slice(0, i).trim());
        if (e) events.push(e);
      }
    });
    child.stderr.resume();
    child.on('error', reject);
    child.on('exit', (code) => resolve({ code, events }));
    child.stdin.end(JSON.stringify(job) + '\n');
  });
}

async function withStore<T>(mode: MockMode, fn: (url: string) => Promise<T>) {
  const store = await startMockStore(mode);
  try {
    return await fn(store.url);
  } finally {
    await store.close();
  }
}

test('the journey step list matches what a scan really runs, on each device in turn', async () => {
  await withStore('healthy', async (url) => {
    const out = test.info().outputPath('r');
    const { events } = await runWorker({ storeUrl: url, outDir: out, devices: ['mobile-chrome', 'desktop-chrome'], allowLocal: true } satisfies ScanJob);
    expect(events.at(-1)).toEqual({ type: 'done', score: 100, findings: 0 });
    const report = JSON.parse(await readFile(`${out}/report.json`, 'utf8'));
    expect(report.steps.map((s: { name: string }) => s.name)).toEqual([...JOURNEY_STEPS]);
    const finished = events.filter((e) => e.type === 'progress' && e.status !== 'running');
    expect(finished.map((e) => (e as { step: string }).step)).toEqual([...JOURNEY_STEPS, ...JOURNEY_STEPS]);
    expect(finished.map((e) => (e as { device?: string }).device)).toEqual([...JOURNEY_STEPS.map(() => 'mobile-chrome'), ...JOURNEY_STEPS.map(() => 'desktop-chrome')]);
  });
});

test('worker: a store problem is a finished scan (exit 0), with progress for each step', async () => {
  await withStore('broken-add-to-cart', async (url) => {
    const { code, events } = await runWorker({ storeUrl: url, outDir: test.info().outputPath('r'), devices: ['mobile-chrome'], allowLocal: true });
    expect(code).toBe(0);
    expect(events).toContainEqual(expect.objectContaining({ type: 'progress', step: 'Add to cart', status: 'fail' }));
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });
});

test('worker: free scans never use Claude-assisted navigation, even if the job asks for it', async () => {
  await withStore('nonstandard', async (url) => {
    const out = test.info().outputPath('r');
    // A fake key, so the only thing stopping --ai-nav is the worker itself. No request reaches Anthropic:
    // the base URL points at a closed local port.
    const { events } = await runWorker(
      { storeUrl: url, outDir: out, devices: ['mobile-chrome'], allowLocal: true, aiNav: true },
      { ANTHROPIC_API_KEY: 'test-key-not-real', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' },
    );
    expect(events).toContainEqual(expect.objectContaining({ type: 'progress', step: 'Find a product', status: 'fail' }));
    const report = JSON.parse(await readFile(`${out}/report.json`, 'utf8'));
    expect(report.aiNavigation).toBeUndefined();
  });
});

test('worker: the URL guard is always on; without DEV_ALLOW_LOCAL the local store is refused', async () => {
  await withStore('healthy', async (url) => {
    const { code, events } = await runWorker({ storeUrl: url, outDir: test.info().outputPath('r'), devices: ['mobile-chrome'] });
    expect(code).toBe(0);
    expect(events).toEqual([expect.objectContaining({ type: 'unsafe', reason: 'private-address' })]);
  });
});

test('worker: a bad job is reported as an error, not a crash', async () => {
  const { code, events } = await runWorker({ nope: true });
  expect(code).toBe(1);
  expect(events).toEqual([expect.objectContaining({ type: 'error' })]);
});

test('worker: unknown devices, and Safari-engine devices (not yet guarded), are refused before any browser starts', async () => {
  for (const devices of [['android-firefox'], ['mobile-chrome', 'iphone-safari']]) {
    const { code, events } = await runWorker({ storeUrl: 'http://127.0.0.1:9/', outDir: test.info().outputPath('r'), devices, allowLocal: true });
    expect(code, devices.join()).toBe(1);
    expect(events).toEqual([expect.objectContaining({ type: 'error' })]);
  }
});
