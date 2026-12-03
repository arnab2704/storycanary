/**
 * Monitoring waitlist (Phase 0 validation), as the tick-box on the report's one email form.
 * The report email is always stored; a ticked box also adds a waitlist sign-up, kept apart from report emails.
 * "Not for me" answers are stored on their own. Each record keeps the privacy notice and offer versions shown.
 */
import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { UrlGuard } from '@storecanary/scanner/guard';
import { CONSENT_VERSION, PRIVACY_NOTICE, PRIVACY_NOTICE_VERSION, WAITLIST_OFFER, WAITLIST_OFFER_VERSION } from '../lib/config';
import { ScanService } from '../lib/scans';
import { SqliteStore } from '../lib/store';

const NOW = Date.UTC(2026, 11, 2, 9, 0);
const DAY = 24 * 3600_000;

function seedScan(store: SqliteStore, id: string, status: 'done' | 'running' = 'done', at = NOW) {
  store.create({ id, storeUrl: `https://${id}.example/`, domain: `${id}.example`, device: 'mobile', createdAt: at, visitorIp: '203.0.113.1', consentAt: at, consentIp: '203.0.113.1', consentVersion: CONSENT_VERSION });
  store.update(id, { status });
}

function setup() {
  const store = new SqliteStore(':memory:');
  const svc = new ScanService({
    store,
    guard: new UrlGuard({ allowLocal: false, lookup: async () => ['93.184.215.14'] }),
    runner: async () => undefined,
    reportsDir: 'data-test/reports',
    devAllowLocal: false,
    now: () => NOW,
  });
  return { store, svc };
}

test('the wording: one privacy line covering both, and the tick-box offer', () => {
  expect(PRIVACY_NOTICE).toMatch(/this report, and about daily checks if you tick the box/);
  expect(PRIVACY_NOTICE).toMatch(/You can ask us to delete them at any time\.$/);
  expect(WAITLIST_OFFER).toBe('Also check my store every day — £19/month, first month free');
});

test('box not ticked: only the report email is stored', () => {
  const { store, svc } = setup();
  seedScan(store, 'scana');
  for (const daily of [undefined, false, 'true', 'on', 1]) {
    expect(svc.addLead('scana', 'owner@shop.example', '203.0.113.7', { daily })).toMatchObject({ ok: true, joinedWaitlist: false });
  }
  expect(store.forScan('scana')).toHaveLength(5);
  expect(store.waitlist()).toEqual([]);
});

test('box ticked: the report email and a separate waitlist sign-up, both with the notice version, the sign-up with the offer shown', () => {
  const { store, svc } = setup();
  seedScan(store, 'scana');
  const r = svc.addLead('scana', ' Owner@shop.example ', '203.0.113.7', { daily: true });
  expect(r).toMatchObject({ ok: true, joinedWaitlist: true });
  expect(store.forScan('scana')).toEqual([expect.objectContaining({ email: 'Owner@shop.example', ip: '203.0.113.7', noticeVersion: PRIVACY_NOTICE_VERSION })]);
  expect(store.waitlist()).toEqual([
    expect.objectContaining({ scanId: 'scana', email: 'owner@shop.example', ip: '203.0.113.7', noticeVersion: PRIVACY_NOTICE_VERSION, offerVersion: WAITLIST_OFFER_VERSION, createdAt: NOW }),
  ]);
  expect(svc.unlocked('scana', (r as { token: string }).token)).toBe(true);
});

test('ticking the box twice with the same email for the same report is one sign-up', () => {
  const { store, svc } = setup();
  seedScan(store, 'scana');
  svc.addLead('scana', 'owner@shop.example', '203.0.113.7', { daily: true });
  svc.addLead('scana', 'OWNER@shop.example', '203.0.113.7', { daily: true });
  expect(store.waitlist()).toHaveLength(1);
});

test('nothing is stored without a valid email and a finished report, ticked or not', () => {
  const { store, svc } = setup();
  seedScan(store, 'done1');
  seedScan(store, 'busy1', 'running');
  expect(svc.addLead('done1', 'nope', '203.0.113.7', { daily: true })).toEqual({ ok: false, message: 'Please enter a valid email address.' });
  expect(svc.addLead('busy1', 'owner@shop.example', '203.0.113.7', { daily: true })).toMatchObject({ ok: false });
  expect(svc.addLead('missing', 'owner@shop.example', '203.0.113.7', { daily: true })).toMatchObject({ ok: false });
  expect(store.waitlist()).toEqual([]);
  expect(store.forScan('done1')).toEqual([]);
});

