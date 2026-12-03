import { services } from '@/lib/server';

export const dynamic = 'force-dynamic';

const TOKEN = /^[A-Za-z0-9_-]{10,64}$/;

/**
 * Removal happens here, and only on POST:
 * - the leave page's buttons send scope=list ("Leave the list") or scope=all ("Stop all emails"), then go to /left;
 * - mail apps' one-click "Unsubscribe" (List-Unsubscribe-Post, RFC 8058) sends "List-Unsubscribe=One-Click",
 *   which leaves the list.
 * Unknown tokens get the same answer, so this reveals nothing about who is on the list.
 */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const form = await req.formData().catch(() => null);
  const oneClick = form?.get('List-Unsubscribe') === 'One-Click';
  const scope = !oneClick && form?.get('scope') === 'all' ? 'all' : 'list';
  if (TOKEN.test(token)) services().mail.leave(token, scope);
  if (oneClick) return new Response("You've left the early-access list for daily checks.", { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  return Response.redirect(new URL(scope === 'all' ? '/left?all=1' : '/left', req.url), 303);
}

/** A GET never removes anyone (link scanners and previews open links): it shows the leave page. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return Response.redirect(new URL(`/leave/${encodeURIComponent(token)}`, req.url), 303);
}
