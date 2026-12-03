/**
 * The owner-facing report as data, shared by the CLI's HTML report and the web app.
 * Type-only imports: safe to load in any bundle (no Playwright, no Node built-ins).
 */
import type { CheckResult, Finding, ScanResult, Status, StepResult } from '../types.js';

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

export interface OwnerStep {
  name: string;
  status: Status;
  detail?: string;
  durationMs: number;
  screenshot?: string;
}

export interface OwnerReport {
  storeUrl: string;
  host: string;
  startedAt: string;
  durationMs: number;
  device: ScanResult['device'];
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
    score: r.score,
    grade: verdict.tone,
    verdict: verdict.label,
    blocked: r.blocked,
    summary: r.summary,
    steps: r.steps.map((s: StepResult) => ({ name: s.name, status: s.status, detail: s.detail, durationMs: s.durationMs, screenshot: s.screenshot })),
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
];

/** The banned words found in one piece of text. */
export const jargonIn = (text: string): string[] => JARGON.filter((j) => j.re.test(text)).map((j) => j.word);

/** Every piece of text the owner reads in a report. */
export function ownerText(r: OwnerReport): string[] {
  return [
    r.verdict,
    r.summary,
    ...r.steps.flatMap((s) => [s.name, s.detail]),
    ...r.findings.flatMap((f) => [f.title, f.fix, f.evidence]),
    ...r.checkGroups.flatMap((g) => [g.title, ...g.checks.flatMap((c) => [c.label, c.detail])]),
  ].filter((t): t is string => Boolean(t));
}
