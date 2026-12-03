import type { ScanResult } from '@storecanary/scanner/types';

/** A screenshot file name: "01-home-page.png", or with its device first ("desktop-chrome-01-home-page.png"). */
const SHOT_NAME = /^(?:[a-z]+-[a-z]+-)?\d{2}-[a-z0-9-]+\.png$/;

/** Only files the report itself lists (on any device) are served, so no other path can be reached. */
export function isListedScreenshot(report: ScanResult, file: string): boolean {
  if (!SHOT_NAME.test(file)) return false;
  return [report.steps, ...(report.devices ?? []).map((d) => d.steps)].some((steps) => steps.some((s) => s.screenshot === file));
}
