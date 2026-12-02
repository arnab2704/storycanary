import { expect, test } from '@playwright/test';
import { findingsFromSteps } from '../src/checks/index.js';
import { score, sortFindings } from '../src/report/score.js';
import { SUMMARY_MAX_TOKENS, SUMMARY_SYSTEM_PROMPT, journeyProgress, summaryFacts, templateSummary, writeSummary, type SummaryClient } from '../src/report/summary.js';
import { renderHtml } from '../src/report/html.js';
import type { Finding, ScanFacts, ScanResult, Status, StepResult } from '../src/types.js';

const NAMES = ['Home page', 'Find a product', 'Search', 'Product page', 'Add to cart', 'Cart', 'Checkout'];

/** Build a result from step statuses in journey order (missing ones are skipped). */
function result(statuses: Partial<Record<string, Status>>, extra: Finding[] = []): ScanFacts {
  const steps: StepResult[] = NAMES.map((name) => ({ name, status: statuses[name] ?? 'skipped', durationMs: 1, detail: `${name} detail` }));
  const blocked = steps.some((s) => s.status === 'blocked');
  const findings = sortFindings([...findingsFromSteps(steps), ...extra]);
  return {
    storeUrl: 'https://example.test', platform: 'shopify', startedAt: '', durationMs: 1, device: 'mobile',
    steps, checks: [], findings, metrics: {}, score: score(findings), blocked,
  };
}
const passTo = (last: string): Partial<Record<string, Status>> => Object.fromEntries(NAMES.slice(0, NAMES.indexOf(last) + 1).map((n) => [n, 'pass']));
const BOT_WALL: Finding = { id: 'bot-wall', category: 'ai-readiness', severity: 'high', title: 'Your bot protection blocked our test shopper', fix: '' };

test('Find a product fails: says how far a shopper got, never that they can reach checkout', () => {
  const s = templateSummary(result({ 'Home page': 'pass', 'Find a product': 'fail' }));
  expect(s).toContain("A shopper can browse your store but can't find a product to buy");
  expect(s).toContain('We could not find any product to buy');
  expect(s).not.toMatch(/can reach checkout/i);
});

test('Search fails but checkout passes: shopper can reach checkout, search is the thing to fix', () => {
  const s = templateSummary(result({ ...passTo('Checkout'), Search: 'fail' }));
  expect(s).toMatch(/A shopper can reach checkout/);
  expect(s).toContain('Search did not return products');
});

test('blocked at the cart: blames bot protection, says how far a shopper got, never claims checkout works', () => {
  const s = templateSummary(result({ ...passTo('Add to cart'), Cart: 'blocked' }, [BOT_WALL]));
  expect(s).toContain('bot protection');
  expect(s).toContain('as far as adding a product to the cart');
  expect(s).not.toMatch(/can reach checkout|is broken/i);
});

test('every way of not finishing checkout avoids "can reach checkout"', () => {
  for (const stop of ['Home page', 'Find a product', 'Product page', 'Add to cart', 'Cart', 'Checkout']) {
    const before = NAMES[NAMES.indexOf(stop) - 1];
    for (const status of ['fail', 'blocked', 'skipped'] as const) {
      const r = result({ ...(before ? passTo(before) : {}), [stop]: status }, status === 'blocked' ? [BOT_WALL] : []);
      expect(journeyProgress(r.steps).reachedCheckout, `${stop} ${status}`).toBe(false);
      expect(templateSummary(r), `${stop} ${status}`).not.toMatch(/can reach checkout/i);
    }
  }
});

test('Claude summary prompt states the checkout rule and gets the journey facts', () => {
  expect(SUMMARY_SYSTEM_PROMPT).toMatch(/reachedCheckout/);
  expect(SUMMARY_SYSTEM_PROMPT).toMatch(/never say .*checkout/i);
  expect(journeyProgress(result({ ...passTo('Product page'), 'Add to cart': 'fail' }).steps)).toEqual({ reachedCheckout: false, furthestStep: 'Product page', stoppedAt: 'Add to cart', stoppedStatus: 'fail' });
  expect(journeyProgress(result(passTo('Checkout')).steps)).toEqual({ reachedCheckout: true, furthestStep: 'Checkout' });
});

// --- Who wrote the summary: Claude, or the template (and why) -----------------------------------

