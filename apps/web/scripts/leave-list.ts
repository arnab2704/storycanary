/**
 * npm run leave-list -- <email> — for a "STOP" reply: takes the address off the daily-checks list, the same as
 * its leave link, and makes sure it is never emailed again. Prints how many sign-ups were removed.
 */
import path from 'node:path';
import { config } from '../lib/config';
import { SqliteStore } from '../lib/store';

const email = process.argv[2]?.trim() ?? '';
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run leave-list -- <email>');
  process.exit(1);
}
const store = new SqliteStore(path.join(config.dataDir, 'storecanary.db'));
const removed = store.leaveByEmail(email, Date.now());
store.close();
console.log(`${email} has left the list (${removed} sign-up${removed === 1 ? '' : 's'} removed). It will not be emailed again.`);
