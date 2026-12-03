import { services } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * The one-click leave link in daily-checks emails. Opening it removes the address from the list straight away
 * (no second click, no sign-in) and remembers that it left, so it is never emailed again.
 * POST is the same, for mail apps' own "Unsubscribe" button (List-Unsubscribe-Post, RFC 8058).
 * An unknown or already-used link gets the same answer, so a link reveals nothing about who is on the list.
 */
function leave(token: string) {
  if (/^[A-Za-z0-9_-]{10,64}$/.test(token)) services().mail.leave(token);
}

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  leave((await params).token);
  return Response.redirect(new URL('/left', req.url), 303);
}

export async function POST(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  leave((await params).token);
  return new Response("You've left the early-access list for daily checks.", { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
