import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'You have left the list · StoreCanary', robots: { index: false } };

export default function LeftPage() {
  return (
    <section className="panel">
      <h1>You&apos;ve left the list</h1>
      <p>You&apos;re no longer on the early-access list for daily checks, and we won&apos;t email this address again.</p>
      <p>
        Your report links still work. <Link href="/">Check a store</Link>
      </p>
    </section>
  );
}
