import Link from 'next/link';

export default function NotFound() {
  return (
    <section>
      <h1>We couldn&apos;t find that page</h1>
      <p>The link may be wrong, or the report may have been removed.</p>
      <Link className="btn secondary" href="/" prefetch={false} style={{ width: 'auto' }}>
        Check a store
      </Link>
    </section>
  );
}
