import { expect, test } from '@playwright/test';
import { ownerEvidence, ownerReport, reportVerdict, scoreGrade, STATUS_LABEL } from '../src/report/view.js';
import type { ScanResult } from '../src/types.js';

const result: ScanResult = {
  storeUrl: 'https://shop.example/',
  platform: 'shopify',
  startedAt: '2026-12-02T10:00:00.000Z',
  durationMs: 31_000,
  device: 'mobile',
  steps: [
    { name: 'Home page', status: 'pass', durationMs: 900, detail: 'Loaded "Home"', screenshot: '01-home-page.png' },
    { name: 'Find a product', status: 'pass', durationMs: 7000, detail: 'Found "Shirt"', internalNote: 'Element found with AI assistance (call 1)' },
    { name: 'Add to cart', status: 'fail', durationMs: 2000, detail: 'Cart is still empty', screenshot: '03-add-to-cart.png' },
  ],
  checks: [
    { id: 'robots-ai', category: 'ai-readiness', label: 'robots.txt lets AI assistants read product pages', status: 'pass' },
    { id: 'lcp', category: 'speed-trust', label: 'Main content shows quickly', status: 'pass', detail: '1.2s' },
  ],
  findings: [
    { id: 'step-add-to-cart', category: 'checkout', severity: 'critical', title: '"Add to cart" does not work', fix: 'Undo recent changes.', evidence: 'Cart is still empty' },
    { id: 'robots', category: 'ai-readiness', severity: 'high', title: 'AI assistants are blocked', fix: 'Edit robots.txt.' },
    { id: 'returns', category: 'speed-trust', severity: 'low', title: 'No returns link', fix: 'Add one.' },
  ],
  metrics: { lcpMs: 1200 },
  aiNavigation: [{ step: 'Find a product', goal: 'find-product', pageUrl: 'https://shop.example/', model: 'm', outcome: 'used', durationMs: 900 }],
  score: 40,
  blocked: false,
  summary: 'A shopper can open a product page, but adding it to the cart does not work.',
  usage: { calls: 2, inputTokens: 900, outputTokens: 80 },
  summarySource: 'claude',
  summaryRejected: { words: 90, sentences: 4 },
  blockedRequests: [{ url: 'http://10.0.0.1/x.png', reason: 'private-address' }],
};

test('owner report: nothing developer-only is included (internal notes, AI log, usage, blocked requests)', () => {
  const v = ownerReport(result, { unlocked: true });
  const json = JSON.stringify(v);
  for (const secret of ['internalNote', 'AI assistance', 'aiNavigation', 'usage', 'inputTokens', 'blockedRequests', '10.0.0.1', 'summaryRejected', 'summarySource']) {
    expect(json, secret).not.toContain(secret);
  }
  expect(v.steps.map((s) => s.name)).toEqual(['Home page', 'Find a product', 'Add to cart']);
});

test('owner report, locked: only the most important finding is included; the rest are counted, not sent', () => {
  const v = ownerReport(result, { unlocked: false });
  expect(v.findings.map((f) => f.title)).toEqual(['"Add to cart" does not work']);
  expect(v.lockedFindings).toBe(2);
  expect(JSON.stringify(v)).not.toContain('AI assistants are blocked');
  expect(JSON.stringify(v)).not.toContain('Edit robots.txt');
});

test('owner report, unlocked: every finding, nothing locked', () => {
  const v = ownerReport(result, { unlocked: true });
  expect(v.findings).toHaveLength(3);
  expect(v.lockedFindings).toBe(0);
});

test('owner report groups the other checks under plain-English headings, in a fixed order', () => {
  const v = ownerReport(result, { unlocked: true });
  expect(v.checkGroups.map((g) => g.title)).toEqual(['Can AI assistants shop here?', 'Speed and trust']);
});

test('labels and grades match the HTML report', () => {
  expect(STATUS_LABEL).toEqual({ pass: 'Pass', fail: 'Problem', blocked: 'Blocked', skipped: 'Not reached' });
  expect([scoreGrade(100), scoreGrade(85), scoreGrade(84), scoreGrade(60), scoreGrade(59)]).toEqual(['good', 'good', 'ok', 'ok', 'bad']);
});

