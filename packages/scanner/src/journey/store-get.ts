import type { BrowserContext, Page } from 'playwright';

/** What the journey and checks need from a fetched URL (the product feed, /cart.js, robots.txt). */
export interface StoreResponse {
  ok(): boolean;
  status(): number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export type StoreGet = (url: string) => Promise<StoreResponse>;

/**
 * Fetches a store URL with the scan's own browser, in a background tab: same cookies (so /cart.js sees the cart),
 * same identification, and the same URL guard and pinned address as every page the journey opens. Playwright's
 * separate request client would bypass all three. Requests run one at a time, and the body is read before the
 * next one starts.
 */
export function browserGet(context: BrowserContext): StoreGet {
  let tab: Promise<Page> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  return (url) => {
    const run = queue.then(async (): Promise<StoreResponse> => {
      const page = await (tab ??= context.newPage());
      const res = await page.goto(url, { waitUntil: 'load', timeout: 15_000 });
      if (!res) throw new Error(`No response for ${url}`);
      const body = await res.text().catch(() => '');
      return {
        ok: () => res.ok(),
        status: () => res.status(),
        text: async () => body,
        json: async () => JSON.parse(body),
      };
    });
    queue = run.catch(() => undefined);
    return run;
  };
}
