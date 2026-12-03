import { expect, test } from '@playwright/test';
import { UrlGuard } from '@storecanary/scanner/guard';
import type { ScanJob, WorkerEvent } from '@storecanary/scanner/worker-protocol';
import { CONSENT_VERSION, PRIVACY_NOTICE_VERSION } from '../lib/config';
import { ScanService, type StartResult } from '../lib/scans';
import { SqliteStore } from '../lib/store';
import type { ScanRunner } from '../lib/worker-runner';

const DNS: Record<string, string[]> = {
  'shop.example': ['93.184.215.14'],
  'www.shop.example': ['93.184.215.14'],
  'other.example': ['93.184.215.15'],
  'sneaky.example': ['10.0.0.8'],
};
const HOUR = 3600_000;

/** A runner that never starts a browser: records the job and finishes when told to. */
function fakeRunner() {
  const jobs: ScanJob[] = [];
  const pending: { job: ScanJob; finish: (e?: WorkerEvent) => void; emit: (e: WorkerEvent) => void }[] = [];
  const runner: ScanRunner = (job, onEvent) =>
    new Promise<void>((resolve) => {
      jobs.push(job);
      pending.push({ job, emit: onEvent, finish: (e = { type: 'done', score: 90, findings: 1 }) => (onEvent(e), resolve()) });
    });
  return { runner, jobs, pending };
}

function setup(opts: { devAllowLocal?: boolean; clock?: { t: number }; maxConcurrent?: number } = {}) {
  const store = new SqliteStore(':memory:');
  const clock = opts.clock ?? { t: Date.UTC(2026, 11, 2, 9, 0) };
  const fake = fakeRunner();
  const svc = new ScanService({
    store,
    guard: new UrlGuard({ allowLocal: opts.devAllowLocal ?? false, lookup: async (h) => DNS[h] ?? Promise.reject(new Error('ENOTFOUND')) }),
    runner: fake.runner,
    reportsDir: 'data-test/reports',
    devAllowLocal: opts.devAllowLocal ?? false,
    maxConcurrent: opts.maxConcurrent,
    now: () => clock.t,
  });
  return { svc, store, clock, ...fake };
}

const start = (svc: ScanService, url: unknown, ip = '203.0.113.10', extra: Record<string, unknown> = {}) => svc.start({ url, consent: true, ip, ...extra });
const code = (r: StartResult) => (r.ok ? 'ok' : r.code);

test('consent is required, and checked on the server (not just by the checkbox)', async () => {
  const { svc } = setup();
  for (const consent of [undefined, false, 'true', 'on', 1]) {
    const r = await svc.start({ url: 'shop.example', consent, ip: '203.0.113.10' });
    expect(code(r), String(consent)).toBe('consent');
  }
  expect(code(await svc.start({ url: 'shop.example', consent: true, ip: '203.0.113.10' }))).toBe('ok');
});

test('the consent timestamp, wording version and IP address are stored with the scan', async () => {
  const { svc, store, clock } = setup();
  const r = await start(svc, 'shop.example', '198.51.100.23');
  expect(r.ok).toBe(true);
  const rec = store.get((r as { id: string }).id)!;
  expect(rec).toMatchObject({ consentAt: clock.t, consentIp: '198.51.100.23', visitorIp: '198.51.100.23', consentVersion: CONSENT_VERSION, storeUrl: 'https://shop.example/' });
});

