import { clientIp, services, waitlistCookie } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * Monitoring waitlist (Phase 0): { choice: 'join', email } or { choice: 'decline', reason? }.
 * Stored locally, apart from report emails; nothing is sent. A cookie remembers the answer for this report.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  const body = (await req.json().catch(() => ({}))) as { choice?: unknown; email?: unknown; reason?: unknown };
  const ip = clientIp(req.headers);
  const r =
    body.choice === 'join'
      ? services().scans.joinWaitlist(id, body.email, ip)
      : body.choice === 'decline'
        ? services().scans.declineWaitlist(id, body.reason, ip)
        : { ok: false as const, message: 'Please try again.' };
  if (!r.ok) return Response.json({ message: r.message }, { status: 400 });
  const res = Response.json({ ok: true });
  res.headers.append('set-cookie', `${waitlistCookie(id)}=${body.choice === 'join' ? 'joined' : 'declined'}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  return res;
}
