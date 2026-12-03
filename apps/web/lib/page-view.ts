/** Decides whether a request is a person viewing a page. Pure, so unit tests can load it without Next. */

/** Crawlers, link previews, headless browsers, command-line tools and our own scanner are not visits. */
const NOT_A_PERSON = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|curl|wget|python|node-fetch|undici|storecanary/i;

/**
 * Whether this request is a person viewing `pathname`. Skipped: link prefetches, robots and tools, and the page
 * refreshing itself in place (for example after the email form unlocks the report), which is not a new view.
 * Links to counted pages use prefetch={false}, because Next strips the prefetch header before the page sees it.
 */
export function isPageView(h: Headers, pathname: string): boolean {
  if (h.get('next-router-prefetch') || /prefetch/i.test(h.get('sec-purpose') ?? h.get('purpose') ?? '')) return false;
  const ua = h.get('user-agent') ?? '';
  if (!ua || NOT_A_PERSON.test(ua)) return false;
  // An in-app navigation is a fetch, not a document load (Next removes its own router headers before the page
  // sees them, so the browser's Sec-Fetch-Dest is what tells them apart). From the same page, it is the page
  // refreshing itself. A full reload is a document load, and counts.
  if (h.get('rsc') || h.get('sec-fetch-dest') === 'empty') {
    try {
      if (new URL(h.get('referer') ?? '').pathname === pathname) return false;
    } catch {
      // no referer: count it
    }
  }
  return true;
}