test('only http(s) addresses are accepted, and private or internal ones are refused with a plain message', async () => {
  const { svc } = setup();
  expect(code(await start(svc, 'ftp://shop.example/'))).toBe('invalid-url');
  expect(code(await start(svc, 'javascript:alert(1)'))).toBe('invalid-url');
  expect(code(await start(svc, ''))).toBe('invalid-url');
  expect(code(await start(svc, 42))).toBe('invalid-url');
  for (const url of ['http://127.0.0.1:4010', 'http://169.254.169.254/', 'http://[::1]/', 'http://10.1.1.1', 'sneaky.example', 'http://localhost:3000/']) {
    const r = await start(svc, url);
    expect(r.ok, url).toBe(false);
    expect((r as { message: string }).message).toMatch(/can't test this address/);
  }
});

test('DEV_ALLOW_LOCAL lets the mock store on 127.0.0.1 through, nothing else internal', async () => {
  const { svc } = setup({ devAllowLocal: true });
  expect(code(await start(svc, 'http://127.0.0.1:4010'))).toBe('ok');
  expect(code(await start(svc, 'http://10.0.0.1'))).toBe('unsafe');
  expect(code(await start(svc, 'http://[::1]:4010'))).toBe('unsafe');
});

test('one scan per store per 24 hours, however the address is typed, with a link to the earlier report', async () => {
  const { svc, clock, pending } = setup();
  const first = await start(svc, 'https://shop.example/products/x');
  expect(first.ok).toBe(true);
  pending[0].finish();
  await svc.queue.idle();
  for (const again of ['shop.example', 'http://WWW.Shop.Example/', 'https://shop.example/cart']) {
    clock.t += HOUR;
    const r = await start(svc, again, '198.51.100.99'); // a different visitor
    expect(code(r), again).toBe('domain-limit');
    expect(r).toMatchObject({ existingReportId: (first as { id: string }).id });
    expect((r as { message: string }).message).toMatch(/already checked shop\.example in the last 24 hours/);
  }
  expect(code(await start(svc, 'other.example', '198.51.100.99'))).toBe('ok'); // other stores are fine
  clock.t = clock.t - 3 * HOUR + 24 * HOUR + 60_000; // just over 24h after the first scan
  expect(code(await start(svc, 'shop.example', '198.51.100.99'))).toBe('ok');
});

test('the domain-limit message says when to try again', async () => {
  const { svc, clock } = setup();
  await start(svc, 'shop.example');
  clock.t += 2 * HOUR;
  const r = await start(svc, 'shop.example');
  expect(r).toMatchObject({ code: 'domain-limit' });
  const retryAt = (r as { retryAt: number }).retryAt;
  expect(retryAt - (clock.t - 2 * HOUR)).toBeGreaterThanOrEqual(24 * HOUR);
  expect(retryAt - (clock.t - 2 * HOUR)).toBeLessThanOrEqual(24 * HOUR + 60_000);
  expect((r as { message: string }).message).toMatch(/tomorrow at \d\d:\d\d UTC/);
});

test('DEV_ALLOW_LOCAL turns off the per-domain limit for 127.0.0.1 only; real domains stay limited in dev', async () => {
  const { svc } = setup({ devAllowLocal: true });
  for (let i = 0; i < 3; i++) expect(code(await start(svc, 'http://127.0.0.1:4010', `198.51.100.${i}`))).toBe('ok');
  expect(code(await start(svc, 'shop.example', '198.51.100.50'))).toBe('ok');
  expect(code(await start(svc, 'shop.example', '198.51.100.51'))).toBe('domain-limit');
  // Without the flag, 127.0.0.1 isn't even allowed.
  expect(code(await start(setup().svc, 'http://127.0.0.1:4010'))).toBe('unsafe');
});

test('five scans per visitor IP per day; the sixth gets a friendly message', async () => {
  const { svc, clock } = setup();
  const stores = ['a', 'b', 'c', 'd', 'e', 'f'].map((s) => `${s}.example`);
  for (const s of stores) DNS[s] = ['93.184.216.1'];
  for (const s of stores.slice(0, 5)) {
    expect(code(await start(svc, s, '203.0.113.77'))).toBe('ok');
    clock.t += HOUR;
  }
  const r = await start(svc, stores[5], '203.0.113.77');
  expect(code(r)).toBe('ip-limit');
  expect((r as { message: string }).message).toMatch(/used your 5 free checks for today/);
  expect(code(await start(svc, stores[5], '203.0.113.78'))).toBe('ok'); // a different visitor
  clock.t += 20 * HOUR; // the first of the five is now over 24h old
  DNS['g.example'] = ['93.184.216.1'];
  expect(code(await start(svc, 'g.example', '203.0.113.77'))).toBe('ok');
});

test('refused requests do not count towards the limits', async () => {
  const { svc } = setup();
  for (let i = 0; i < 8; i++) await start(svc, 'http://10.0.0.1/', '203.0.113.5');
  await svc.start({ url: 'shop.example', consent: false, ip: '203.0.113.5' });
  expect(code(await start(svc, 'shop.example', '203.0.113.5'))).toBe('ok');
});

test('at most 2 scans run at once; the rest wait in order and start as others finish', async () => {
  const { svc, pending } = setup({ devAllowLocal: true });
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) ids.push(((await start(svc, `http://127.0.0.1:${4010 + i}`, `198.51.100.${i}`)) as { id: string }).id);
  expect(pending).toHaveLength(2);
  expect(ids.map((id) => svc.queue.position(id))).toEqual([0, 0, 1, 2]);
  expect(svc.status(ids[3])).toMatchObject({ status: 'queued', queuePosition: 2 });
  pending[0].finish();
  await new Promise((r) => setTimeout(r, 10));
  expect(pending).toHaveLength(3);
  expect(pending[2].job.storeUrl).toBe('http://127.0.0.1:4012/');
  expect(ids.map((id) => svc.queue.position(id))).toEqual([undefined, 0, 0, 1]);
});

