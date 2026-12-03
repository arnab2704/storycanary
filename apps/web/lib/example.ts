/**
 * The example report at /example: a fixed scan of the "several-problems" mock store, kept in
 * fixtures/example-report/ (rebuilt only by `npm run example:build`). The site never scans for it.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ScanResult } from '@storecanary/scanner/types';
import { REPO_ROOT } from './config';

/** The made-up shop address shown in the example (the .example domain can never be a real site). */
export const EXAMPLE_ORIGIN = 'https://mockthreads.example';
export const EXAMPLE_DIR = path.join(REPO_ROOT, 'apps', 'web', 'fixtures', 'example-report');

export async function loadExampleReport(): Promise<ScanResult> {
  return JSON.parse(await readFile(path.join(EXAMPLE_DIR, 'report.json'), 'utf8')) as ScanResult;
}
