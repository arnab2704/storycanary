import Anthropic from '@anthropic-ai/sdk';
import { MODEL, thinkingParams } from '../model.js';
import type { ScanFacts, Status, StepResult } from '../types.js';

/** The steps a shopper must get through to buy, in order. Search is optional and not part of it. */
const JOURNEY = ['Home page', 'Find a product', 'Product page', 'Add to cart', 'Cart', 'Checkout'];

/** What a shopper can't do, keyed by the first essential step that failed. */
const STOPPED_AT: Record<string, string> = {
  'Home page': "Your store's home page did not load for us, so a shopper can't buy anything right now",
  'Find a product': "A shopper can browse your store but can't find a product to buy",
  'Product page': "A shopper can find a product but can't add it to the cart from the product page",
  'Add to cart': "A shopper can open a product page, but adding it to the cart doesn't work",
  Cart: "A shopper can add a product to the cart, but can't get from the cart page to checkout",
  Checkout: "A shopper can reach the cart, but checkout doesn't open",
};

/** How far a shopper got, keyed by the last essential step that passed. */
const GOT_AS_FAR: Record<string, string> = {
  none: 'no further than trying to open your home page',
  'Home page': 'as far as your home page',
  'Find a product': 'as far as choosing a product',
  'Product page': 'as far as a product page',
  'Add to cart': 'as far as adding a product to the cart',
  Cart: 'as far as the cart',
};

export interface JourneyProgress {
  /** True only when the Checkout step passed. */
  reachedCheckout: boolean;
  /** Last essential step that passed, if any. */
  furthestStep?: string;
  /** First essential step that did not pass, and how it ended. */
  stoppedAt?: string;
  stoppedStatus?: Status;
}

export function journeyProgress(steps: StepResult[]): JourneyProgress {
  let furthestStep: string | undefined;
  for (const name of JOURNEY) {
    const status = steps.find((s) => s.name === name)?.status ?? 'skipped';
    if (status !== 'pass') return { reachedCheckout: false, ...(furthestStep ? { furthestStep } : {}), stoppedAt: name, stoppedStatus: status };
    furthestStep = name;
  }
  return { reachedCheckout: true, furthestStep };
}

const issues = (n: number, suffix = 'in total') => `${n} issue${n === 1 ? '' : 's'} found ${suffix}`;

/** Deterministic fallback, used when no API key is set or the API call fails. */
export function templateSummary(r: ScanFacts): string {
  const p = journeyProgress(r.steps);
  const n = r.findings.length;
  const gotAsFar = GOT_AS_FAR[p.furthestStep ?? 'none'];

  if (!p.reachedCheckout) {
    if (r.blocked || p.stoppedStatus === 'blocked') {
      return `Our test shopper got ${gotAsFar} before your store's bot protection stopped it, so we could not check the rest of the way to checkout. AI shopping assistants are probably being stopped too. ${issues(n, 'so far')}.`;
    }
    if (p.stoppedStatus === 'fail') {
      const stepFinding = r.findings.find((f) => f.id === `step-${p.stoppedAt!.toLowerCase().replace(/\s+/g, '-')}`) ?? r.findings[0];
      const urgent = r.findings.some((f) => f.severity === 'critical') ? 'Urgent: ' : '';
      return `${urgent}${STOPPED_AT[p.stoppedAt!]}. Fix this first: ${stepFinding?.title ?? 'see the steps below'} (${issues(n)}).`;
    }
    // Skipped: the scan stopped early (e.g. ran out of time) without a store problem at this step.
    return `We could not finish checking your store: our test shopper got ${gotAsFar} before the check stopped, so we can't yet say whether a customer can complete a purchase. ${issues(n)}.`;
  }

  const critical = r.findings.filter((f) => f.severity === 'critical');
  if (critical.length) return `Urgent: ${critical[0].title}. Fix this first (${issues(n)}).`;
  if (!n) return 'A shopper can find a product, add it to the cart and reach checkout without problems. No issues found.';
  return `A shopper can reach checkout, but we found ${n} issue${n === 1 ? '' : 's'} that may be costing you sales. Start with this one: ${r.findings[0].title}.`;
}

