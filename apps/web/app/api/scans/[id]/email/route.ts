import { loadReport } from '@/lib/report';
import { clientIp, emailedCookie, services, unlockCookie, waitlistCookie } from '@/lib/server';

export const dynamic = 'force-dynamic';

/**
 * The report's email form: { email, daily }. Stores the report email, unlocks the full report in this browser
 * and emails the report (lib/mail.ts applies the limits). With daily: true it also adds a waitlist sign-up and,
 * the first time an address joins, sends the confirmation email with its leave link.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  const body = (await req.json().catch(() => ({}))) as { email?: unknown; daily?: unknown };
  const ip = clientIp(req.headers);
  const { scans, mail, store } = services();
  const r = scans.addLead(id, body.email, ip, { daily: body.daily });
  if (!r.ok) return Response.json({ message: r.message }, { status: 400 });

  const report = await loadReport(id);
  const emailed = report ? await mail.sendReport({ scanId: id, to: r.email, ip, report, leaveToken: r.leaveToken }) : 'failed';
  if (r.newOnList && r.leaveToken) {
    await mail.sendWaitlistConfirmation({ scanId: id, to: r.email, ip, host: new URL(store.get(id)!.storeUrl).host, leaveToken: r.leaveToken });
  }

  const res = Response.json({ ok: true, joinedWaitlist: r.joinedWaitlist, emailed });
  const cookie = (name: string, value: string) => res.headers.append('set-cookie', `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  cookie(unlockCookie(id), r.token);
  cookie(emailedCookie(id), emailed);
  if (r.joinedWaitlist) cookie(waitlistCookie(id), 'joined');
  return res;
}
