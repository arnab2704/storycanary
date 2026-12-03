import type { Metadata } from 'next';
import Link from 'next/link';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Done · StoreCanary', robots: { index: false } };

export default async function LeftPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const all = (await searchParams).all === '1';
  return (
    <section className="panel">
      {all ? (
        <>
          <h1>We won&apos;t email you again</h1>
          <p>You&apos;ve left the daily-checks list, and we won&apos;t send this address any more emails, including store reports.</p>
        </>
      ) : (
        <>
          <h1>You&apos;ve left the list</h1>
          <p>You&apos;re no longer on the early-access list for daily checks. If you ask for a store report later, we&apos;ll still email it to you.</p>
        </>
      )}
      <p>
        Your report links still work. <Link href="/">Check a store</Link>
      </p>
    </section>
  );
}
