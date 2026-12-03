/**
 * The owner-facing report as data, shared by the CLI's HTML report and the web app.
 * Type-only imports: safe to load in any bundle (no Playwright, no Node built-ins).
 */
import type { CheckResult, Finding, ScanResult, Status, StepResult } from '../types.js';
// ".ts", not ".js": the web app bundles this file, and its bundler cannot map ".js" to a TypeScript source.
import { andList, deviceLabel, DEVICES, toDeviceId } from '../devices.ts';

export const STATUS_LABEL: Record<Status, string> = { pass: 'Pass', fail: 'Problem', blocked: 'Blocked', skipped: 'Not reached' };

export const CHECK_GROUPS = [
  { category: 'ai-readiness', title: 'Can AI assistants shop here?' },
  { category: 'speed-trust', title: 'Speed and trust' },
] as const;

export type Grade = 'good' | 'ok' | 'bad';
export const scoreGrade = (score: number): Grade => (score >= 85 ? 'good' : score >= 60 ? 'ok' : 'bad');

export interface Verdict {
  label: string;
  tone: Grade;
}

/**
 * The plain label shown next to the score. Urgent means a score under 60 or any urgent finding. It says
 * "customers can't buy" only when a journey step really failed before checkout. If checkout was reached, or
 * bot protection stopped us (never the same as broken), it says "Needs attention".
 */
export function reportVerdict(r: Pick<ScanResult, 'score' | 'findings' | 'steps' | 'blocked'>): Verdict {
  const urgent = r.score < 60 || r.findings.some((f) => f.severity === 'critical');
  if (!urgent) return r.score >= 85 ? { label: 'Looking good', tone: 'good' } : { label: 'Worth fixing', tone: 'ok' };
  const checkout = r.steps.find((s) => s.name === 'Checkout');
  const reachedCheckout = checkout !== undefined && checkout.status !== 'skipped';
  const cantBuy = !reachedCheckout && !r.blocked && r.steps.some((s) => s.status === 'fail');
  return { label: cantBuy ? "Urgent: customers can't buy" : 'Needs attention', tone: 'bad' };
}

export const BLOCKED_NOTE =
  'Bot protection stopped our test shopper, so later steps were not checked. This is not the same as your checkout being broken.';
export const SAFETY_FOOTER = 'StoreCanary never enters personal details or submits payment. It stops on the checkout page.';

/** One device's result for a step. */
export interface OwnerDeviceStep {
  device: string;
  label: string;
  status: Status;
  detail?: string;
  screenshot?: string;
}

export interface OwnerStep {
  name: string;
  /** The worse result across devices. */
  status: Status;
  detail?: string;
  durationMs: number;
  screenshot?: string;
  /** Multi-device scans: each device's result, in the order scanned. */
  byDevice?: OwnerDeviceStep[];
}

export interface OwnerReport {
  storeUrl: string;
  host: string;
  startedAt: string;
  durationMs: number;
  device: ScanResult['device'];
  /** Every device checked, in order, with its owner-facing name. */
  devices: { id: string; label: string }[];
  /** "We checked on an Android phone and a desktop computer." */
  checkedOn: string;
  /** True when no Safari-engine profile was used (the free scan), so the page can mention what daily checks add. */
  chromeOnly: boolean;
  score: number;
  /** Colour of the score and its label; matches the verdict. */
  grade: Grade;
  /** Plain label next to the score, such as "Looking good". */
  verdict: string;
  blocked: boolean;
  summary: string;
  steps: OwnerStep[];
  /** All findings when unlocked; otherwise only the most important one. */
  findings: Finding[];
  /** How many findings are held back until the owner gives an email address. */
  lockedFindings: number;
  totalFindings: number;
  checkGroups: { title: string; checks: Pick<CheckResult, 'id' | 'label' | 'status' | 'detail'>[] }[];
}

/** Reports saved before device profiles said only "mobile" or "desktop" (a phone-sized screen in Chrome). */
const LEGACY_PHRASE: Record<string, string> = { mobile: 'a phone', desktop: 'a computer' };

export function checkedOn(r: Pick<ScanResult, 'device' | 'devices'>): string {
  const ids = r.devices?.map((d) => d.device) ?? [r.device];
  return `We checked on ${andList(ids.map((id) => LEGACY_PHRASE[id] ?? DEVICES[toDeviceId(id) ?? 'mobile-chrome'].phrase))}.`;
}

