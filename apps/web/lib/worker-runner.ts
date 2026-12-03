import { spawn } from 'node:child_process';
import path from 'node:path';
import { decodeEvent, type ScanJob, type WorkerEvent } from '@storecanary/scanner/worker-protocol';

/** Runs one scan in a child process; resolves when it exits. Playwright never loads inside the web server. */
export type ScanRunner = (job: ScanJob, onEvent: (e: WorkerEvent) => void) => Promise<void>;

/** killAfterMs: the free scan has 2 devices of up to 2 minutes each, plus starting browsers and the report. */
export function processRunner(scannerDir: string, killAfterMs = 6 * 60_000): ScanRunner {
  return (job, onEvent) =>
    new Promise<void>((resolve) => {
      const env = { ...process.env };
      delete env.NODE_OPTIONS; // Next's dev server options (inspector, loaders) are not for the worker
      const child = spawn(process.execPath, ['--import', 'tsx', path.join('src', 'worker.ts')], { cwd: scannerDir, env, stdio: ['pipe', 'pipe', 'pipe'] });
      let finished = false;
      let buf = '';
      child.stdout.setEncoding('utf8').on('data', (d: string) => {
        buf += d;
        for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
          const e = decodeEvent(buf.slice(0, i).trim());
          if (!e) continue;
          if (e.type === 'done' || e.type === 'unsafe' || e.type === 'error') finished = true;
          onEvent(e);
        }
      });
      child.stderr.resume(); // worker logs; not shown to visitors
      const timer = setTimeout(() => child.kill(), killAfterMs);
      child.on('error', (err) => {
        if (!finished) onEvent({ type: 'error', message: err.message });
        finished = true;
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (!finished) onEvent({ type: 'error', message: `Scan worker stopped unexpectedly (exit ${code})` });
        resolve();
      });
      child.stdin.end(JSON.stringify(job) + '\n');
    });
}
