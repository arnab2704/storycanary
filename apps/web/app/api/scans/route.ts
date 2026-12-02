import { clientIp, services } from '@/lib/server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ code: 'invalid-url', message: "Please enter your store's web address." }, { status: 400 });
  }
  // Only these three fields are read. Anything else (such as an attempt to turn on Claude navigation) is ignored.
  const r = await services().scans.start({ url: body.url, consent: body.consent, device: body.device, ip: clientIp(req.headers) });
  if (r.ok) return Response.json({ id: r.id }, { status: 201 });
  const { ok: _, ...error } = r;
  return Response.json(error, { status: r.code === 'domain-limit' || r.code === 'ip-limit' ? 429 : 400 });
}
