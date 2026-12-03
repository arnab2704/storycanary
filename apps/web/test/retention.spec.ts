import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CONSENT_VERSION, PRIVACY_NOTICE_VERSION } from '../lib/config';
import { SqliteStore } from '../lib/store';

const DAY = 24 * 3600_000;
const NOW = Date.UTC(2026, 11, 2);

function seed(store: SqliteStore, id: string, ageDays: number) {
  const at = NOW - ageDays * DAY;
  store.create({ id, storeUrl: `https://${id}.example/`, domain: `${id}.example`, device: 'mobile', createdAt: at, visitorIp: '203.0.113.1', consentAt: at, consentIp: '203.0.113.1', consentVersion: CONSENT_VERSION });
  store.update(id, { status: 'done' });
  store.add({ scanId: id, email: `${id}@example.com`, ip: '203.0.113.1', noticeVersion: PRIVACY_NOTICE_VERSION, createdAt: at, token: `t-${id}` });
}

test('pruning removes visitor, consent and lead IP addresses older than the retention period, and nothing else', () => {
  const store = new SqliteStore(':memory:');
  seed(store, 'old', 91);
  seed(store, 'edge', 89);
  seed(store, 'new', 1);
  expect(store.pruneIps(NOW, 90)).toEqual({ scans: 1, leads: 1, waitlist: 0, declines: 0, emailLog: 0 });

  expect(store.get('old')).toMatchObject({ visitorIp: undefined, consentIp: undefined, consentAt: NOW - 91 * DAY, consentVersion: CONSENT_VERSION });
  expect(store.forScan('old')).toEqual([expect.objectContaining({ ip: undefined, email: 'old@example.com', noticeVersion: PRIVACY_NOTICE_VERSION })]);
  for (const id of ['edge', 'new']) {
    expect(store.get(id)).toMatchObject({ visitorIp: '203.0.113.1', consentIp: '203.0.113.1' });
    expect(store.forScan(id)[0].ip).toBe('203.0.113.1');
  }
  expect(store.pruneIps(NOW, 90)).toEqual({ scans: 0, leads: 0, waitlist: 0, declines: 0, emailLog: 0 }); // running it again changes nothing
});

test('the retention period is a setting', () => {
  const store = new SqliteStore(':memory:');
  seed(store, 'a', 10);
  expect(store.pruneIps(NOW, 30)).toEqual({ scans: 0, leads: 0, waitlist: 0, declines: 0, emailLog: 0 });
  expect(store.pruneIps(NOW, 7)).toEqual({ scans: 1, leads: 1, waitlist: 0, declines: 0, emailLog: 0 });
});

test('npm run db:prune prunes the real database file using STORECANARY_RETENTION_DAYS', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sc-prune-'));
  const file = path.join(dir, 'storecanary.db');
  const store = new SqliteStore(file);
  const old = Date.now() - 40 * DAY;
  store.create({ id: 'olderscan', storeUrl: 'https://o.example/', domain: 'o.example', device: 'mobile', createdAt: old, visitorIp: '203.0.113.2', consentAt: old, consentIp: '203.0.113.2', consentVersion: CONSENT_VERSION });
  store.close();

  const run = (days: string) =>
    spawnSync(process.execPath, ['--import', 'tsx', 'scripts/db-prune.ts'], { env: { ...process.env, STORECANARY_DATA_DIR: dir, STORECANARY_RETENTION_DAYS: days }, encoding: 'utf8' });
  const keep = run('90');
  expect(keep.status, keep.stderr).toBe(0);
  expect(keep.stdout).toContain('older than 90 days');
  expect(new SqliteStore(file).get('olderscan')?.visitorIp).toBe('203.0.113.2');

  const prune = run('30');
  expect(prune.status, prune.stderr).toBe(0);
  expect(prune.stdout).toMatch(/Removed IP addresses from 1 scan, 0 report emails, 0 waitlist sign-ups and 0 "not for me" answers/);
  expect(new SqliteStore(file).get('olderscan')).toMatchObject({ visitorIp: undefined, consentIp: undefined });
});
