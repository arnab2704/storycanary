import type { SummaryClient } from './report/summary.js';
import type { UnsafeReason, UrlGuard } from './guard/url-guard.js';
import type { DeviceId } from './devices.js';

/** A device profile, or the names used before profiles existed ("mobile" is now mobile-chrome). */
export type DeviceName = DeviceId | 'mobile' | 'desktop';

/** Every step and check ends in exactly one of these. "blocked" is never reported as a broken store. */
export type Status = 'pass' | 'fail' | 'blocked' | 'skipped';

export type Severity = 'critical' | 'high' | 'medium' | 'low';

export type Category = 'checkout' | 'ai-readiness' | 'speed-trust';

export interface StepResult {
  name: string;
  status: Status;
  url?: string;
  durationMs: number;
  /** Owner-facing: what happened, in plain English. */
  detail?: string;
  /** Developer-only (e.g. "found with AI assistance"). Never shown to owners or sent to the summary. */
  internalNote?: string;
  /** Developer-only: the technical reason behind detail (e.g. an HTTP status). Shown only in Technical details. */
  technical?: string;
  screenshot?: string;
}

export interface Finding {
  id: string;
  category: Category;
  severity: Severity;
  title: string;
  /** Plain-English explanation and fix, written for a non-technical store owner. */
  fix: string;
  /** Which journey step or check produced it, so the owner can verify it. */
  evidence?: string;
  /** Developer-only: the technical evidence (file names, raw errors). Shown only in Technical details. */
  technical?: string;
  /** Multi-device scans: the devices it was seen on. When not all of them, the title says "only on …". */
  devices?: DeviceId[];
}

export interface CheckResult {
  id: string;
  category: Category;
  label: string;
  status: Status;
  detail?: string;
  /** Developer-only, shown only in Technical details. */
  technical?: string;
}

export interface ScanResult {
  storeUrl: string;
  platform: 'shopify' | 'unknown';
  startedAt: string;
  durationMs: number;
  /** The first device scanned. */
  device: DeviceName;
  /**
   * Present when more than one device was scanned: each device's own result, in the order scanned. The top-level
   * steps, checks and findings then combine them (the worse result for each step; findings say which devices).
   */
  devices?: DeviceRun[];
  steps: StepResult[];
  checks: CheckResult[];
  findings: Finding[];
  /** lcpMs is the median of lcpSamplesMs (up to 3 home-page loads). */
  metrics: { lcpMs?: number; lcpSamplesMs?: number[]; pageWeightKb?: number };
  /** Every Claude navigation decision, present only when --ai-nav was on. */
  aiNavigation?: AiNavEntry[];
  score: number;
  /** True when bot protection stopped the run; the score is then partial. */
  blocked: boolean;
  summary: string;
  /** Claude requests made by this scan (summary + --ai-nav) and their token counts. */
  usage: { calls: number; inputTokens: number; outputTokens: number };
  /** Who wrote the summary; the template is the deterministic fallback. */
  summarySource: 'claude' | 'template';
  summaryFallbackReason?: 'ai-disabled' | 'not-needed' | 'no-api-key' | 'api-error' | 'empty-response' | 'truncated' | 'too-long';
  /** For a too-long Claude reply: its word and sentence counts only (the text is never kept). */
  summaryRejected?: { words: number; sentences: number };
  /** Requests the URL guard refused without stopping the scan. Present only when a guard was used. Developer-only. */
  blockedRequests?: BlockedRequest[];
}

/** One device's part of a multi-device scan. */
export interface DeviceRun {
  device: DeviceId;
  durationMs: number;
  steps: StepResult[];
  checks: CheckResult[];
  findings: Finding[];
  metrics: ScanResult['metrics'];
  score: number;
  blocked: boolean;
}

