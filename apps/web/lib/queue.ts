/**
 * Job queue interface plus an in-process implementation: at most `max` jobs run at once, the rest wait in order.
 * Swap for BullMQ/Redis later by implementing JobQueue; the scan service only uses this interface.
 */
export type JobHandler = (id: string) => Promise<void>;

export interface JobQueue {
  enqueue(id: string): void;
  /** 0 while running, 1..n while waiting (1 = next), undefined when not in the queue. */
  position(id: string): number | undefined;
  /** Resolves when nothing is running or waiting (tests, shutdown). */
  idle(): Promise<void>;
}

export class InProcessQueue implements JobQueue {
  private readonly waiting: string[] = [];
  private readonly active = new Set<string>();
  private idleWaiters: (() => void)[] = [];

  constructor(
    private readonly handler: JobHandler,
    private readonly max = 2,
  ) {}

  enqueue(id: string): void {
    if (this.active.has(id) || this.waiting.includes(id)) return;
    this.waiting.push(id);
    this.pump();
  }

  position(id: string): number | undefined {
    if (this.active.has(id)) return 0;
    const i = this.waiting.indexOf(id);
    return i < 0 ? undefined : i + 1;
  }

  get runningCount(): number {
    return this.active.size;
  }

  idle(): Promise<void> {
    if (!this.active.size && !this.waiting.length) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  private pump() {
    while (this.active.size < this.max && this.waiting.length) {
      const id = this.waiting.shift()!;
      this.active.add(id);
      // A failing handler must never stop the queue.
      void this.handler(id)
        .catch(() => undefined)
        .finally(() => {
          this.active.delete(id);
          this.pump();
          if (!this.active.size && !this.waiting.length) {
            const w = this.idleWaiters;
            this.idleWaiters = [];
            w.forEach((f) => f());
          }
        });
    }
  }
}
