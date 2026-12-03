import type { Metadata } from 'next';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Leave the list · StoreCanary', robots: { index: false } };

/**
 * The leave link in emails. Opening it changes nothing (email scanners open links on their own); the buttons
 * POST to /api/leave/<token>. The page looks the same for any token, so it reveals nothing about who is on the list.
 */
export default async function LeavePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const action = `/api/leave/${encodeURIComponent(token)}`;
  return (
    <section className="panel leave">
      <h1>Leave the daily-checks list?</h1>
      <p>You&apos;ll stop getting emails about daily checks. If you ask for a store report later, we&apos;ll still email it to you.</p>
      <form method="post" action={action}>
        <input type="hidden" name="scope" value="list" />
        <button className="btn" type="submit">
          Leave the list
        </button>
      </form>
      <form method="post" action={action} className="stop-all">
        <input type="hidden" name="scope" value="all" />
        <p>Or stop every email from StoreCanary, including reports you ask for.</p>
        <button className="btn secondary" type="submit">
          Stop all emails from StoreCanary
        </button>
      </form>
    </section>
  );
}
