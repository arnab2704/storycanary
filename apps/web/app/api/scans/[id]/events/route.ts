import { services } from '@/lib/server';
import type { ScanStatusView } from '@/lib/scans';

export const dynamic = 'force-dynamic';

const FINISHED = new Set(['done', 'unsafe', 'error']);

/** Server-Sent Events: the current status straight away, then every change until the scan finishes. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  const scans = services().scans;
  const first = scans.status(id);
  if (!first) return new Response('Not found', { status: 404 });

  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (v: ScanStatusView) => {
        if (closed) return;
        controller.enqueue(enc.encode(`data: ${JSON.stringify(v)}\n\n`));
        if (FINISHED.has(v.status)) close();
      };
      const heartbeat = setInterval(() => !closed && controller.enqueue(enc.encode(': keep-alive\n\n')), 15_000);
      // The ETA counts down even when no step changes.
      const tick = setInterval(() => {
        const v = scans.status(id);
        if (v) send(v);
      }, 5_000);
      const unsubscribe = scans.subscribe(id, send);
      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        clearInterval(tick);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      };
      cleanup = close;
      req.signal.addEventListener('abort', close);
      send(first);
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive' } });
}