export const SUMMARY_SYSTEM_PROMPT =
  'You write the opening paragraph of a store health report for a small online store owner who is not technical. ' +
  'Use only the facts given. Plain English, no jargon (no "CTA", "LCP", "JSON-LD", "funnel"). ' +
  'Write at most 3 sentences and 45 words in total. Say how far a customer can get right now, then the single most important fix. ' +
  'Talk only about the store. Never mention our scanner, test shopper tools, automation, AI, selectors or how the check was done. ' +
  'Checkout rule: only say that a customer can reach checkout or can buy if reachedCheckout is true. ' +
  'If reachedCheckout is false, never say or suggest that a customer can reach checkout; say how far they got instead, ' +
  'using furthestStep (the last step that worked) and stoppedAt (the step that did not). ' +
  'If the run was blocked by bot protection, say so and do not claim the store or checkout is broken.';

export type SummaryFallbackReason = 'ai-disabled' | 'not-needed' | 'no-api-key' | 'api-error' | 'empty-response' | 'truncated' | 'too-long';

/** Hard limits on Claude's reply; the prompt asks for less (45 words) to leave headroom. */
export const SUMMARY_MAX_SENTENCES = 3;
export const SUMMARY_MAX_WORDS = 80;

/** Sentences end at . ! or ? followed by a space or the end; "£45.00" and "e.g" inside words are not breaks. */
const sentenceCount = (t: string) => t.split(/[.!?]+(?=\s|$)/).filter((s) => s.trim()).length;
const wordCount = (t: string) => t.split(/\s+/).filter(Boolean).length;

/** What Claude sees when writing the summary: owner-facing facts only (never internal notes or AI logs). */
export function summaryFacts(r: ScanFacts) {
  return {
    ...journeyProgress(r.steps),
    score: r.score,
    blocked: r.blocked,
    steps: r.steps.map((s) => ({ step: s.name, status: s.status, detail: s.detail })),
    findings: r.findings.map((f) => ({ severity: f.severity, title: f.title })),
  };
}

export interface SummaryResult {
  summary: string;
  summarySource: 'claude' | 'template';
  /** Why the template was used instead of Claude. */
  summaryFallbackReason?: SummaryFallbackReason;
  /** For a too-long reply: its size only. The rejected text itself is never kept. */
  summaryRejected?: { words: number; sentences: number };
}

/** Token use of the summary call; calls is 0 when nothing was sent. A failed call counts, with 0 tokens. */
export interface SummaryUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

/** The part of the Anthropic client writeSummary uses; tests pass a fake. */
export interface SummaryClient {
  messages: {
    create(
      params: Anthropic.MessageCreateParamsNonStreaming,
    ): Promise<Pick<Anthropic.Message, 'content' | 'stop_reason'> & { usage?: Pick<Anthropic.Usage, 'input_tokens' | 'output_tokens'> }>;
  };
}

export const SUMMARY_MAX_TOKENS = 1024;

export async function writeSummary(
  r: ScanFacts,
  opts: { noAi?: boolean; client?: SummaryClient } = {},
): Promise<SummaryResult & { usage: SummaryUsage }> {
  const usage: SummaryUsage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  const template = (summaryFallbackReason: SummaryFallbackReason) => ({ summary: templateSummary(r), summarySource: 'template' as const, summaryFallbackReason, usage });
  if (opts.noAi) return template('ai-disabled');
  // Nothing to explain: checkout works and there are no findings. Claude is only called when there is.
  if (journeyProgress(r.steps).reachedCheckout && r.findings.length === 0) return template('not-needed');
  if (!opts.client && !process.env.ANTHROPIC_API_KEY) return template('no-api-key');
  try {
    const client: SummaryClient = opts.client ?? new Anthropic();
    const facts = summaryFacts(r);
    usage.calls = 1;
    const msg = await client.messages.create({
      model: MODEL,
      max_tokens: SUMMARY_MAX_TOKENS,
      ...thinkingParams(MODEL),
      output_config: { effort: 'low' },
      system: SUMMARY_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: JSON.stringify(facts) }],
    });
    usage.inputTokens = msg.usage?.input_tokens ?? 0;
    usage.outputTokens = msg.usage?.output_tokens ?? 0;
    // A cut-off summary may stop mid-sentence or before the checkout caveat: never show it.
    if (msg.stop_reason === 'max_tokens') return template('truncated');
    const text = msg.stop_reason === 'refusal' ? '' : msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
    if (!text) return template('empty-response');
    const words = wordCount(text);
    const sentences = sentenceCount(text);
    if (sentences > SUMMARY_MAX_SENTENCES || words > SUMMARY_MAX_WORDS) return { ...template('too-long'), summaryRejected: { words, sentences } };
    return { summary: text, summarySource: 'claude', usage };
  } catch (err) {
    console.warn(`[summary] Claude call failed, using template: ${(err as Error).message}`);
    return template('api-error');
  }
}
