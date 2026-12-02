import { expect, test } from '@playwright/test';
import { progressPercent } from '../lib/progress';

const at = (finished: number, runningMs?: number, done = false) => progressPercent({ finished, total: 7, runningMs, expectedStepMs: 6000, done });

test('the bar is finished steps out of 7', () => {
  expect(at(0)).toBe(0);
  expect(at(3)).toBeCloseTo((3 / 7) * 100, 5);
  expect(at(7)).toBe(100);
  expect(at(2, undefined, true)).toBe(100); // the scan finished (later steps not reached)
});

test('while a step runs the bar keeps moving, but never reaches the next step before it finishes', () => {
  const base = at(2);
  const next = at(3);
  let last = base;
  for (const ms of [0, 200, 1000, 3000, 6000, 20000, 120000]) {
    const p = at(2, ms);
    expect(p).toBeGreaterThanOrEqual(last);
    expect(p).toBeLessThan(next);
    last = p;
  }
  expect(at(2, 3000)).toBeGreaterThan(base + 1); // visibly moving within a few seconds
  expect(at(2, 120000)).toBeLessThanOrEqual(base + 0.9 * (next - base));
});

test('a step that finishes never makes the bar go backwards', () => {
  expect(at(3)).toBeGreaterThan(at(2, 600000));
});
