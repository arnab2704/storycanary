/**
 * Device profiles. Type-only imports and plain data: safe to load in any bundle (the web app uses the labels).
 * The WebKit profiles use Playwright's WebKit build, which is the engine behind Safari, not a real iPhone, iPad
 * or Mac. Owner-facing text therefore always says "(Safari engine)" and never "real iPhone".
 */
import type { BrowserContextOptions } from 'playwright';

export const DEVICE_IDS = ['mobile-chrome', 'desktop-chrome', 'iphone-safari', 'ipad-safari', 'desktop-safari'] as const;
export type DeviceId = (typeof DEVICE_IDS)[number];

export interface DeviceProfile {
  id: DeviceId;
  engine: 'chromium' | 'webkit';
  /** Owner-facing name. */
  label: string;
  /** Used in sentences: "on an Android phone". */
  phrase: string;
  form: 'phone' | 'tablet' | 'computer';
  /** Name of the Playwright device descriptor to start from, if any. */
  descriptor?: string;
  /** Applied on top of the descriptor. */
  overrides?: BrowserContextOptions;
}

export const DEVICES: Record<DeviceId, DeviceProfile> = {
  'mobile-chrome': { id: 'mobile-chrome', engine: 'chromium', label: 'Android phone', phrase: 'an Android phone', form: 'phone', descriptor: 'Pixel 7' },
  'desktop-chrome': { id: 'desktop-chrome', engine: 'chromium', label: 'Desktop computer', phrase: 'a desktop computer', form: 'computer', overrides: { viewport: { width: 1366, height: 900 } } },
  'iphone-safari': { id: 'iphone-safari', engine: 'webkit', label: 'iPhone (Safari engine)', phrase: 'an iPhone (Safari engine)', form: 'phone', descriptor: 'iPhone 13' },
  'ipad-safari': { id: 'ipad-safari', engine: 'webkit', label: 'iPad (Safari engine)', phrase: 'an iPad (Safari engine)', form: 'tablet', descriptor: 'iPad (gen 7)' },
  'desktop-safari': {
    id: 'desktop-safari', engine: 'webkit', label: 'Mac (Safari engine)', phrase: 'a Mac (Safari engine)', form: 'computer',
    descriptor: 'Desktop Safari', overrides: { viewport: { width: 1366, height: 900 } },
  },
};

/** What free web scans run. */
export const FREE_DEVICES: DeviceId[] = ['mobile-chrome', 'desktop-chrome'];

/** Older names still accepted: reports and jobs from before device profiles said "mobile" or "desktop". */
const ALIASES: Record<string, DeviceId> = { mobile: 'mobile-chrome', desktop: 'desktop-chrome' };

export function toDeviceId(name: string): DeviceId | undefined {
  const n = name.trim().toLowerCase();
  return (DEVICE_IDS as readonly string[]).includes(n) ? (n as DeviceId) : ALIASES[n];
}

/** "mobile-chrome,iphone-safari" → ids in the given order, without repeats. Throws on an unknown name. */
export function parseDevices(list: string): DeviceId[] {
  const ids: DeviceId[] = [];
  for (const part of list.split(',').filter((p) => p.trim())) {
    const id = toDeviceId(part);
    if (!id) throw new Error(`Unknown device "${part.trim()}". Choose from: ${DEVICE_IDS.join(', ')}`);
    if (!ids.includes(id)) ids.push(id);
  }
  if (!ids.length) throw new Error(`No devices given. Choose from: ${DEVICE_IDS.join(', ')}`);
  return ids;
}

/** Owner-facing label; also understands the old "mobile" and "desktop". */
export const deviceLabel = (name: string): string => DEVICES[toDeviceId(name) ?? 'mobile-chrome'].label;

/** "A, B and C". */
export function andList(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