test('"not for me" is stored separately, with an optional reason (trimmed, at most 1000 characters)', () => {
  const { store, svc } = setup();
  seedScan(store, 'scana');
  seedScan(store, 'scanb');
  expect(svc.declineWaitlist('scana', '  Too expensive for a small shop  ', '203.0.113.8')).toEqual({ ok: true });
  expect(svc.declineWaitlist('scanb', undefined, '203.0.113.9')).toEqual({ ok: true });
  svc.declineWaitlist('scanb', 'x'.repeat(5000), '203.0.113.9');
  const d = store.declines();
  expect(d).toHaveLength(2); // a second answer for the same report replaces the first
  expect(d[0]).toMatchObject({ scanId: 'scana', reason: 'Too expensive for a small shop', ip: '203.0.113.8', noticeVersion: PRIVACY_NOTICE_VERSION, offerVersion: WAITLIST_OFFER_VERSION });
  expect(d[1].reason).toHaveLength(1000);
  expect(store.waitlist()).toEqual([]);
  expect(store.forScan('scana')).toEqual([]);
});

test('stats count scans, report emails, sign-ups and "not for me" answers with their reasons', () => {
  const { store, svc } = setup();
  seedScan(store, 'scana');
  seedScan(store, 'scanb');
  seedScan(store, 'scanc', 'running');
  seedScan(store, 'scand');
  svc.addLead('scana', 'a@shop.example', '203.0.113.1', { daily: true });
  svc.addLead('scanb', 'b@shop.example', '203.0.113.1', { daily: true });
  svc.addLead('scand', 'd@shop.example', '203.0.113.1');
  svc.declineWaitlist('scanb', 'Only if it covered Etsy too', '203.0.113.1');
  svc.declineWaitlist('scand', '', '203.0.113.1');
  expect(store.stats()).toEqual({
    scans: 4,
    scansByStatus: { done: 3, running: 1 },
    reportEmails: 3,
    waitlistSignups: 2,
    notForMe: 2,
    views: { landing: 0, report: 0, example: 0 },
    emails: {},
    leftList: 0,
    stoppedAll: 0,
    reasons: ['Only if it covered Etsy too'],
  });
});

test('retention also removes IP addresses from waitlist sign-ups and "not for me" answers', () => {
  const { store } = setup();
  seedScan(store, 'old', 'done', NOW - 100 * DAY);
  const old = NOW - 100 * DAY;
  store.joinWaitlist({ scanId: 'old', email: 'o@shop.example', ip: '203.0.113.1', noticeVersion: PRIVACY_NOTICE_VERSION, offerVersion: WAITLIST_OFFER_VERSION, createdAt: old });
  store.decline({ scanId: 'old', reason: 'later', ip: '203.0.113.1', noticeVersion: PRIVACY_NOTICE_VERSION, offerVersion: WAITLIST_OFFER_VERSION, createdAt: old });
  expect(store.pruneIps(NOW, 90)).toEqual({ scans: 1, leads: 0, waitlist: 1, declines: 1, emailLog: 0 });
  expect(store.waitlist()[0]).toMatchObject({ ip: undefined, email: 'o@shop.example' });
  expect(store.declines()[0]).toMatchObject({ ip: undefined, reason: 'later' });
});

test('npm run stats prints the numbers and the reasons', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sc-stats-'));
  const store = new SqliteStore(path.join(dir, 'storecanary.db'));
  seedScan(store, 'scana');
  store.add({ scanId: 'scana', email: 'a@shop.example', ip: '203.0.113.1', noticeVersion: PRIVACY_NOTICE_VERSION, createdAt: NOW, token: 't' });
  store.joinWaitlist({ scanId: 'scana', email: 'a@shop.example', ip: '203.0.113.1', noticeVersion: PRIVACY_NOTICE_VERSION, offerVersion: WAITLIST_OFFER_VERSION, createdAt: NOW });
  store.decline({ scanId: 'scana', reason: 'Cheaper, maybe £9', ip: '203.0.113.1', noticeVersion: PRIVACY_NOTICE_VERSION, offerVersion: WAITLIST_OFFER_VERSION, createdAt: NOW });
  store.close();

  const run = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/stats.ts'], { env: { ...process.env, STORECANARY_DATA_DIR: dir }, encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout).toMatch(/Scans:\s+1/);
  expect(run.stdout).toMatch(/Report emails:\s+1/);
  expect(run.stdout).toMatch(/Waitlist sign-ups:\s+1/);
  expect(run.stdout).toMatch(/Not for me:\s+1/);
  expect(run.stdout).toContain('Cheaper, maybe £9');
  expect(run.stdout).not.toContain('a@shop.example'); // numbers only, no personal data on screen
});
