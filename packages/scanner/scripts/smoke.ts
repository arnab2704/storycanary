/**
 * Smoke runner: `npm run smoke -- <mode> [scan flags]`, e.g. `npm run smoke -- nonstandard --ai-nav`.
 *
 * Starts the mock store inside this process on a free port, runs the real CLI against it, and always closes
 * the store afterwards: on success, on a scan error, and on Ctrl+C. Use this instead of a background
 * `npm run mock-store`, which can leave a server holding its port. Local mock store only; never a real site.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { MOCK_MODES, startMockStore, type MockMode } from '../test/mock-store/server.js';

const [mode, ...flags] = process.argv.slice(2);
if (!mode || !MOCK_MODES.includes(mode as MockMode)) {
  console.error(`Unknown mock-store mode "${mode ?? ''}". Choose one of: ${MOCK_MODES.join(', ')}`);
  process.exit(1);
}

const store = await startMockStore(mode as MockMode, 0);
console.log(`Mock store (${mode}) running at ${store.url}`);

let child: ChildProcess | undefined;
let closing: Promise<void> | undefined;
const closeStore = () => (closing ??= store.close().then(() => console.log('Mock store closed.')));

// Ctrl+C / termination: stop the scan, close the store, then exit.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    child?.kill(signal);
    void closeStore().finally(() => process.exit(130));
  });
}

let code = 1;
try {
  code = await new Promise<number>((resolve, reject) => {
    // Run the CLI with node + tsx directly (no npm/npx wrapper), so there is no extra process to leave behind.
    child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', store.url, ...flags], { stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (c, signal) => resolve(c ?? (signal ? 130 : 1)));
  });
} catch (err) {
  console.error(`Smoke run failed: ${(err as Error).message}`);
} finally {
  await closeStore();
}
process.exit(code);