export interface ScanOptions {
  storeUrl: string;
  outDir: string;
  /** One device (default mobile-chrome). Ignored when `devices` is given. */
  device?: DeviceName;
  /** Devices to scan, one after another (never in parallel), into one report. */
  devices?: DeviceId[];
  /** Time budget for each device. */
  timeoutMs: number;
  headless: boolean;
  /** Optional search term; defaults to a word from the first product title. */
  searchTerm?: string;
  /** Per-store secret header, sent only to stores that have allowlisted us. */
  allowlistToken?: string;
  /** Skip the Claude-written summary even if an API key is present. */
  noAi?: boolean;
  /** Let Claude pick an element when the standard selectors find nothing (max 3 calls per scan). */
  aiNav?: boolean;
  /** How long to wait for a price, button or link to appear before calling it missing. Default 5000. */
  elementTimeoutMs?: number;
  /** Home-page loads used for the speed measurement (median) on the first device. Default 3; other devices get 1. */
  lcpSamples?: number;
  /** Replaces the Anthropic client for the summary; used by tests. */
  summaryClient?: SummaryClient;
  /** Replaces the Claude API call; used by tests. */
  aiPlanner?: AiPlanner;
  /**
   * Checks every address the browser and scanner visit; the store host is pinned to the address it approved.
   * A refused address for the store itself (or a page the browser is sent to) stops the scan with UnsafeUrlError.
   * Off when absent (the CLI); the web app always sets it.
   */
  urlGuard?: UrlGuard;
  /** Called as each journey step starts and finishes, for live progress. */
  onProgress?: (e: ScanProgress) => void;
}

export interface ScanProgress {
  step: string;
  /** Which device, in a multi-device scan. */
  device?: DeviceId;
  status: Status | 'running';
  /** Owner-facing detail, once the step has finished. */
  detail?: string;
}

/** A request the URL guard refused that did not stop the scan (e.g. an image on a private address). */
export interface BlockedRequest {
  url: string;
  reason: UnsafeReason;
}

// --- Claude-assisted navigation -------------------------------------------------------------

export type AiGoal = 'find-product' | 'add-to-cart' | 'select-option' | 'checkout';

/** One clickable element as Claude sees it. Names come from the store's page and are untrusted. */
export interface SnapshotElement {
  ref: number;
  role: string;
  name: string;
  /** Same-site path only; off-site links are never listed. */
  href?: string;
  css: string;
  /** Ours only; not sent to Claude. */
  quality?: SelectorQuality;
}

/** stable: built from id, name, data-*, aria-label, option value or link path. positional: depends on page layout. */
export type SelectorQuality = 'stable' | 'positional';

export interface PlannerRequest {
  goal: AiGoal;
  system: string;
  user: string;
  elements: SnapshotElement[];
}

export interface PlannerReply {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
}

export type AiPlanner = (req: PlannerRequest) => Promise<PlannerReply>;

export interface AiDecision {
  action: 'click' | 'goto';
  target: string;
  reason: string;
}

export interface AiNavEntry {
  /** 1-based number of the Claude call; absent when nothing was sent. */
  call?: number;
  step: string;
  goal: AiGoal;
  pageUrl: string;
  model: string;
  decision?: AiDecision | unknown;
  /**
   * used: the action ran and its check passed. no-effect: it ran but did not help.
   * rejected / invalid-json: the reply broke the rules or was not valid JSON; nothing ran.
   * skipped: nothing sent (no candidate elements, a bot wall, or a checkout/off-site page).
   */
  outcome: 'used' | 'no-effect' | 'rejected' | 'invalid-json' | 'api-error' | 'no-api-key' | 'cap-reached' | 'skipped';
  reason?: string;
  error?: string;
  /** For a used click: the CSS path Claude picked, to turn into a permanent selector for this theme. */
  suggestedSelector?: string;
  suggestedSelectorQuality?: SelectorQuality;
  durationMs: number;
  inputTokens?: number;
  outputTokens?: number;
}

export const USER_AGENT_SUFFIX = 'StoreCanaryBot/0.1 (+https://storecanary.example/bot)';

/** A scan result before its summary is written. */
export type ScanFacts = Omit<ScanResult, 'summary' | 'summarySource' | 'summaryFallbackReason' | 'summaryRejected' | 'usage'>;
