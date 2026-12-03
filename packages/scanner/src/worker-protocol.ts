/**
 * How the web app talks to a scan worker process (src/worker.ts). Type-only and pure: safe to import anywhere.
 * The job goes in as one JSON line on stdin; events come out as lines starting with EVENT_PREFIX on stdout
 * (anything else on stdout or stderr is log noise and is ignored).
 */
import type { Status } from './types.js';
import type { UnsafeReason } from './guard/url-guard.js';
import type { DeviceId } from './devices.js';

/** A free web scan. There is deliberately no aiNav field: free scans never use Claude-assisted navigation. */
export interface ScanJob {
  storeUrl: string;
  /** Where report.json, report.html and the screenshots are written. */
  outDir: string;
  /** Device profiles, run one after another. Free scans: mobile-chrome and desktop-chrome. */
  devices: DeviceId[];
  /** DEV_ALLOW_LOCAL=1: allow exactly 127.0.0.1, for the mock store. */
  allowLocal?: boolean;
  timeoutMs?: number;
}

export type WorkerEvent =
  | { type: 'progress'; step: string; device?: DeviceId; status: Status | 'running'; detail?: string }
  | { type: 'done'; score: number; findings: number }
  | { type: 'unsafe'; reason: UnsafeReason; message: string }
  | { type: 'error'; message: string };

export const EVENT_PREFIX = '@@storecanary ';

export const encodeEvent = (e: WorkerEvent) => `${EVENT_PREFIX}${JSON.stringify(e)}\n`;

/** Parses one stdout line; undefined for log noise. */
export function decodeEvent(line: string): WorkerEvent | undefined {
  if (!line.startsWith(EVENT_PREFIX)) return undefined;
  try {
    const e = JSON.parse(line.slice(EVENT_PREFIX.length)) as WorkerEvent;
    return e && typeof e === 'object' && typeof e.type === 'string' ? e : undefined;
  } catch {
    return undefined;
  }
}

/** The journey steps in order, so a progress page can list them before the scan reaches them. */
export const JOURNEY_STEPS = ['Home page', 'Find a product', 'Search', 'Product page', 'Add to cart', 'Cart', 'Checkout'] as const;
