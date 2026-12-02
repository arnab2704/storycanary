import type { Metadata } from 'next';
import { LegalPage } from '@/lib/legal';

export const dynamic = 'force-dynamic'; // read content/privacy.md on each request
export const metadata: Metadata = { title: 'Privacy policy · StoreCanary' };

export default function PrivacyPage() {
  return <LegalPage name="privacy" fallbackTitle="Privacy policy" />;
}