test('"What we saw" is left out when it only repeats the title or the fix', () => {
  const f = (title: string, fix: string, evidence?: string) => ({ id: 'x', category: 'checkout' as const, severity: 'high' as const, title, fix, evidence });
  expect(ownerEvidence(f('Shipping cost only appears at checkout', 'Show it earlier.', 'Cart page text'))).toBe('Cart page text');
  expect(ownerEvidence(f('No returns link', 'Add one.', 'No returns link.'))).toBeUndefined(); // same as the title
  expect(ownerEvidence(f('Slow', 'Your product pages are missing: price. Add it.', 'your product pages are missing: price'))).toBeUndefined(); // inside the fix
  expect(ownerEvidence(f('A', 'B', '  '))).toBeUndefined();
  expect(ownerEvidence(f('A', 'B'))).toBeUndefined();

  const r = ownerReport({ ...result, findings: [f('"Add to cart" does not work', 'Undo recent changes.', '"Add to cart" does not work')] }, { unlocked: true });
  expect(r.findings[0].evidence).toBeUndefined();
});

test.describe('verdict next to the score', () => {
  type Step = ScanResult['steps'][number];
  const step = (name: string, status: Step['status']): Step => ({ name, status, durationMs: 1 });
  const all = (last: Step['status']) => [step('Home page', 'pass'), step('Add to cart', 'pass'), step('Checkout', last)];
  const with_ = (o: Partial<ScanResult>): ScanResult => ({ ...result, findings: [], blocked: false, steps: all('pass'), ...o });

  test('85 and above: Looking good (green)', () => {
    expect(reportVerdict(with_({ score: 85 }))).toEqual({ label: 'Looking good', tone: 'good' });
    expect(reportVerdict(with_({ score: 100 }))).toEqual({ label: 'Looking good', tone: 'good' });
  });
  test('60 to 84: Worth fixing (amber)', () => {
    expect(reportVerdict(with_({ score: 84 }))).toEqual({ label: 'Worth fixing', tone: 'ok' });
    expect(reportVerdict(with_({ score: 60 }))).toEqual({ label: 'Worth fixing', tone: 'ok' });
  });
  test("under 60 before checkout: Urgent: customers can't buy (red)", () => {
    const broken = [step('Home page', 'pass'), step('Add to cart', 'fail'), step('Checkout', 'skipped')];
    expect(reportVerdict(with_({ score: 40, steps: broken }))).toEqual({ label: "Urgent: customers can't buy", tone: 'bad' });
  });
  test('under 60 but checkout was reached: Needs attention (red)', () => {
    expect(reportVerdict(with_({ score: 59 }))).toEqual({ label: 'Needs attention', tone: 'bad' });
    expect(reportVerdict(with_({ score: 40, steps: all('fail') }))).toEqual({ label: 'Needs attention', tone: 'bad' });
  });
  test('any urgent finding counts as urgent, whatever the score', () => {
    const urgent = { ...result.findings[0] };
    const broken = [step('Home page', 'pass'), step('Add to cart', 'fail'), step('Checkout', 'skipped')];
    expect(reportVerdict(with_({ score: 90, findings: [urgent], steps: broken }))).toEqual({ label: "Urgent: customers can't buy", tone: 'bad' });
    expect(reportVerdict(with_({ score: 90, findings: [urgent] }))).toEqual({ label: 'Needs attention', tone: 'bad' });
  });
  test("bot protection stopping us is never \"customers can't buy\"", () => {
    const stopped = [step('Home page', 'pass'), step('Add to cart', 'blocked'), step('Checkout', 'skipped')];
    expect(reportVerdict(with_({ score: 40, blocked: true, steps: stopped }))).toEqual({ label: 'Needs attention', tone: 'bad' });
  });
  test('ownerReport carries the verdict, worked out from every finding even when locked', () => {
    const r = ownerReport(result, { unlocked: false });
    expect(r.verdict).toBe("Urgent: customers can't buy");
    expect(r.grade).toBe('bad');
  });
});
