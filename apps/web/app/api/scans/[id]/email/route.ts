import { clientIp, services, unlockCookie, waitlistCookie } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * The report's email form: { email, daily }. Stores the report email locally (no email is sent yet) and unlocks
 * the full report in this browser. With daily: true it also adds a monitoring waitlist sign-up.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  const body = (await req.json().catch(() => ({}))) as { email?: unknown; daily?: unknown };
  const r = services().scans.addLead(id, body.email, clientIp(req.headers), { daily: body.daily });
  if (!r.ok) return Response.json({ message: r.message }, { status: 400 });
  const res = Response.json({ ok: true, joinedWaitlist: r.joinedWaitlist });
  res.headers.append('set-cookie', `${unlockCookie(id)}=${r.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  if (r.joinedWaitlist) res.headers.append('set-cookie', `${waitlistCookie(id)}=joined; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  return res;
}
