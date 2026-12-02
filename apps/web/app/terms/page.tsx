import type { Metadata } from 'next';
import { LegalPage } from '@/lib/legal';

export const dynamic = 'force-dynamic'; // read content/terms.md on each request
export const metadata: Metadata = { title: 'Terms of use · StoreCanary' };

export default function TermsPage() {
  return <LegalPage name="terms" fallbackTitle="Terms of use" />;
}
