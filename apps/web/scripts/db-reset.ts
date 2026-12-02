/** npm run db:reset — deletes the local database and all local reports (data/). Stop `npm run dev` first. */
import { rmSync } from 'node:fs';
import { config } from '../lib/config';

rmSync(config.dataDir, { recursive: true, force: true });
console.log(`Removed ${config.dataDir}`);
