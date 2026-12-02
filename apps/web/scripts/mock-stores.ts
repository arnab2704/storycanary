/**
 * npm run dev:mock — local fake stores to scan from the web app (needs DEV_ALLOW_LOCAL=1 in the root .env).
 * Optional arguments: mode=port pairs, e.g. `npm run dev:mock -- healthy=4010 variant-select=4012`.
 */
import { MOCK_MODES, startMockStore, type MockMode } from '@storecanary/scanner/mock-store';

const pairs = process.argv.slice(2).length ? process.argv.slice(2) : ['healthy=4010', 'broken-add-to-cart=4011'];
const stores: { close: () => Promise<void> }[] = [];
for (const pair of pairs) {
  const [mode, port] = pair.split('=');
  if (!MOCK_MODES.includes(mode as MockMode)) {
    console.error(`Unknown mode "${mode}". Modes: ${MOCK_MODES.join(', ')}`);
    process.exit(1);
  }
  const s = await startMockStore(mode as MockMode, Number(port));
  stores.push(s);
  console.log(`${mode.padEnd(22)} ${s.url}`);
}
console.log('\nPaste one of these into http://localhost:3000. Ctrl+C to stop.');
const stop = async () => {
  await Promise.all(stores.map((s) => s.close()));
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
