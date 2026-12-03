import type { Page, Response } from 'playwright';
import { detectChallenge } from '../detect/challenge.js';
import type { ScanProgress, StepResult } from '../types.js';

/** message is owner-facing plain English; technical (an HTTP status, a raw error) is for Technical details only. */
export class StepAbort extends Error {
  constructor(
    public readonly status: 'fail' | 'blocked',
    message: string,
    public readonly technical?: string,
  ) {
    super(message);
  }
}

/** Plain English for an unexpected error (a timeout, a crashed page); the raw message goes in technical. */
export function plainError(err: unknown): { detail: string; technical: string } {
  const technical = err instanceof Error ? err.message.split('\n')[0] : String(err);
  const detail = /timeout|timed out/i.test(technical) ? 'The page took too long to respond' : 'The page stopped working before we could finish this step';
  return { detail, technical };
}

/** Plain English for a page that answered with an error status. */
export function plainStatus(status: number): string {
  if (status === 404 || status === 410) return 'This page could not be found';
  if (status === 401) return 'This page asks for a password';
  return 'Your store showed an error on this page';
}

/** An element the journey needs was not on the page. Only this (and VariantRequired) may trigger --ai-nav. */
export class ElementNotFound extends StepAbort {
  constructor(message: string) {
    super('fail', message);
  }
}

/** "Add to cart" is visible but disabled: an option (size, colour) may need choosing first. */
export class VariantRequired extends StepAbort {
  constructor(message: string) {
    super('fail', message);
  }
}

/** How a step reads inside a sentence ("We stopped here because … didn't work"). */
const STEP_PHRASE: Record<string, string> = {
  'Home page': 'your home page',
  'Find a product': 'finding a product',
  Search: 'search',
  'Product page': 'the product page',
  'Add to cart': 'Add to cart',
  Cart: 'the cart page',
  Checkout: 'checkout',
};

/** What a passing step reports: an owner-facing detail and, optionally, a developer-only note. */
export interface StepOutcome {
  detail?: string;
  internalNote?: string;
  technical?: string;
}

/** Runs journey steps in order. The first fail or block skips everything after it. */
export class StepRunner {
  readonly steps: StepResult[] = [];
  private stopped: { status: 'fail' | 'blocked'; at: string } | null = null;
  private shotCount = 0;

  constructor(
    private readonly page: Page,
    private readonly outDir: string,
    /** Called after each step finishes (not for skipped steps), e.g. to take measurements. */
    private readonly afterStep?: (name: string, ok: boolean) => Promise<void>,
    /** Live progress: each step reports running, then its result. */
    private readonly onProgress?: (e: ScanProgress) => void,
    /** Put before each screenshot name, so several devices can share one folder (e.g. "iphone-safari-"). */
    private readonly shotPrefix = '',
  ) {}

  /** Records a step result and reports it. Progress listeners must never break a scan. */
  private record(step: StepResult) {
    this.steps.push(step);
    this.emit({ step: step.name, status: step.status, detail: step.detail });
  }

  private emit(e: ScanProgress) {
    try {
      this.onProgress?.(e);
    } catch {
      // ignore
    }
  }

  get blocked(): boolean {
    return this.stopped?.status === 'blocked';
  }

  stepPassed(name: string): boolean {
    return this.steps.find((s) => s.name === name)?.status === 'pass';
  }

  /**
   * @param critical when false, a failure is recorded but the journey continues (e.g. search).
   */
  async run(name: string, fn: () => Promise<string | void | StepOutcome>, critical = true): Promise<boolean> {
    if (this.stopped) {
      const why =
        this.stopped.status === 'blocked' ? "your store's security check stopped us" : `${STEP_PHRASE[this.stopped.at] ?? this.stopped.at} didn't work`;
      this.record({ name, status: 'skipped', durationMs: 0, detail: `We stopped here because ${why}` });
      return false;
    }
    const t0 = Date.now();
    this.emit({ step: name, status: 'running' });
    try {
      const out = await fn();
      const { detail, internalNote, technical } = typeof out === 'object' ? out : { detail: out ?? undefined, internalNote: undefined, technical: undefined };
      this.record({
        name, status: 'pass', url: this.page.url(), durationMs: Date.now() - t0, detail,
        ...(internalNote ? { internalNote } : {}),
        ...(technical ? { technical } : {}),
        screenshot: await this.shot(name),
      });
      await this.afterStep?.(name, true);
      return true;
    } catch (err) {
      let status: 'fail' | 'blocked' = err instanceof StepAbort ? err.status : 'fail';
      let { detail, technical }: { detail: string; technical?: string } =
        err instanceof StepAbort ? { detail: err.message, technical: err.technical } : plainError(err);
      // Any failure might really be a bot wall: check before blaming the store.
      if (status === 'fail') {
        const challenge = await detectChallenge(this.page);
        if (challenge) {
          status = 'blocked';
          detail = challenge.plain;
          technical = [challenge.reason, technical].filter(Boolean).join('; ');
        }
      }
      this.record({ name, status, url: this.page.url(), durationMs: Date.now() - t0, detail, ...(technical ? { technical } : {}), screenshot: await this.shot(name) });
      if (critical) this.stopped = { status, at: name };
      await this.afterStep?.(name, false);
      return false;
    }
  }

  /** Navigate and convert bot walls / HTTP errors into the right step outcome. */
  async goto(url: string): Promise<Response | null> {
    const response = await this.page.goto(url, { waitUntil: 'domcontentloaded' });
    const challenge = await detectChallenge(this.page, response);
    if (challenge) throw new StepAbort('blocked', challenge.plain, challenge.reason);
    const status = response?.status() ?? 0;
    if (status >= 400) throw new StepAbort('fail', plainStatus(status), `${new URL(url).pathname} returned HTTP ${status}`);
    return response;
  }

  private async shot(name: string): Promise<string | undefined> {
    const file = `${this.shotPrefix}${String(++this.shotCount).padStart(2, '0')}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    try {
      await this.page.screenshot({ path: `${this.outDir}/${file}`, fullPage: false });
      return file;
    } catch {
      return undefined;
    }
  }
}