/** Lower-case words only, so "Add to cart." and "add to cart" compare equal. */
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The finding's "What we saw" line, or undefined when it is empty or only repeats the title or the fix. */
export function ownerEvidence(f: Pick<Finding, 'title' | 'fix' | 'evidence'>): string | undefined {
  const ev = f.evidence?.trim();
  if (!ev) return undefined;
  const e = words(ev);
  return !e || words(f.title).includes(e) || words(f.fix).includes(e) ? undefined : ev;
}

/**
 * Picks out what a store owner sees. Developer-only data (internal notes, the AI navigation log, Claude usage,
 * guard-blocked requests, summary diagnostics) is never copied, so it can't leak into a page.
 * Locked: the findings after the first are left out entirely, not just hidden.
 */
export function ownerReport(r: ScanResult, opts: { unlocked: boolean }): OwnerReport {
  const findings = opts.unlocked ? r.findings : r.findings.slice(0, 1);
  const verdict = reportVerdict(r); // from every finding, so locking never changes it
  return {
    storeUrl: r.storeUrl,
    host: new URL(r.storeUrl).host,
    startedAt: r.startedAt,
    durationMs: r.durationMs,
    device: r.device,
    devices: (r.devices?.map((d) => d.device) ?? [r.device]).map((id) => ({ id, label: deviceLabel(id) })),
    checkedOn: checkedOn(r),
    chromeOnly: (r.devices?.map((d) => d.device) ?? [r.device]).every((id) => DEVICES[toDeviceId(id) ?? 'mobile-chrome'].engine === 'chromium'),
    score: r.score,
    grade: verdict.tone,
    verdict: verdict.label,
    blocked: r.blocked,
    summary: r.summary,
    steps: r.steps.map((s: StepResult) => ({
      name: s.name, status: s.status, detail: s.detail, durationMs: s.durationMs, screenshot: s.screenshot,
      ...(r.devices
        ? {
            byDevice: r.devices.map((d) => {
              const own = d.steps.find((x) => x.name === s.name);
              // A device that never got to this step (its scan stopped early) shows it as not reached.
              return { device: d.device, label: deviceLabel(d.device), status: own?.status ?? 'skipped', detail: own?.detail, screenshot: own?.screenshot };
            }),
          }
        : {}),
    })),
    findings: findings.map((f) => ({ id: f.id, category: f.category, severity: f.severity, title: f.title, fix: f.fix, evidence: ownerEvidence(f) })),
    lockedFindings: r.findings.length - findings.length,
    totalFindings: r.findings.length,
    checkGroups: CHECK_GROUPS.map((g) => ({
      title: g.title,
      checks: r.checks.filter((c) => c.category === g.category).map((c) => ({ id: c.id, label: c.label, status: c.status, detail: c.detail })),
    })).filter((g) => g.checks.length),
  };
}

/**
 * Words a store owner should never have to read. Owner-facing text (summary, steps, checks, findings) is tested
 * against this list; technical wording goes in the `technical` fields, shown only in the developer section.
 */
export const JARGON: { word: string; re: RegExp }[] = [
  { word: 'HTTP', re: /\bhttps?\b/i },
  { word: 'robots.txt', re: /robots\.txt/i },
  { word: 'JSON', re: /json/i },
  { word: 'JavaScript', re: /javascript/i },
  { word: 'GTIN', re: /\bgtin/i },
  { word: 'LCP', re: /\blcp\b/i },
  { word: 'median', re: /\bmedian\b/i },
  { word: 'selector', re: /\bselectors?\b/i },
  { word: '(s)', re: /\(s\)/i },
  // WebKit profiles are "iPhone (Safari engine)" and so on: never the engine's name, never a "real" device.
  { word: 'WebKit', re: /webkit/i },
  { word: 'real iPhone', re: /\breal (iphone|ipad|mac)\b/i },
];

/** The banned words found in one piece of text. */
export const jargonIn = (text: string): string[] => JARGON.filter((j) => j.re.test(text)).map((j) => j.word);

/** Every piece of text the owner reads in a report. */
export function ownerText(r: OwnerReport): string[] {
  return [
    r.verdict,
    r.summary,
    r.checkedOn,
    ...r.devices.map((d) => d.label),
    ...r.steps.flatMap((s) => [s.name, s.detail, ...(s.byDevice ?? []).flatMap((d) => [d.label, d.detail])]),
    ...r.findings.flatMap((f) => [f.title, f.fix, f.evidence]),
    ...r.checkGroups.flatMap((g) => [g.title, ...g.checks.flatMap((c) => [c.label, c.detail])]),
  ].filter((t): t is string => Boolean(t));
}
