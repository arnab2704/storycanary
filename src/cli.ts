import { loadedEnvNames } from './env.js'; // must stay first: loads .env before other modules read it
import { parseArgs } from 'node:util';
import { scan } from './scan.js';

const HELP = `Usage: npm run scan -- <store-url> [options]

Options:
  --device <desktop|mobile>  Browser profile (default: mobile)
  --out <dir>                Output folder (default: reports/<host>-<timestamp>)
  --search <term>            Search term to try (default: a word from a product title)
  --token <secret>           Allowlist token sent as X-StoreCanary-Token
  --timeout <seconds>        Time budget for the whole scan (default: 120, or 180 with --ai-nav)
  --headed                   Show the browser window
  --no-ai                    Skip the Claude-written summary (also turns off --ai-nav)
  --ai-nav                   When our standard selectors find nothing, let Claude pick the
                             element (max 3 calls per scan; needs ANTHROPIC_API_KEY)
  -h, --help                 Show this help

Set ANTHROPIC_API_KEY to get a plain-English summary written by Claude.
Only scan stores you own or have permission to test.`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    device: { type: 'string', default: 'mobile' },
    out: { type: 'string' },
    search: { type: 'string' },
    token: { type: 'string' },
    timeout: { type: 'string' },
    headed: { type: 'boolean', default: false },
    'no-ai': { type: 'boolean', default: false },
    'ai-nav': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help || positionals.length !== 1) {
  console.log(HELP);
  process.exit(values.help ? 0 : 1);
}

let storeUrl: URL;
try {
  storeUrl = new URL(/^https?:\/\//.test(positionals[0]) ? positionals[0] : `https://${positionals[0]}`);
} catch {
  console.error(`Not a valid URL: ${positionals[0]}`);
  process.exit(1);
}
if (values.device !== 'mobile' && values.device !== 'desktop') {
  console.error('--device must be "mobile" or "desktop"');
  process.exit(1);
}

const aiNav = values['ai-nav'] && !values['no-ai'];
if (values['ai-nav'] && values['no-ai']) console.warn('--no-ai turns off --ai-nav as well.');
if (aiNav && !process.env.ANTHROPIC_API_KEY) console.warn('--ai-nav needs ANTHROPIC_API_KEY; no Claude calls will be made.');
const timeoutS = values.timeout ? Number(values.timeout) : aiNav ? 180 : 120;

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outDir = values.out ?? `reports/${storeUrl.host.replace(/[^a-z0-9.-]/gi, '_')}-${stamp}`;

if (loadedEnvNames.length) console.log(`Loaded ${loadedEnvNames.join(', ')} from .env`); // names only, never values
console.log(`Scanning ${storeUrl.origin} (${values.device})…`);
const result = await scan({
  storeUrl: storeUrl.toString(),
  outDir,
  device: values.device,
  timeoutMs: timeoutS * 1000,
  headless: !values.headed,
  searchTerm: values.search,
  allowlistToken: values.token,
  noAi: values['no-ai'],
  aiNav,
});

const icon = { pass: '✔', fail: '✘', blocked: '⛔', skipped: '·' } as const;
for (const s of result.steps) console.log(`  ${icon[s.status]} ${s.name.padEnd(16)} ${s.detail ?? ''}`);
console.log(`\nScore: ${result.score}/100${result.blocked ? ' (partial: blocked by bot protection)' : ''}`);
for (const f of result.findings) console.log(`  [${f.severity}] ${f.title}`);
if (result.aiNavigation?.length) console.log(`\nAI navigation: ${result.aiNavigation.map((e) => `${e.step} → ${e.outcome}`).join(', ')}`);
console.log(`\n${result.summary}\n\nReport: ${outDir}/report.html`);
// Spend guard: token counts only, no pricing.
const u = result.usage;
const fmt = (n: number) => n.toLocaleString('en-GB');
console.log(`Claude: ${u.calls} call${u.calls === 1 ? '' : 's'}, ${fmt(u.inputTokens + u.outputTokens)} tokens (${fmt(u.inputTokens)} in, ${fmt(u.outputTokens)} out)`);
// Set the code and let Node exit on its own. Calling process.exit() here, while the Anthropic client's HTTPS
// connection is still closing, crashed Node on Windows ("Assertion failed ... src\win\async.c") and turned
// exit code 0/2 into 127, which a scheduler would misread.
process.exitCode = result.steps.some((s) => s.status === 'fail') ? 2 : 0;