type FakeReply = { content: Array<{ type: 'text'; text: string }>; stop_reason: string; usage?: { input_tokens: number; output_tokens: number } } | Error;
/** Fake Anthropic client: returns (or throws) the given reply and records the request. */
function fakeClient(reply: FakeReply) {
  const requests: Record<string, unknown>[] = [];
  const client = {
    messages: {
      create: async (params: Record<string, unknown>) => {
        requests.push(params);
        if (reply instanceof Error) throw reply;
        return reply;
      },
    },
  } as unknown as SummaryClient;
  return { client, requests };
}
const text = (t: string, stop_reason = 'end_turn'): FakeReply => ({ content: [{ type: 'text', text: t }], stop_reason });
/** Reached checkout with one low finding: there is something to explain, so Claude is asked. */
const SHIPPING: Finding = { id: 'shipping-early', category: 'speed-trust', severity: 'low', title: 'Shipping cost only appears at checkout', fix: '' };
const WITH_ISSUE = () => result(passTo('Checkout'), [SHIPPING]);

test('Claude summary is used when the reply is complete', async () => {
  const { client, requests } = fakeClient(text('A customer can buy from you right now.'));
  expect(await writeSummary(WITH_ISSUE(), { client })).toEqual({
    summary: 'A customer can buy from you right now.',
    summarySource: 'claude',
    usage: { calls: 1, inputTokens: 0, outputTokens: 0 }, // this fake reply carries no usage block
  });
  expect(requests[0]).toMatchObject({ max_tokens: SUMMARY_MAX_TOKENS, output_config: { effort: 'low' } });
  expect(SUMMARY_MAX_TOKENS).toBe(1024);
});

test('fallback reason: no-api-key', async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    expect(await writeSummary(WITH_ISSUE())).toMatchObject({ summarySource: 'template', summaryFallbackReason: 'no-api-key', summary: templateSummary(WITH_ISSUE()) });
  } finally {
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  }
});

test('fallback reason: api-error', async () => {
  const { client } = fakeClient(new Error('529 overloaded'));
  expect(await writeSummary(WITH_ISSUE(), { client })).toMatchObject({ summarySource: 'template', summaryFallbackReason: 'api-error' });
});

test('fallback reason: empty-response (blank text, no text block, or a refusal)', async () => {
  for (const reply of [text('   '), { content: [], stop_reason: 'end_turn' }, text('', 'refusal')] as FakeReply[]) {
    expect(await writeSummary(WITH_ISSUE(), { client: fakeClient(reply).client })).toMatchObject({ summarySource: 'template', summaryFallbackReason: 'empty-response' });
  }
});

test('fallback reason: truncated (stop_reason max_tokens), even when some text came back', async () => {
  const { client } = fakeClient(text('A customer can reach check', 'max_tokens'));
  const s = await writeSummary(WITH_ISSUE(), { client });
  expect(s).toMatchObject({ summarySource: 'template', summaryFallbackReason: 'truncated' });
  expect(s.summary).toBe(templateSummary(WITH_ISSUE())); // the cut-off text is discarded
});

test('--no-ai: template, and Claude is never called', async () => {
  const { client, requests } = fakeClient(text('should not be used'));
  expect(await writeSummary(WITH_ISSUE(), { noAi: true, client })).toMatchObject({ summarySource: 'template', summaryFallbackReason: 'ai-disabled' });
  expect(requests).toHaveLength(0);
});

test('summary usage: tokens counted from the reply; a failed call counts with 0 tokens; nothing sent counts 0', async () => {
  const withUsage = { ...text('All good.'), usage: { input_tokens: 812, output_tokens: 57 } } as FakeReply;
  expect((await writeSummary(WITH_ISSUE(), { client: fakeClient(withUsage).client })).usage).toEqual({ calls: 1, inputTokens: 812, outputTokens: 57 });
  const truncated = { ...text('cut', 'max_tokens'), usage: { input_tokens: 800, output_tokens: 1024 } } as FakeReply;
  expect((await writeSummary(WITH_ISSUE(), { client: fakeClient(truncated).client })).usage).toEqual({ calls: 1, inputTokens: 800, outputTokens: 1024 });
  expect((await writeSummary(WITH_ISSUE(), { client: fakeClient(new Error('500')).client })).usage).toEqual({ calls: 1, inputTokens: 0, outputTokens: 0 });
  expect((await writeSummary(WITH_ISSUE(), { noAi: true })).usage).toEqual({ calls: 0, inputTokens: 0, outputTokens: 0 });
});

