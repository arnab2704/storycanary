/**
 * npm run example:build -w @storecanary/web — rebuilds the example report shown at /example.
 *
 * Scans the local "several-problems" mock store once and saves the result and its screenshots in
 * fixtures/example-report/. The website only ever reads that folder; it never scans for the example.
 * Run this by hand when the report's wording changes, check the page, and commit the folder.
 * Local mock store only, never a real site. No Claude call: the summary uses the template, so it is repeatable.
 */
import { mkdtemp, readFile, rm, writeFile, copyFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMockStore } from '@storecanary/scanner/mock-store';
import { scan } from '@storecanary/scanner/scan';
import { FREE_DEVICES } from '@storecanary/scanner/devices';
import { EXAMPLE_ORIGIN } from '../lib/example';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'example-report');
const work = await mkdtemp(path.join(tmpdir(), 'storecanary-example-'));
const store = await startMockStore('several-problems', 0);
try {
  const result = await scan({ storeUrl: store.url, outDir: work, devices: FREE_DEVICES, timeoutMs: 120_000, headless: true, noAi: true, aiNav: false });
  // The mock store runs on 127.0.0.1 and a random port: show a made-up shop address instead.
  const json = JSON.stringify({ ...result, usage: undefined }, null, 2)
    .replaceAll(new URL(store.url).origin, EXAMPLE_ORIGIN)
    .replaceAll(new URL(store.url).host, new URL(EXAMPLE_ORIGIN).host);
  if (/127\.0\.0\.1|localhost/.test(json)) throw new Error('The example still mentions the local mock store address');

  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, 'report.json'), json + '\n');
  for (const s of (result.devices ?? []).flatMap((d) => d.steps)) if (s.screenshot) await copyFile(path.join(work, s.screenshot), path.join(out, s.screenshot));
  const saved = JSON.parse(await readFile(path.join(out, 'report.json'), 'utf8')) as typeof result;
  console.log(`Example report saved to ${out}: score ${saved.score}, ${saved.findings.length} findings, ${(saved.devices ?? []).flatMap((d) => d.steps).filter((s) => s.screenshot).length} screenshots.`);
} finally {
  await store.close();
  await rm(work, { recursive: true, force: true });
}
