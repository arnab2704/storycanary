/** npm run delete-data -- <email>: handles a deletion request by hand. */
import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CONSENT_VERSION, PRIVACY_NOTICE_VERSION, WAITLIST_OFFER_VERSION } from '../lib/config';
import { SqliteStore } from '../lib/store';

const NOW = Date.UTC(2026, 11, 2);
const v = { noticeVersion: PRIVACY_NOTICE_VERSION, offerVersion: WAITLIST_OFFER_VERSION, createdAt: NOW };

function seed(store: SqliteStore) {
  for (const id of ['scana', 'scanb', 'other']) {
    store.create({ id, storeUrl: `https://${id}.example/`, domain: `${id}.example`, device: 'mobile', createdAt: NOW, visitorIp: '203.0.113.1', consentAt: NOW, consentIp: '203.0.113.1', consentVersion: CONSENT_VERSION });
    store.update(id, { status: 'done' });
  }
  store.add({ scanId: 'scana', email: 'Jo@Shop.example', ip: '203.0.113.1', noticeVersion: PRIVACY_NOTICE_VERSION, createdAt: NOW, token: 't1' });
  store.add({ scanId: 'scanb', email: 'jo@shop.example', ip: '203.0.113.1', noticeVersion: PRIVACY_NOTICE_VERSION, createdAt: NOW, token: 't2' });
  store.joinWaitlist({ scanId: 'scana', email: 'jo@shop.example', ip: '203.0.113.1', ...v });
  store.decline({ scanId: 'scanb', reason: 'Maybe later', ip: '203.0.113.1', ...v });
  // Someone else, who must be left alone; their answer happens to mention Jo's address.
  store.add({ scanId: 'other', email: 'sam@other.example', ip: '203.0.113.9', noticeVersion: PRIVACY_NOTICE_VERSION, createdAt: NOW, token: 't3' });
  store.decline({ scanId: 'other', reason: 'Ask jo@shop.example, she decides', ip: '203.0.113.9', ...v });
}

test('removes every record for the email (any capitalisation), and the IP addresses and answers linked to it', () => {
  const store = new SqliteStore(':memory:');
  seed(store);
  const r = store.deleteByEmail(' JO@shop.example ');
  expect(r).toEqual({ reportEmails: 2, waitlistSignups: 1, emailLogEntries: 0, scansWithIpRemoved: ['scana', 'scanb'], declinesUnlinked: 1, emailRemovedFromAnswers: 1 });

  expect(store.forScan('scana')).toEqual([]);
  expect(store.forScan('scanb')).toEqual([]);
  expect(store.waitlist()).toEqual([]);
  expect(store.get('scana')).toMatchObject({ visitorIp: undefined, consentIp: undefined });
  const [b, other] = store.declines();
  expect(b).toMatchObject({ scanId: undefined, ip: undefined, reason: 'Maybe later' });
  expect(other).toMatchObject({ scanId: 'other', ip: '203.0.113.9', reason: 'Ask [email removed], she decides' });
  // Nothing else touched.
  expect(store.forScan('other')).toEqual([expect.objectContaining({ email: 'sam@other.example', ip: '203.0.113.9' })]);
  expect(store.get('other')).toMatchObject({ visitorIp: '203.0.113.1' });
  expect(store.deleteByEmail('jo@shop.example')).toEqual({ reportEmails: 0, waitlistSignups: 0, emailLogEntries: 0, scansWithIpRemoved: [], declinesUnlinked: 0, emailRemovedFromAnswers: 0 });
});

test('npm run delete-data -- <email> prints what was deleted; a missing or bad address deletes nothing', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sc-delete-'));
  const store = new SqliteStore(path.join(dir, 'storecanary.db'));
  seed(store);
  store.close();
  const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', 'scripts/delete-data.ts', ...args], { env: { ...process.env, STORECANARY_DATA_DIR: dir }, encoding: 'utf8' });

  for (const bad of [[], ['not-an-email']]) {
    const r = run(...bad);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Usage: npm run delete-data -- <email>/);
  }

  const r = run('jo@shop.example');
  expect(r.status, r.stderr).toBe(0);
  expect(r.stdout).toContain('Deleted data for jo@shop.example');
  expect(r.stdout).toMatch(/Report emails deleted:\s+2/);
  expect(r.stdout).toMatch(/Waitlist sign-ups deleted:\s+1/);
  expect(r.stdout).toMatch(/IP addresses removed from scans:\s+2/);
  expect(r.stdout).toMatch(/"Not for me" answers unlinked:\s+1/);
  expect(r.stdout).toMatch(/Email removed from other answers:\s+1/);
  expect(new SqliteStore(path.join(dir, 'storecanary.db')).waitlist()).toEqual([]);

  const again = run('jo@shop.example');
  expect(again.stdout).toContain('Nothing found for jo@shop.example');
});