// --- Length and wording rules for Claude's summary ----------------------------------------------

test('prompt: at most 3 sentences and 45 words, no mention of internal tooling', () => {
  expect(SUMMARY_SYSTEM_PROMPT).toMatch(/at most 3 sentences and 45 words/i);
  expect(SUMMARY_SYSTEM_PROMPT).toMatch(/never mention .*(tool|scanner)/i);
});

test('fallback reason: too-long (over 3 sentences, or over 80 words)', async () => {
  const fourSentences = 'You can sell. Checkout works. Search works. Speed is fine.';
  const eightyOneWords = `Customers can buy from you right now ${'and things look fine '.repeat(18)}overall today.`;
  expect(eightyOneWords.split(/\s+/).filter(Boolean)).toHaveLength(81);
  for (const reply of [fourSentences, eightyOneWords]) {
    const s = await writeSummary(WITH_ISSUE(), { client: fakeClient(text(reply)).client });
    expect(s, reply).toMatchObject({ summarySource: 'template', summaryFallbackReason: 'too-long', summary: templateSummary(WITH_ISSUE()) });
  }
});

test('a 3-sentence, 80-word reply is accepted; prices with decimals are not sentence breaks', async () => {
  const ok = `Customers can buy from you right now, and your £45.00 linen shirt goes through to checkout. ${'Everything else looks fine '.repeat(14).trim()} today. Fix nothing urgent.`;
  expect(ok.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(80);
  expect(await writeSummary(WITH_ISSUE(), { client: fakeClient(text(ok)).client })).toMatchObject({ summarySource: 'claude', summary: ok });
});

test('summary facts never include internal notes', () => {
  const r = result(passTo('Checkout'));
  r.steps[1].internalNote = 'Found with AI assistance: update selectors for this theme';
  const facts = JSON.stringify(summaryFacts(r));
  expect(facts).not.toMatch(/AI assistance|internalNote/);
  expect(facts).toContain('Find a product');
});

test('not-needed: checkout reached and nothing to fix, so Claude is never called', async () => {
  const { client, requests } = fakeClient(text('should not be used'));
  const clean = result(passTo('Checkout'));
  expect(await writeSummary(clean, { client })).toEqual({
    summary: 'A shopper can find a product, add it to the cart and reach checkout without problems. No issues found.',
    summarySource: 'template',
    summaryFallbackReason: 'not-needed',
    usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
  });
  expect(requests).toHaveLength(0);
  // Something to explain (a finding, or checkout not reached) still goes to Claude.
  for (const r of [WITH_ISSUE(), result({ 'Home page': 'pass', 'Find a product': 'fail' })]) {
    const f = fakeClient(text('Explained.'));
    expect((await writeSummary(r, { client: f.client })).summarySource).toBe('claude');
    expect(f.requests).toHaveLength(1);
  }
});

test('too-long: the rejected reply is measured (word and sentence counts) but its text is never kept', async () => {
  const reply = 'You can sell. Checkout works. Search works. Speed is fine and the shirt costs £45.00.';
  const s = await writeSummary(WITH_ISSUE(), { client: fakeClient(text(reply)).client });
  expect(s).toMatchObject({ summaryFallbackReason: 'too-long', summaryRejected: { words: 15, sentences: 4 } });
  expect(JSON.stringify(s)).not.toContain('Checkout works');
});

test('technical details show the rejected summary counts for the developer', () => {
  const r: ScanResult = {
    ...WITH_ISSUE(), summary: templateSummary(WITH_ISSUE()), summarySource: 'template', summaryFallbackReason: 'too-long',
    summaryRejected: { words: 92, sentences: 4 }, usage: { calls: 1, inputTokens: 600, outputTokens: 150 },
  };
  const [owner, tech] = renderHtml(r).split('id="technical-details"');
  expect(tech).toContain("Claude's summary was not used (too-long): it had 92 words and 4 sentences (limits: 80 words, 3 sentences).");
  expect(owner).not.toContain('92 words');
});
