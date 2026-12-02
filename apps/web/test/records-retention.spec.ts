/**
 * db:prune, 12-month part: reports and screenshots, and report emails, are deleted after 12 months.
 * "Not for me" answers are kept, but lose anything that links them to a person (IP, scan, email in the text).
 */
import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CONSENT_VERSION, PRIVACY_NOTICE_VERSION, WAITLIST_OFFER_VERSION } from '../lib/config';
import { runRetention } from '../lib/retention';
import { SqliteStore } from '../lib/store';

const DAY = 24 * 3600_000;
const NOW = Date.UTC(2026, 11, 2);
const POLICY = { ipDays: 90, recordDays: 365 };

function tempDir() {
  return mkdtempSync(path.join(tmpdir(), 'sc-records-'));
}

/** A finished scan with a report folder (report.json and a screenshot), a report email, and optionally more. */
function seed(store: SqliteStore, reportsDir: string, id: string, ageDays: number, extra: { decline?: string; waitlist?: boolean } = {}) {
  const at = NOW - ageDays * DAY;
  store.create({ id, storeUrl: `https://${id}.example/`, domain: `${id}.example`, device: 'mobile', createdAt: at, visitorIp: '203.0.113.1', consentAt: at, consentIp: '203.0.113.1', consentVersion: CONSENT_VERSION });
  store.update(id, { status: 'done' });
  mkdirSync(path.join(reportsDir, id), { recursive: true });
  writeFileSync(path.join(reportsDir, id, 'report.json'), '{}');
  writeFileSync(path.join(reportsDir, id, '01-home-page.png'), 'png');
  store.add({ scanId: id, email: `${id}@example.com`, ip: '203.0.113.1', noticeVersion: PRIVACY_NOTICE_VERSION, createdAt: at, token: `t-${id}` });
  const v = { ip: '203.0.113.1', noticeVersion: PRIVACY_NOTICE_VERSION, offerVersion: WAITLIST_OFFER_VERSION, createdAt: at };
  if (extra.waitlist) store.joinWaitlist({ scanId: id, email: `${id}@example.com`, ...v });
  if (extra.decline !== undefined) store.decline({ scanId: id, reason: extra.decline || undefined, ...v });
}

test('reports and screenshots older than 12 months are deleted; newer ones stay', () => {
  const store = new SqliteStore(':memory:');
  const reports = tempDir();
  seed(store, reports, 'old', 366);
  seed(store, reports, 'young', 364);
  const r = runRetention(store, reports, NOW, POLICY);
  expect(r.reportsDeleted).toBe(1);
  expect(existsSync(path.join(reports, 'old'))).toBe(false);
  expect(existsSync(path.join(reports, 'young', '01-home-page.png'))).toBe(true);
  expect(store.get('old')).toMatchObject({ reportDeletedAt: NOW, consentVersion: CONSENT_VERSION }); // the consent record stays
  expect(runRetention(store, reports, NOW, POLICY).reportsDeleted).toBe(0); // running again changes nothing
});

test('report emails older than 12 months are deleted; newer ones stay', () => {
  const store = new SqliteStore(':memory:');
  const reports = tempDir();
  seed(store, reports, 'old', 400);
  seed(store, reports, 'young', 200);
  expect(runRetention(store, reports, NOW, POLICY).reportEmailsDeleted).toBe(1);
  expect(store.forScan('old')).toEqual([]);
  expect(store.forScan('young')).toHaveLength(1);
});