test('free scans never use Claude navigation: the job has no aiNav, whatever the browser sent', async () => {
  const { svc, jobs } = setup();
  await start(svc, 'shop.example', '203.0.113.9', { aiNav: true, 'ai-nav': true, options: { aiNav: true } });
  expect(jobs).toHaveLength(1);
  expect(Object.keys(jobs[0]).sort()).toEqual(['allowLocal', 'devices', 'outDir', 'storeUrl', 'timeoutMs']);
  expect(JSON.stringify(jobs[0])).not.toMatch(/ai/i);
});

test('free scans check an Android phone, then a desktop computer, whatever the browser asks for', async () => {
  const { svc, jobs } = setup();
  const id = ((await start(svc, 'shop.example', '203.0.113.9', { device: 'iphone-safari', devices: ['desktop-safari'] })) as { id: string }).id;
  expect(jobs[0].devices).toEqual(['mobile-chrome', 'desktop-chrome']);
  expect(jobs[0].timeoutMs).toBe(120_000); // each device
  expect(svc.status(id)!.devices).toEqual([
    { id: 'mobile-chrome', label: 'Android phone' },
    { id: 'desktop-chrome', label: 'Desktop computer' },
  ]);
});

test('progress is kept per device: the same step on two devices is two entries', async () => {
  const { svc, pending } = setup();
  const id = ((await start(svc, 'shop.example')) as { id: string }).id;
  pending[0].emit({ type: 'progress', step: 'Home page', device: 'mobile-chrome', status: 'pass' });
  pending[0].emit({ type: 'progress', step: 'Home page', device: 'desktop-chrome', status: 'running' });
  pending[0].emit({ type: 'progress', step: 'Home page', device: 'desktop-chrome', status: 'fail', detail: 'Error' });
  expect(svc.status(id)!.steps).toEqual([
    { step: 'Home page', device: 'mobile-chrome', status: 'pass' },
    { step: 'Home page', device: 'desktop-chrome', status: 'fail', detail: 'Error' },
  ]);
  pending[0].finish({ type: 'done', score: 40, findings: 1 });
  await svc.queue.idle();
});

