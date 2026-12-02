import { services } from '@/lib/server';

export const dynamic = 'force-dynamic';

/** Polling fallback for the progress page. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const v = services().scans.status((await params).id);
  return v ? Response.json(v) : Response.json({ message: 'Not found' }, { status: 404 });
}