test('"not for me" answers are kept, but lose their IP, their link to the scan and any email address in the text', () => {
  const store = new SqliteStore(':memory:');
  const reports = tempDir();
  seed(store, reports, 'old', 100, { decline: 'Too pricey. Write to me at Jo.Smith@shop.example' });
  seed(store, reports, 'empty', 120, { decline: '' });
  seed(store, reports, 'young', 10, { decline: 'Not yet' });
  const r = runRetention(store, reports, NOW, POLICY);
  expect(r.declinesUnlinked).toBe(2);
  const [old, empty, young] = store.declines();
  expect(old).toMatchObject({ scanId: undefined, ip: undefined, reason: 'Too pricey. Write to me at [email removed]', offerVersion: WAITLIST_OFFER_VERSION });
  expect(empty).toMatchObject({ scanId: undefined, ip: undefined, reason: undefined });
  expect(young).toMatchObject({ scanId: 'young', ip: '203.0.113.1', reason: 'Not yet' }); // still inside the 90 days
  expect(store.stats().notForMe).toBe(3); // the answers themselves are kept
});

test('waitlist sign-ups are not removed by time (people asked to be contacted)', () => {
  const store = new SqliteStore(':memory:');
  const reports = tempDir();
  seed(store, reports, 'old', 500, { waitlist: true });
  runRetention(store, reports, NOW, POLICY);
  expect(store.waitlist()).toEqual([expect.objectContaining({ email: 'old@example.com', ip: undefined })]);
});

test('a database made before this change is upgraded in place', () => {
  const file = path.join(tempDir(), 'storecanary.db');
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE scans (id TEXT PRIMARY KEY, store_url TEXT NOT NULL, domain TEXT NOT NULL, device TEXT NOT NULL, status TEXT NOT NULL,
    created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER, visitor_ip TEXT, consent_at INTEGER NOT NULL, consent_ip TEXT,
    consent_version TEXT NOT NULL, progress TEXT NOT NULL DEFAULT '[]', score INTEGER, message TEXT);
    CREATE TABLE waitlist_declines (id INTEGER PRIMARY KEY AUTOINCREMENT, scan_id TEXT NOT NULL UNIQUE REFERENCES scans(id), reason TEXT, ip TEXT,
    notice_version TEXT NOT NULL, offer_version TEXT NOT NULL, created_at INTEGER NOT NULL);
    INSERT INTO scans (id, store_url, domain, device, status, created_at, consent_at, consent_version) VALUES ('s1', 'https://a.example/', 'a.example', 'mobile', 'done', 1, 1, 'consent-v1');
    INSERT INTO waitlist_declines (scan_id, reason, ip, notice_version, offer_version, created_at) VALUES ('s1', 'kept', '203.0.113.1', 'p', 'o', 1);`);
  db.close();

  const store = new SqliteStore(file);
  expect(store.declines()).toEqual([expect.objectContaining({ scanId: 's1', reason: 'kept' })]);
  runRetention(store, tempDir(), NOW, POLICY);
  expect(store.declines()[0]).toMatchObject({ scanId: undefined, reason: 'kept' });
  expect(store.get('s1')).toMatchObject({ reportDeletedAt: NOW });
});

test('npm run db:prune does the 12-month clean-up too, and says what it removed', () => {
  const dir = tempDir();
  const store = new SqliteStore(path.join(dir, 'storecanary.db'));
  const reports = path.join(dir, 'reports');
  const now = Date.now();
  const at = now - 400 * DAY;
  store.create({ id: 'ancient', storeUrl: 'https://a.example/', domain: 'a.example', device: 'mobile', createdAt: at, visitorIp: '203.0.113.2', consentAt: at, consentIp: '203.0.113.2', consentVersion: CONSENT_VERSION });
  store.update('ancient', { status: 'done' });
  mkdirSync(path.join(reports, 'ancient'), { recursive: true });
  writeFileSync(path.join(reports, 'ancient', 'report.json'), '{}');
  store.add({ scanId: 'ancient', email: 'a@example.com', ip: '203.0.113.2', noticeVersion: PRIVACY_NOTICE_VERSION, createdAt: at, token: 't' });
  store.close();

  const run = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/db-prune.ts'], { env: { ...process.env, STORECANARY_DATA_DIR: dir }, encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout).toMatch(/older than 365 days/);
  expect(run.stdout).toMatch(/Deleted 1 report \(with its screenshots\) and 1 report email/);
  expect(existsSync(path.join(reports, 'ancient'))).toBe(false);
});
