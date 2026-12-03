/**
 * Visits: landing and report page views, counted on the server. Only a total per page per day is stored:
 * no cookies, no IP addresses, nothing about the visitor.
 */
import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CONSENT_VERSION } from '../lib/config';
import { SqliteStore } from '../lib/store';
import { isPageView } from '../lib/page-view';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const NOW = Date.UTC(2026, 11, 3, 9, 0);
const DAY = 24 * 3600_000;
const h = (o: Record<string, string>) => new Headers(o);

test('a person opening the page counts; prefetches, robots and tools do not', () => {
  expect(isPageView(h({ 'user-agent': CHROME }), '/')).toBe(true);
  expect(isPageView(h({ 'user-agent': CHROME, referer: 'https://www.google.com/' }), '/')).toBe(true);
  expect(isPageView(h({ 'user-agent': CHROME, 'next-router-prefetch': '1', rsc: '1' }), '/')).toBe(false);
  expect(isPageView(h({ 'user-agent': CHROME, 'sec-purpose': 'prefetch' }), '/')).toBe(false);
  expect(isPageView(h({}), '/')).toBe(false);
  for (const ua of ['Googlebot/2.1', 'Mozilla/5.0 HeadlessChrome/140.0', 'curl/8.4', 'facebookexternalhit/1.1', `${CHROME} StoreCanaryBot/0.1`]) {
    expect(isPageView(h({ 'user-agent': ua }), '/'), ua).toBe(false);
  }
});

test('moving on to the report counts; the report refreshing itself after the email form does not', () => {
  const nav = { 'user-agent': CHROME, rsc: '1' };
  expect(isPageView(h({ ...nav, referer: 'http://localhost:3000/scan/abc' }), '/r/abc')).toBe(true);
  expect(isPageView(h({ ...nav, referer: 'http://localhost:3000/r/abc' }), '/r/abc')).toBe(false);
  const fetch = { 'user-agent': CHROME, 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors' }; // what the page actually sees
  expect(isPageView(h({ ...fetch, referer: 'http://localhost:3000/scan/abc' }), '/r/abc')).toBe(true);
  expect(isPageView(h({ ...fetch, referer: 'http://localhost:3000/r/abc' }), '/r/abc')).toBe(false);
  const reload = { 'user-agent': CHROME, 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', referer: 'http://localhost:3000/r/abc' };
  expect(isPageView(h(reload), '/r/abc')).toBe(true); // a full reload
});

test('the store keeps one total per page per day, and nothing else', () => {
  const store = new SqliteStore(':memory:');
  store.countView('landing', NOW);
  store.countView('landing', NOW + 1000);
  store.countView('landing', NOW + DAY);
  store.countView('report', NOW);
  store.countView('example', NOW);
  expect(store.views()).toEqual({ landing: 3, report: 1, example: 1 });
  expect(store.views('2026-12-04')).toEqual({ landing: 1, report: 0, example: 0 });
  const cols = (store.db.prepare('PRAGMA table_info(page_views)').all() as { name: string }[]).map((c) => c.name);
  expect(cols).toEqual(['day', 'page', 'views']);
  expect(store.stats().views).toEqual({ landing: 3, report: 1, example: 1 });
});

test('npm run stats shows visits, then the funnel: visits → scans → emails → waitlist', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'storecanary-visits-'));
  const store = new SqliteStore(path.join(dataDir, 'storecanary.db'));
  for (let i = 0; i < 20; i++) store.countView('landing', NOW);
  for (let i = 0; i < 6; i++) store.countView('report', NOW);
  store.countView('example', NOW);
  for (const id of ['a', 'b', 'c', 'd', 'e']) {
    store.create({ id, storeUrl: `https://${id}.example/`, domain: `${id}.example`, device: 'mobile', createdAt: NOW, visitorIp: '203.0.113.1', consentAt: NOW, consentIp: '203.0.113.1', consentVersion: CONSENT_VERSION });
    store.update(id, { status: 'done' });
  }
  store.add({ scanId: 'a', email: 'one@shop.example', ip: '203.0.113.1', noticeVersion: 'n', createdAt: NOW, token: 't1' });
  store.add({ scanId: 'b', email: 'two@shop.example', ip: '203.0.113.1', noticeVersion: 'n', createdAt: NOW, token: 't2' });
  store.joinWaitlist({ scanId: 'a', email: 'one@shop.example', ip: '203.0.113.1', noticeVersion: 'n', offerVersion: 'o', createdAt: NOW });
  store.close();

  const run = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/stats.ts'], { env: { ...process.env, STORECANARY_DATA_DIR: dataDir }, encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout).toMatch(/Landing page views:\s+20/);
  expect(run.stdout).toMatch(/Report page views:\s+6/);
  expect(run.stdout).toMatch(/Example report views:\s+1/);
  expect(run.stdout).toContain('Funnel: 20 landing page views → 5 scans (25%) → 2 report emails (40%) → 1 waitlist sign-up (50%)');
  expect(run.stdout).not.toContain('@');
  expect(run.stdout).not.toContain('203.0.113.1');
});