test('progress from the worker is stored and pushed to subscribers, ending with the result', async () => {
  const { svc, pending } = setup();
  const id = ((await start(svc, 'shop.example')) as { id: string }).id;
  const seen: string[] = [];
  svc.subscribe(id, (v) => seen.push(`${v.status}:${v.steps.map((s) => `${s.step}=${s.status}`).join(',')}`));
  pending[0].emit({ type: 'progress', step: 'Home page', status: 'running' });
  pending[0].emit({ type: 'progress', step: 'Home page', status: 'pass', detail: 'Loaded' });
  pending[0].finish({ type: 'done', score: 72, findings: 2 });
  await svc.queue.idle();
  expect(seen).toEqual(['running:Home page=running', 'running:Home page=pass', 'done:Home page=pass', 'done:Home page=pass']);
  expect(svc.status(id)).toMatchObject({ status: 'done', steps: [{ step: 'Home page', status: 'pass', detail: 'Loaded' }] });
});

test('a store that redirects somewhere unsafe ends as "unsafe" with a plain message, not as a broken store', async () => {
  const { svc, pending } = setup();
  const id = ((await start(svc, 'shop.example')) as { id: string }).id;
  pending[0].finish({ type: 'unsafe', reason: 'private-address', message: "We can't test this address: it points to a private network, not a public online store." });
  await svc.queue.idle();
  expect(svc.status(id)).toMatchObject({ status: 'unsafe', message: expect.stringMatching(/private network/) });
});

test('email gate: the lead is stored with its IP and the privacy notice version, and its token unlocks only that report', async () => {
  const { svc, store, pending } = setup();
  const a = ((await start(svc, 'shop.example')) as { id: string }).id;
  const b = ((await start(svc, 'other.example')) as { id: string }).id;
  expect(svc.addLead(a, 'owner@shop.example', '203.0.113.4')).toMatchObject({ ok: false }); // not finished yet
  pending.forEach((p) => p.finish());
  await svc.queue.idle();
  expect(svc.addLead(a, 'not-an-email', '203.0.113.4')).toMatchObject({ ok: false });
  const r = svc.addLead(a, ' owner@shop.example ', '203.0.113.4');
  expect(r.ok).toBe(true);
  const token = (r as { token: string }).token;
  expect(store.forScan(a)).toEqual([expect.objectContaining({ email: 'owner@shop.example', ip: '203.0.113.4', noticeVersion: PRIVACY_NOTICE_VERSION })]);
  expect(svc.unlocked(a, token)).toBe(true);
  expect(svc.unlocked(b, token)).toBe(false);
  expect(svc.unlocked(a, undefined)).toBe(false);
  expect(svc.unlocked(a, 'guessed')).toBe(false);
});

test('report folders only ever use safe scan ids', () => {
  const { svc } = setup();
  expect(() => svc.reportDir('../../etc')).toThrow();
  expect(() => svc.reportDir('abc/def')).toThrow();
  expect(svc.reportDir('AbC123_-xyz')).toMatch(/AbC123_-xyz$/);
});

test('after a restart, interrupted scans are marked as errors and queued ones run again', async () => {
  const store = new SqliteStore(':memory:');
  const base = { domain: 'x', device: 'mobile' as const, createdAt: 1, visitorIp: 'i', consentAt: 1, consentIp: 'i', consentVersion: CONSENT_VERSION };
  store.create({ ...base, id: 'running001', storeUrl: 'https://a.example/' });
  store.update('running001', { status: 'running' });
  store.create({ ...base, id: 'queued0001', storeUrl: 'https://b.example/' });
  const fake = fakeRunner();
  const svc = new ScanService({ store, guard: new UrlGuard(), runner: fake.runner, reportsDir: 'r', devAllowLocal: false });
  svc.recover();
  expect(store.get('running001')).toMatchObject({ status: 'error', message: expect.stringMatching(/interrupted/) });
  expect(fake.jobs.map((j) => j.storeUrl)).toEqual(['https://b.example/']);
});
