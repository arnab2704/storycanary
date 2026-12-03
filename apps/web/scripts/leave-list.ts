/**
 * npm run leave-list -- <email> [--all] — for a "STOP" reply, by hand.
 * Without --all: takes the address off the daily-checks list, the same as "Leave the list" on the leave page.
 * Report emails it asks for later still go out.
 * With --all: also stops every email to it, reports included ("Stop all emails from StoreCanary").
 */
import path from 'node:path';
import { config } from '../lib/config';
import { SqliteStore } from '../lib/store';

const args = process.argv.slice(2);
const all = args.includes('--all');
const email = args.find((a) => a !== '--all')?.trim() ?? '';
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run leave-list -- <email> [--all]');
  process.exit(1);
}
const store = new SqliteStore(path.join(config.dataDir, 'storecanary.db'));
const removed = store.leaveByEmail(email, all ? 'all' : 'list', Date.now());
store.close();
console.log(`${email} has left the list (${removed} sign-up${removed === 1 ? '' : 's'} removed).`);
console.log(all ? 'No emails of any kind will be sent to it, including reports.' : 'Report emails it asks for will still be sent.');
