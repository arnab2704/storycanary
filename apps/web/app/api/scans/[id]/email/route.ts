import { clientIp, services, unlockCookie } from '@/lib/server';

export const dynamic = 'force-dynamic';

/** Email gate: stores the lead locally (no email is sent yet) and unlocks the full report in this browser. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  const body = (await req.json().catch(() => ({}))) as { email?: unknown };
  const r = services().scans.addLead(id, body.email, clientIp(req.headers));
  if (!r.ok) return Response.json({ message: r.message }, { status: 400 });
  const res = Response.json({ ok: true });
  res.headers.append('set-cookie', `${unlockCookie(id)}=${r.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  return res;
}
