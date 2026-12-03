import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { EXAMPLE_DIR, loadExampleReport } from '@/lib/example';

/** Screenshots of the example report. Only files the example lists are served, so no other path can be reached. */
export async function GET(_: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const report = await loadExampleReport();
  if (!/^\d{2}-[a-z0-9-]+\.png$/.test(file) || !report.steps.some((s) => s.screenshot === file)) return new Response('Not found', { status: 404 });
  const png = await readFile(path.join(EXAMPLE_DIR, file)).catch(() => null);
  if (!png) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } });
}
