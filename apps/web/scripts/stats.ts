/**
 * npm run stats — Phase 0 numbers: page views, scans, report emails, monitoring waitlist sign-ups and
 * "not for me" answers, then the funnel from visits to the waitlist.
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
const pct = (n: number, of: number) => (of ? ` (${Math.round((n / of) * 100)}%)` : '');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

console.log('Page views (counted on the server; no cookies or IP addresses, so not unique visitors)');
console.log(`Landing page views:   ${s.views.landing}`);
console.log(`Report page views:    ${s.views.report}`);
console.log(`Example report views: ${s.views.example}`);
console.log('');
console.log(`Scans:              ${s.scans}${byStatus ? ` (${byStatus})` : ''}`);
console.log(`Report emails:      ${s.reportEmails}`);
console.log(`Waitlist sign-ups:  ${s.waitlistSignups}${rate}`);
console.log(`Not for me:         ${s.notForMe}`);
console.log(`Offer shown:        ${WAITLIST_OFFER}`);
const emails = Object.entries(s.emails).map(([k, n]) => `${n} ${k}`).join(', ');
console.log(`Emails:             ${emails || 'none yet'}`);
console.log(`Left the list:      ${s.leftList} (report emails still allowed)`);
console.log(`Stopped all email:  ${s.stoppedAll}`);
console.log('');
console.log(
  `Funnel: ${plural(s.views.landing, 'landing page view')} → ${plural(s.scans, 'scan')}${pct(s.scans, s.views.landing)}` +
    ` → ${plural(s.reportEmails, 'report email')}${pct(s.reportEmails, s.scans)}` +
    ` → ${plural(s.waitlistSignups, 'waitlist sign-up')}${pct(s.waitlistSignups, s.reportEmails)}`,
);
console.log('');
if (s.reasons.length) {
  console.log(`What would make it worth it (${s.reasons.length}):`);
  for (const r of s.reasons) console.log(`  - ${r.replace(/\s+/g, ' ')}`);
} else {
  console.log('What would make it worth it: no answers yet.');
}
