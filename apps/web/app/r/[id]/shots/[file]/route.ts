import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { services } from '@/lib/server';
import { loadReport } from '@/lib/report';

export const dynamic = 'force-dynamic';

/** Step screenshots. Only files the report itself lists are served, so no other path can be reached. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { id, file } = await params;
  const report = await loadReport(id);
  if (!report || !/^\d{2}-[a-z0-9-]+\.png$/.test(file) || !report.steps.some((s) => s.screenshot === file)) {
    return new Response('Not found', { status: 404 });
  }
  const png = await readFile(path.join(services().scans.reportDir(id), file)).catch(() => null);
  if (!png) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=86400' } });
}
