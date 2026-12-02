/**
 * npm run stats — Phase 0 numbers: scans, report emails, monitoring waitlist sign-ups and "not for me" answers.
 * Prints counts and the free-text reasons only; never email or IP addresses.
 */
import path from 'node:path';
import { config, WAITLIST_OFFER } from '../lib/config';
import { SqliteStore } from '../lib/store';

const store = new SqliteStore(path.join(config.dataDir, 'storecanary.db'));
const s = store.stats();
store.close();

const byStatus = Object.entries(s.scansByStatus).map(([k, n]) => `${n} ${k}`).join(', ');
const answered = s.waitlistSignups + s.notForMe;
const rate = answered ? ` (${Math.round((s.waitlistSignups / answered) * 100)}% of those who answered)` : '';

console.log(`Scans:              ${s.scans}${byStatus ? ` (${byStatus})` : ''}`);
console.log(`Report emails:      ${s.reportEmails}`);
console.log(`Waitlist sign-ups:  ${s.waitlistSignups}${rate}`);
console.log(`Not for me:         ${s.notForMe}`);
console.log(`Offer shown:        ${WAITLIST_OFFER}`);
console.log('');
if (s.reasons.length) {
  console.log(`What would make it worth it (${s.reasons.length}):`);
  for (const r of s.reasons) console.log(`  - ${r.replace(/\s+/g, ' ')}`);
} else {
  console.log('What would make it worth it: no answers yet.');
}
