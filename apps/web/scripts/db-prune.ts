/** npm run db:prune — removes IP addresses older than STORECANARY_RETENTION_DAYS (default 90). Safe to run daily. */
import path from 'node:path';
import { config } from '../lib/config';
import { SqliteStore } from '../lib/store';

const days = config.retentionDays;
if (!Number.isFinite(days) || days < 1) {
  console.error('STORECANARY_RETENTION_DAYS must be a whole number of days (1 or more).');
  process.exit(1);
}
const store = new SqliteStore(path.join(config.dataDir, 'storecanary.db'));
const r = store.pruneIps(Date.now(), days);
store.close();
console.log(`Retention: IP addresses older than ${days} days. Removed IP addresses from ${r.scans} scan${r.scans === 1 ? '' : 's'}, ${r.leads} report email${r.leads === 1 ? '' : 's'}, ${r.waitlist} waitlist sign-up${r.waitlist === 1 ? '' : 's'} and ${r.declines} "not for me" answer${r.declines === 1 ? '' : 's'}.`);
