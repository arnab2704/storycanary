/**
 * Page-view counting, done on the server when a page is rendered. No cookies, no IP addresses and nothing about
 * the visitor is stored: only a total per page per day. These are page views, not unique visitors.
 */
import { headers } from 'next/headers';
import { services } from './server';
import { isPageView } from './page-view';
import type { PageName } from './store';

/** Call from a page's server component. Never throws: counting must not break the page. */
export async function countView(page: PageName, pathname: string): Promise<void> {
  const h = await headers(); // outside the try: Next's own signals from headers() must not be swallowed
  try {
    if (isPageView(h, pathname)) services().store.countView(page, Date.now());
  } catch (err) {
    console.warn(`[visits] not counted: ${(err as Error).message}`);
  }
}
