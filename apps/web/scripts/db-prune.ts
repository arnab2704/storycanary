/**
 * npm run db:prune — retention (see lib/retention.ts). Safe to run daily.
 * IP addresses go after STORECANARY_RETENTION_DAYS (default 90); reports, screenshots and report emails
 * after STORECANARY_RECORD_RETENTION_DAYS (default 365, 12 months).
 */
import path from 'node:path';
import { config } from '../lib/config';
import { runRetention } from '../lib/retention';
import { SqliteStore } from '../lib/store';

const ipDays = config.retentionDays;
const recordDays = config.recordRetentionDays;
for (const [name, days] of [['STORECANARY_RETENTION_DAYS', ipDays], ['STORECANARY_RECORD_RETENTION_DAYS', recordDays]] as const) {
  if (!Number.isFinite(days) || days < 1) {
    console.error(`${name} must be a whole number of days (1 or more).`);
    process.exit(1);
  }
}

const s = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const store = new SqliteStore(path.join(config.dataDir, 'storecanary.db'));
const r = runRetention(store, path.join(config.dataDir, 'reports'), Date.now(), { ipDays, recordDays });
store.close();

console.log(
  `Retention: IP addresses older than ${ipDays} days. Removed IP addresses from ${s(r.ips.scans, 'scan')}, ${s(r.ips.leads, 'report email')}, ` +
    `${s(r.ips.waitlist, 'waitlist sign-up')} and ${r.ips.declines} "not for me" answer${r.ips.declines === 1 ? '' : 's'}; ` +
    `unlinked ${r.declinesUnlinked} "not for me" answer${r.declinesUnlinked === 1 ? '' : 's'} (kept without email or IP); ` +
    `deleted ${s(r.emailLogDeleted, 'email send-log entry')}.`.replace('entrys', 'entries'),
);
console.log(
  `Retention: reports and report emails older than ${recordDays} days. Deleted ${s(r.reportsDeleted, 'report')} (with ${r.reportsDeleted === 1 ? 'its' : 'their'} screenshots) and ${s(r.reportEmailsDeleted, 'report email')}.`,
);
