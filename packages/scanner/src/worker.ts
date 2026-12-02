/**
 * Runs one free web scan in its own process: reads a ScanJob from stdin, streams WorkerEvents on stdout.
 * Started by the web app's job queue; see worker-protocol.ts. Exit code 0 for any finished scan (store problems
 * included) and for refused addresses; 1 only when the worker itself failed.
 */
import './env.js'; // must stay first: loads .env (ANTHROPIC_API_KEY for the summary) before other modules read it
import { scan } from './scan.js';
import { UnsafeUrlError, UrlGuard } from './guard/url-guard.js';
import { encodeEvent, type ScanJob, type WorkerEvent } from './worker-protocol.js';

const emit = (e: WorkerEvent) => process.stdout.write(encodeEvent(e));

async function readJob(): Promise<ScanJob> {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  const j = JSON.parse(raw) as Partial<ScanJob>;
  if (typeof j.storeUrl !== 'string' || typeof j.outDir !== 'string' || (j.device !== 'mobile' && j.device !== 'desktop')) {
    throw new Error('Invalid job: storeUrl, outDir and device are required');
  }
  // Copy only the known fields: anything else in the job (such as aiNav) is ignored.
  return { storeUrl: j.storeUrl, outDir: j.outDir, device: j.device, allowLocal: j.allowLocal === true, timeoutMs: j.timeoutMs };
}

try {
  const job = await readJob();
  const result = await scan({
    storeUrl: job.storeUrl,
    outDir: job.outDir,
    device: job.device,
    timeoutMs: job.timeoutMs ?? 120_000,
    headless: true,
    aiNav: false, // free scans never use Claude-assisted navigation
    urlGuard: new UrlGuard({ allowLocal: job.allowLocal }),
    onProgress: (p) => emit({ type: 'progress', ...p }),
  });
  emit({ type: 'done', score: result.score, findings: result.findings.length });
  process.exitCode = 0;
} catch (err) {
  if (err instanceof UnsafeUrlError) {
    emit({ type: 'unsafe', reason: err.reason, message: err.message });
    process.exitCode = 0;
  } else {
    emit({ type: 'error', message: (err as Error).message });
    process.exitCode = 1;
  }
}
