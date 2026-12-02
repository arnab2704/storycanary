import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';

/** Run `npm run smoke -- <args>` (without npm, so no wrapper process) and collect its output. */
function runSmoke(args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/smoke.ts', ...args], { env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', reject);
    child.on('exit', (code) => resolve({ code, out }));
  });
}

const storeUrl = (out: string) => /Mock store \([\w-]+\) running at (http:\/\/127\.0\.0\.1:\d+)/.exec(out)?.[1];

test('smoke runner: starts the mock store on a free port, scans it, and closes it afterwards', async () => {
  test.setTimeout(120_000);
  const { code, out } = await runSmoke(['healthy', '--no-ai', '--out', test.info().outputPath('report')]);
  expect(out).toContain('Score: 100/100');
  expect(code).toBe(0);
  const url = storeUrl(out);
  expect(url).toBeTruthy();
  await expect(fetch(url!)).rejects.toThrow(); // nothing is listening any more
});

test('smoke runner: still closes the store when the scan exits with a store problem', async () => {
  test.setTimeout(120_000);
  const { code, out } = await runSmoke(['broken-add-to-cart', '--no-ai', '--out', test.info().outputPath('report')]);
  expect(code).toBe(2); // the scanner's "store problem found" exit code is passed through
  await expect(fetch(storeUrl(out)!)).rejects.toThrow();
});

test('smoke runner: an unknown mode lists the valid ones and exits without starting anything', async () => {
  const { code, out } = await runSmoke(['no-such-mode']);
  expect(code).toBe(1);
  expect(out).toMatch(/Unknown mock-store mode "no-such-mode"/);
  expect(out).toContain('nonstandard');
  expect(storeUrl(out)).toBeUndefined();
});

test('a scan that called Claude still exits with its real exit code (no crash on exit)', async () => {
  test.setTimeout(120_000);
  // A fake Anthropic API: the CLI makes a real HTTP call, but never to Anthropic and never with a real key.
  const { createServer } = await import('node:http');
  const api = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'end_turn', stop_sequence: null,
        content: [{ type: 'text', text: 'Customers can buy, but three AI assistants are blocked from your product pages.' }],
        usage: { input_tokens: 600, output_tokens: 20 },
      }));
    });
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  const port = (api.address() as import('node:net').AddressInfo).port;
  try {
    const out = test.info().outputPath('report');
    const { code, out: log } = await runSmoke(['robots-blocks-ai', '--out', out], { ANTHROPIC_API_KEY: 'test-key-not-real', ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}` });
    expect(log).toContain('Claude: 1 call, 620 tokens');
    expect(log).not.toContain('Assertion failed');
    expect(code).toBe(0); // checkout passed: "all good" for the scheduler, whatever the summary call did
  } finally {
    api.closeAllConnections();
    await new Promise((r) => api.close(r));
  }
});
