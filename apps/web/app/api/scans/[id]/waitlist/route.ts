import { clientIp, services, waitlistCookie } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * "Not for me" under the daily-checks tick-box: { reason? }. Sign-ups come through the email form
 * (../email) when the box is ticked. Stored locally; a cookie remembers the answer for this report.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  const body = (await req.json().catch(() => ({}))) as { reason?: unknown };
  const r = services().scans.declineWaitlist(id, body.reason, clientIp(req.headers));
  if (!r.ok) return Response.json({ message: r.message }, { status: 400 });
  const res = Response.json({ ok: true });
  res.headers.append('set-cookie', `${waitlistCookie(id)}=declined; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  return res;
}
