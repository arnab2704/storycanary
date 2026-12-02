/**
 * Loads .env into process.env for the CLI (e.g. ANTHROPIC_API_KEY, STORECANARY_MODEL).
 * Looks in the current folder, then each parent folder, and uses the first .env it finds, so the one .env at the
 * repo root works for `npm run scan` (run from packages/scanner) and for the web app's scan worker.
 * Import this first: ESM runs imports before the importing module, and model.ts reads the environment on load.
 * Variables already set in the real environment win. Values are never printed; only names are reported.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';

export const loadedEnvNames: string[] = [];

export function findEnvFile(from = process.cwd()): string | undefined {
  for (let dir = from; ; dir = dirname(dir)) {
    const file = join(dir, '.env');
    if (existsSync(file)) return file;
    // Never read a .env from outside this repository.
    if (existsSync(join(dir, '.git')) || dirname(dir) === dir) return undefined;
  }
}

const file = findEnvFile();
if (file) {
  for (const [name, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
    if (process.env[name] === undefined && value !== undefined) {
      process.env[name] = value;
      loadedEnvNames.push(name);
    }
  }
}
