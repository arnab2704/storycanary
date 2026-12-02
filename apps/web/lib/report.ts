import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ScanResult } from '@storecanary/scanner/types';
import { services } from './server';

/** The full scan result for a finished scan, server-side only. Never send this object to the browser. */
export async function loadReport(id: string): Promise<ScanResult | undefined> {
  const { scans, store } = services();
  if (store.get(id)?.status !== 'done') return undefined;
  try {
    return JSON.parse(await readFile(path.join(scans.reportDir(id), 'report.json'), 'utf8')) as ScanResult;
  } catch {
    return undefined;
  }
}
