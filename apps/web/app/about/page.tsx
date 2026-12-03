import type { Metadata } from 'next';
import { siteInfo } from '@/lib/config';
import { aboutTitle } from '@/lib/about';
import { AboutContent } from './about-content';

export const dynamic = 'force-dynamic'; // read the contact and operator settings when the page is served

// Static, not generateMetadata: on a dynamic page that streams in later and leaves the layout's description too.
const title = aboutTitle(siteInfo());
export const metadata: Metadata = { title, description: title };

export default function AboutPage() {
  return <AboutContent site={siteInfo()} />;
}
