import type { Page, Response } from 'playwright';
import { detectChallenge } from '../detect/challenge.js';
import type { StepResult } from '../types.js';

export class StepAbort extends Error {
  constructor(public readonly status: 'fail' | 'blocked', message: string) {
    super(message);
  }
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

/** What a passing step reports: an owner-facing detail and, optionally, a developer-only note. */
export interface StepOutcome {
  detail?: string;
  internalNote?: string;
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
  ) {}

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
      this.steps.push({ name, status: 'skipped', durationMs: 0, detail: `Skipped because "${this.stopped.at}" did not pass` });
      return false;
    }
    const t0 = Date.now();
    try {
      const out = await fn();
      const { detail, internalNote } = typeof out === 'object' ? out : { detail: out ?? undefined, internalNote: undefined };
      this.steps.push({
        name, status: 'pass', url: this.page.url(), durationMs: Date.now() - t0, detail,
        ...(internalNote ? { internalNote } : {}),
        screenshot: await this.shot(name),
      });
      await this.afterStep?.(name, true);
      return true;
    } catch (err) {
      let status: 'fail' | 'blocked' = err instanceof StepAbort ? err.status : 'fail';
      let detail = err instanceof Error ? err.message.split('\n')[0] : String(err);
      // Any failure might really be a bot wall: check before blaming the store.
      if (status === 'fail') {
        const challenge = await detectChallenge(this.page);
        if (challenge) {
          status = 'blocked';
          detail = challenge.reason;
        }
      }
      this.steps.push({ name, status, url: this.page.url(), durationMs: Date.now() - t0, detail, screenshot: await this.shot(name) });
      if (critical) this.stopped = { status, at: name };
      await this.afterStep?.(name, false);
      return false;
    }
  }

  /** Navigate and convert bot walls / HTTP errors into the right step outcome. */
  async goto(url: string): Promise<Response | null> {
    const response = await this.page.goto(url, { waitUntil: 'domcontentloaded' });
    const challenge = await detectChallenge(this.page, response);
    if (challenge) throw new StepAbort('blocked', challenge.reason);
    const status = response?.status() ?? 0;
    if (status >= 400) throw new StepAbort('fail', `Page returned HTTP ${status}`);
    return response;
  }

  private async shot(name: string): Promise<string | undefined> {
    const file = `${String(++this.shotCount).padStart(2, '0')}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    try {
      await this.page.screenshot({ path: `${this.outDir}/${file}`, fullPage: false });
      return file;
    } catch {
      return undefined;
    }
  }
}
