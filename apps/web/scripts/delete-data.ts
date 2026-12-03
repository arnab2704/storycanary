/**
 * npm run delete-data -- <email> — handles a deletion request by hand. Removes every report email and waitlist
 * sign-up for the address, the IP addresses of the scans it was given on, the link between those scans and their
 * "not for me" answers, and the address wherever it appears in an answer. Prints what was deleted. No undo.
 */
import path from 'node:path';
import { config } from '../lib/config';
import { SqliteStore } from '../lib/store';

const email = process.argv[2]?.trim() ?? '';
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run delete-data -- <email>');
  process.exit(1);
}

const store = new SqliteStore(path.join(config.dataDir, 'storecanary.db'));
const r = store.deleteByEmail(email);
store.close();

const total = r.reportEmails + r.waitlistSignups + r.emailLogEntries + r.scansWithIpRemoved.length + r.declinesUnlinked + r.emailRemovedFromAnswers;
if (!total) {
  console.log(`Nothing found for ${email}.`);
} else {
  console.log(`Deleted data for ${email}:`);
  console.log(`  Report emails deleted:             ${r.reportEmails}`);
  console.log(`  Waitlist sign-ups deleted:         ${r.waitlistSignups}`);
  console.log(`  Email send-log entries deleted:    ${r.emailLogEntries}`);
  console.log(`  IP addresses removed from scans:   ${r.scansWithIpRemoved.length}${r.scansWithIpRemoved.length ? ` (${r.scansWithIpRemoved.join(', ')})` : ''}`);
  console.log(`  "Not for me" answers unlinked:     ${r.declinesUnlinked}`);
  console.log(`  Email removed from other answers:  ${r.emailRemovedFromAnswers}`);
  console.log('The store reports themselves were kept. They describe the store, not the person.');
}
