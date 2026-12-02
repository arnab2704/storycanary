/**
 * Loads ./.env into process.env for the CLI (e.g. ANTHROPIC_API_KEY, STORECANARY_MODEL).
 * Import this first: ESM runs imports before the importing module, and model.ts reads the environment on load.
 * Variables already set in the real environment win. Values are never printed; only names are reported.
 */
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

export const loadedEnvNames: string[] = [];

if (existsSync('.env')) {
  for (const [name, value] of Object.entries(parseEnv(readFileSync('.env', 'utf8')))) {
    if (process.env[name] === undefined && value !== undefined) {
      process.env[name] = value;
      loadedEnvNames.push(name);
    }
  }
}
