/**
 * Combines the results of several devices into one report. Pure: no browser, no files.
 * - Each step takes the worse result across devices (a problem on any device is a problem).
 * - A finding seen on only some devices says which: "… — only on iPhone (Safari engine)".
 * - The score comes from the combined findings, so it is the worse of the devices for checkout steps.
 */
import { andList, DEVICES } from '../devices.js';
import type { CheckResult, DeviceRun, Finding, Severity, Status, StepResult } from '../types.js';
import { score, sortFindings } from './score.js';

/** Worst first. Blocked is kept apart from fail: being stopped by bot protection is never "broken". */
const STATUS_ORDER: Status[] = ['fail', 'blocked', 'skipped', 'pass'];
const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low'];
const worseStatus = (a: Status, b: Status) => STATUS_ORDER.indexOf(a) <= STATUS_ORDER.indexOf(b);

/**
 * Which devices something happened on, when not all: "only on Android phone and iPhone (Safari engine)", or,
 * when it was on most of them, the shorter "on every device except Mac (Safari engine)".
 */
export function onlyOn(seen: DeviceRun['device'][], all: DeviceRun['device'][]): string {
  const label = (ids: DeviceRun['device'][]) => andList(ids.map((d) => DEVICES[d].label));
  const missing = all.filter((d) => !seen.includes(d));
  return all.length > 2 && missing.length < seen.length ? `on every device except ${label(missing)}` : `only on ${label(seen)}`;
}

export interface MergedRuns {
  steps: StepResult[];
  checks: CheckResult[];
  findings: Finding[];
  score: number;
  blocked: boolean;
}

export function mergeRuns(runs: DeviceRun[]): MergedRuns {
  // Steps: in the order first seen, each taken from the device with the worse result.
  const names: string[] = [];
  for (const r of runs) for (const s of r.steps) if (!names.includes(s.name)) names.push(s.name);
  const steps = names.map((name) => {
    let pick: StepResult | undefined;
    for (const r of runs) {
      const s = r.steps.find((x) => x.name === name);
      if (s && (!pick || (worseStatus(s.status, pick.status) && s.status !== pick.status))) pick = s;
    }
    return pick!;
  });

  // Checks: one row per check (a check whose wording differs per device, like speed "on a phone", stays apart).
  const checkKeys: string[] = [];
  const checkGroups = new Map<string, { device: DeviceRun['device']; c: CheckResult }[]>();
  for (const r of runs) {
    for (const c of r.checks) {
      const key = `${c.id}\u0000${c.label}`;
      if (!checkGroups.has(key)) {
        checkGroups.set(key, []);
        checkKeys.push(key);
      }
      checkGroups.get(key)!.push({ device: r.device, c });
    }
  }
  const checks = checkKeys.map((key) => {
    const group = checkGroups.get(key)!;
    const worst = group.reduce((a, b) => (worseStatus(b.c.status, a.c.status) && b.c.status !== a.c.status ? b : a));
    if (worst.c.status !== 'fail' || runs.length < 2) return worst.c;
    const failing = group.filter((g) => g.c.status === 'fail').map((g) => g.device);
    if (failing.length === runs.length) return worst.c;
    const where = onlyOn(failing, runs.map((r) => r.device));
    return { ...worst.c, detail: worst.c.detail ? `${worst.c.detail} (${where})` : where.charAt(0).toUpperCase() + where.slice(1) };
  });

  // Findings: one per id, the most severe version, tagged with the devices it was seen on.
  const findingIds: string[] = [];
  const seen = new Map<string, { device: DeviceRun['device']; f: Finding }[]>();
  for (const r of runs) {
    for (const f of r.findings) {
      if (!seen.has(f.id)) {
        seen.set(f.id, []);
        findingIds.push(f.id);
      }
      seen.get(f.id)!.push({ device: r.device, f });
    }
  }
  const findings = sortFindings(
    findingIds.map((id) => {
      const group = seen.get(id)!;
      const worst = group.reduce((a, b) => (SEVERITY_ORDER.indexOf(b.f.severity) < SEVERITY_ORDER.indexOf(a.f.severity) ? b : a)).f;
      const devices = group.map((g) => g.device);
      const partial = runs.length > 1 && devices.length < runs.length;
      return { ...worst, title: partial ? `${worst.title} — ${onlyOn(devices, runs.map((r) => r.device))}` : worst.title, devices };
    }),
  );

  return { steps, checks, findings, score: score(findings), blocked: runs.some((r) => r.blocked) };
}
