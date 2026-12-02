/**
 * Progress bar position (0-100). Based on finished steps out of the total; while a step is running it eases
 * towards the next step (at most 90% of the way), so the bar keeps moving without ever claiming a step
 * finished before it has.
 */
export function progressPercent(p: { finished: number; total: number; runningMs?: number; expectedStepMs: number; done?: boolean }): number {
  if (p.done || p.finished >= p.total) return 100;
  const step = 100 / p.total;
  const base = p.finished * step;
  if (p.runningMs === undefined) return base;
  const within = 0.9 * (1 - Math.exp(-Math.max(0, p.runningMs) / Math.max(1000, p.expectedStepMs)));
  return base + within * step;
}
