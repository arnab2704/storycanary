/**
 * Email delivery: the emails' content, the per-address and per-IP limits, leaving the list (and never being
 * emailed again), the send log, and driver selection. Nothing here calls Resend: it gets a fake fetch.
 * The Mailpit path is tested against a tiny fake SMTP server on a local port.
 */
import { expect, test } from '@playwright/test';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { UrlGuard } from '@storecanary/scanner/guard';
import { ownerReport } from '@storecanary/scanner/view';
import type { ScanResult } from '@storecanary/scanner/types';
import { CONSENT_VERSION, EMAIL_LIMITS, PRIVACY_NOTICE_VERSION, WAITLIST_OFFER_VERSION } from '../lib/config';
import { createSender } from '../lib/email';
import { emailHash, maskEmail } from '../lib/email/address';
import { DevSender } from '../lib/email/dev-sender';
import { buildEml } from '../lib/email/mime';
import { ResendSender, turnOffResendTracking } from '../lib/email/resend-sender';
import { DAILY_CHECKS_LINE, reportEmail, waitlistConfirmEmail, type EmailContext } from '../lib/email/templates';
import type { EmailSender, OutgoingEmail } from '../lib/email/types';
import { MailService } from '../lib/mail';
import { ScanService } from '../lib/scans';
import { SqliteStore } from '../lib/store';

const NOW = Date.UTC(2026, 11, 3, 9, 0);
const HOUR = 3600_000;
const CTX: EmailContext = { operator: '[Operator]', baseUrl: 'https://storecanary.example' };
const example = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'example-report', 'report.json'), 'utf8')) as ScanResult;
const tmp = () => mkdtempSync(path.join(tmpdir(), 'storecanary-email-'));

/** Records what it was asked to send. */
class FakeSender implements EmailSender {
  readonly name = 'fake';
  sent: OutgoingEmail[] = [];
  fail = false;
  async send(email: OutgoingEmail) {
    this.sent.push(email);
    return this.fail ? { ok: false as const, error: 'mailbox unavailable' } : { ok: true as const, id: `fake-${this.sent.length}` };
  }
}

function setup() {
  let now = NOW;
  const store = new SqliteStore(':memory:');
  const sender = new FakeSender();
  const lines: string[] = [];
  const mail = new MailService({ store, sender, ctx: CTX, now: () => now, log: (l) => lines.push(l) });
  const scans = new ScanService({
    store,
    guard: new UrlGuard({ allowLocal: false, lookup: async () => ['93.184.215.14'] }),
    runner: async () => undefined,
    reportsDir: 'data-test/reports',
    devAllowLocal: false,
    now: () => now,
  });
  store.create({ id: 'scana', storeUrl: 'https://mockthreads.example/', domain: 'mockthreads.example', device: 'mobile-chrome,desktop-chrome', createdAt: NOW, visitorIp: '203.0.113.1', consentAt: NOW, consentIp: '203.0.113.1', consentVersion: CONSENT_VERSION });
  store.update('scana', { status: 'done' });
  return { store, sender, mail, scans, lines, tick: (ms: number) => (now += ms) };
}

const send = (mail: MailService, to: string, ip = '203.0.113.7') => mail.sendReport({ scanId: 'scana', to, ip, report: example });

test.describe('the report email', () => {
  const r = ownerReport(example, { unlocked: true });
  const email = reportEmail(r, { to: 'owner@shop.example', scanId: 'scana' }, CTX);

  test('subject: score and store', () => {
    expect(email.subject).toBe('Your store check: 67/100 — mockthreads.example');
  });

  test('HTML and plain text both carry the score, its label, the summary, every finding with its fix, the button and the daily-checks line', () => {
    expect(example.findings.length).toBeGreaterThan(1); // the web page would lock all but one: the email shows them all
    for (const body of [email.html, email.text]) {
      expect(body).toContain('67');
      expect(body).toContain('Worth fixing');
      for (const f of example.findings) {
        expect(body.replace(/&#39;/g, "'").replace(/&quot;/g, '"')).toContain(f.title);
        expect(body.replace(/&#39;/g, "'").replace(/&quot;/g, '"')).toContain(f.fix);
      }
      expect(body).toContain('https://storecanary.example/r/scana');
      expect(body).toContain(DAILY_CHECKS_LINE);
      expect(body).toContain('Sent by [Operator] because you asked us to email you this report about mockthreads.example');
      expect(body).toContain('https://storecanary.example/privacy');
    }
    expect(DAILY_CHECKS_LINE).toBe('Want daily checks? Reply to this email or join the list on your report.');
    expect(email.text).toContain('Score: 67/100 — Worth fixing');
    expect(email.text).toContain('See your full report: https://storecanary.example/r/scana');
    expect(email.html).toMatch(/<a href="https:\/\/storecanary\.example\/r\/scana"[^>]*>See your full report<\/a>/);
  });

  test('no images or tracking pixels; a logo only when one is set', () => {
    expect(email.html).not.toMatch(/<img/i);
    expect(email.html).not.toMatch(/url\(/i);
    const withLogo = reportEmail(r, { to: 'owner@shop.example', scanId: 'scana' }, { ...CTX, logoUrl: 'https://storecanary.example/logo.png' });
    expect(withLogo.html.match(/<img[^>]*>/gi)).toEqual([expect.stringContaining('src="https://storecanary.example/logo.png"')]);
  });

  test('anything from the scanned store is escaped', () => {
    const evil: ScanResult = { ...example, findings: [{ ...example.findings[0], title: '<script>alert(1)</script> & "x"', fix: '<img src=x onerror=alert(1)>' }] };
    const e = reportEmail(ownerReport(evil, { unlocked: true }), { to: 'a@b.example', scanId: 'scana' }, CTX);
    expect(e.html).not.toContain('<script>');
    expect(e.html).not.toMatch(/<img/i);
    expect(e.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;');
  });

  test('box ticked: one email. The list confirmation is a section of the report email, with the leave link and one-click unsubscribe', () => {
    expect(email.headers).toBeUndefined();
    expect(email.text).not.toContain('early-access list');
    expect(email.text).not.toContain('/leave/');
    const listed = reportEmail(r, { to: 'owner@shop.example', scanId: 'scana', listToken: 'tok_1234567890' }, CTX);
    expect(listed.html).toContain('You&#39;re on the early-access list for daily checks');
    expect(listed.text).toContain("YOU'RE ON THE EARLY-ACCESS LIST FOR DAILY CHECKS");
    expect(listed.text).toContain('Reply STOP or click here to leave: https://storecanary.example/leave/tok_1234567890');
    expect(listed.html).toContain('Reply STOP or <a href="https://storecanary.example/leave/tok_1234567890">click here to leave</a>');
    expect(listed.text).not.toContain(DAILY_CHECKS_LINE); // already on the list: no "want daily checks?"
    expect(listed.text).toContain('Leave the list or stop all emails: https://storecanary.example/leave/tok_1234567890');
    // Mail apps' "Unsubscribe" button POSTs to the API endpoint; the visible link opens the leave page.
    expect(listed.headers).toEqual({ 'List-Unsubscribe': '<https://storecanary.example/api/leave/tok_1234567890>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  });

  test('no jargon', async () => {
    const { jargonIn } = await import('@storecanary/scanner/view');
    const words = email.text.replace(/https?:\/\/\S+/g, '[link]'); // the links themselves aren't wording
    expect(words.split('\n').flatMap(jargonIn)).toEqual([]);
  });
});

test('the separate confirmation (only when no report email goes out): the agreed sentence, a leave link and one-click unsubscribe', () => {
  const e = waitlistConfirmEmail({ to: 'owner@shop.example', host: 'mockthreads.example', leaveToken: 'tok_1234567890' }, CTX);
  expect(e.subject).toBe("You're on the early-access list for daily checks");
  expect(e.text).toContain("You're on the early-access list for daily checks. Reply STOP or click here to leave: https://storecanary.example/leave/tok_1234567890");
  expect(e.html).toContain('Reply STOP or <a href="https://storecanary.example/leave/tok_1234567890">click here to leave</a>');
  expect(e.headers!['List-Unsubscribe']).toBe('<https://storecanary.example/api/leave/tok_1234567890>');
  expect(e.text).toContain('Sent by [Operator]');
  expect(e.text).toContain('https://storecanary.example/privacy');
});

test.describe('limits', () => {
  test(`at most ${EMAIL_LIMITS.perAddress.max} emails to one address in 24 hours, however it is typed`, async () => {
    const { mail, sender, tick } = setup();
    expect(EMAIL_LIMITS.perAddress.max).toBe(3);
    expect(await send(mail, 'owner@shop.example')).toBe('sent');
    expect(await send(mail, 'Owner@Shop.example')).toBe('sent');
    expect(await send(mail, ' OWNER@shop.example ')).toBe('sent');
    expect(await send(mail, 'owner@shop.example')).toBe('limited');
    expect(await send(mail, 'owner@shop.example', '198.51.100.9')).toBe('limited'); // a new IP doesn't reset it
    expect(sender.sent).toHaveLength(3);
    expect(await send(mail, 'someone-else@shop.example')).toBe('sent');
    tick(24 * HOUR + 1);
    expect(await send(mail, 'owner@shop.example')).toBe('sent');
  });

  test(`at most ${EMAIL_LIMITS.perIp.max} emails for one IP address in 24 hours`, async () => {
    const { mail, sender, tick } = setup();
    expect(EMAIL_LIMITS.perIp.max).toBe(20);
    for (let i = 0; i < 20; i++) expect(await send(mail, `owner${i}@shop.example`, '203.0.113.50')).toBe('sent');
    expect(await send(mail, 'owner20@shop.example', '203.0.113.50')).toBe('limited');
    expect(await send(mail, 'owner20@shop.example', '203.0.113.51')).toBe('sent');
    expect(sender.sent).toHaveLength(21);
    tick(24 * HOUR + 1);
    expect(await send(mail, 'owner21@shop.example', '203.0.113.50')).toBe('sent');
  });

  test('a failed send counts towards the limits; one refused by a limit does not', async () => {
    const { mail, sender, store } = setup();
    sender.fail = true;
    expect(await send(mail, 'owner@shop.example')).toBe('failed');
    sender.fail = false;
    expect(await send(mail, 'owner@shop.example')).toBe('sent');
    expect(await send(mail, 'owner@shop.example')).toBe('sent');
    expect(await send(mail, 'owner@shop.example')).toBe('limited');
    expect(await send(mail, 'owner@shop.example')).toBe('limited');
    expect(store.emailsSince({ toHash: emailHash('owner@shop.example') }, 0)).toBe(3);
  });
});

test.describe('leaving', () => {
  test('one leave token per address, the same in every email; a token is never removed by just existing', () => {
    const { store, scans } = setup();
    const first = scans.addLead('scana', 'Owner@shop.example', '203.0.113.7', { daily: true });
    expect(first).toMatchObject({ ok: true, joinedWaitlist: true, onList: true, leaveToken: expect.stringMatching(/^[\w-]{24}$/) });
    const again = scans.addLead('scana', 'owner@shop.example', '203.0.113.7', {}); // not ticked, but still on the list
    expect(again).toMatchObject({ joinedWaitlist: false, onList: true, leaveToken: (first as { leaveToken: string }).leaveToken });
    const notOnList = scans.addLead('scana', 'nobody@shop.example', '203.0.113.7', {});
    expect(notOnList).toMatchObject({ joinedWaitlist: false, onList: false });
    expect(notOnList).not.toHaveProperty('leaveToken');
    expect(store.knownLeaveToken((first as { leaveToken: string }).leaveToken)).toBe(true);
    expect(store.waitlist()).toHaveLength(1);
  });

  test('"Leave the list" stops list emails only: a report the person asks for later is still sent', async () => {
    const { store, scans, mail, sender } = setup();
    const r = scans.addLead('scana', 'owner@shop.example', '203.0.113.7', { daily: true }) as { leaveToken: string };
    expect(mail.leave(r.leaveToken, 'list')).toBe(true);
    expect(store.waitlist()).toEqual([]);
    expect(store.stops('OWNER@shop.example')).toEqual({ list: true, all: false });
    expect(await mail.sendWaitlistConfirmation({ scanId: 'scana', to: 'Owner@Shop.example', ip: '203.0.113.7', host: 'x', leaveToken: r.leaveToken })).toBe('left-list');
    expect(sender.sent).toEqual([]);
    expect(await send(mail, 'owner@shop.example')).toBe('sent'); // a report email
    expect(sender.sent.map((e) => e.kind)).toEqual(['report']);
    expect(mail.leave('not-a-real-token-123', 'list')).toBe(false);
  });

  test('ticking the box again re-joins: a new sign-up with its own time and notice version, and the same leave link', async () => {
    const { store, scans, mail, sender, tick } = setup();
    const r = scans.addLead('scana', 'owner@shop.example', '203.0.113.7', { daily: true }) as { leaveToken: string };
    mail.leave(r.leaveToken, 'list');
    tick(HOUR);
    const back = scans.addLead('scana', 'owner@shop.example', '198.51.100.2', { daily: true });
    expect(back).toMatchObject({ joinedWaitlist: true, onList: true, leaveToken: r.leaveToken });
    expect(store.waitlist()).toEqual([expect.objectContaining({ email: 'owner@shop.example', createdAt: NOW + HOUR, ip: '198.51.100.2', noticeVersion: PRIVACY_NOTICE_VERSION, offerVersion: WAITLIST_OFFER_VERSION })]);
    expect(store.stops('owner@shop.example')).toEqual({ list: false, all: false });
    expect(await mail.sendWaitlistConfirmation({ scanId: 'scana', to: 'owner@shop.example', ip: '203.0.113.7', host: 'x', leaveToken: r.leaveToken })).toBe('sent');
    expect(sender.sent).toHaveLength(1);
  });

  test('"Stop all emails" blocks everything, reports included, and ticking the box does not undo it', async () => {
    const { store, scans, mail, sender } = setup();
    const r = scans.addLead('scana', 'owner@shop.example', '203.0.113.7', { daily: true }) as { leaveToken: string };
    expect(mail.leave(r.leaveToken, 'all')).toBe(true);
    expect(store.waitlist()).toEqual([]);
    expect(store.stops('owner@shop.example')).toEqual({ list: true, all: true });
    expect(await send(mail, 'owner@shop.example')).toBe('stopped-all');
    expect(await mail.sendWaitlistConfirmation({ scanId: 'scana', to: 'owner@shop.example', ip: '203.0.113.7', host: 'x', leaveToken: r.leaveToken })).toBe('stopped-all');
    expect(sender.sent).toEqual([]);
    expect(scans.addLead('scana', 'owner@shop.example', '203.0.113.7', { daily: true })).toMatchObject({ ok: true, joinedWaitlist: false, onList: false });
    expect(store.waitlist()).toEqual([]);
    // The same link can stop everything after leaving the list first.
    const { store: s2, scans: scans2, mail: mail2 } = setup();
    const t = (scans2.addLead('scana', 'b@shop.example', '203.0.113.7', { daily: true }) as { leaveToken: string }).leaveToken;
    mail2.leave(t, 'list');
    expect(mail2.leave(t, 'all')).toBe(true);
    expect(s2.stops('b@shop.example')).toEqual({ list: true, all: true });
  });

  test('stops are kept as a fingerprint per type, never the address', () => {
    const { store, scans, mail } = setup();
    mail.leave((scans.addLead('scana', 'one@shop.example', '203.0.113.7', { daily: true }) as { leaveToken: string }).leaveToken, 'list');
    mail.leave((scans.addLead('scana', 'two@shop.example', '203.0.113.7', { daily: true }) as { leaveToken: string }).leaveToken, 'all');
    const rows = store.db.prepare('SELECT email_hash, scope FROM email_stops ORDER BY scope, email_hash').all();
    expect(JSON.stringify(rows) + JSON.stringify(store.db.prepare('SELECT * FROM leave_tokens').all())).not.toContain('@');
    expect(rows).toEqual(
      expect.arrayContaining([
        { email_hash: emailHash('one@shop.example'), scope: 'list' },
        { email_hash: emailHash('two@shop.example'), scope: 'list' },
        { email_hash: emailHash('two@shop.example'), scope: 'all' },
      ]),
    );
    expect(store.stats()).toMatchObject({ leftList: 1, stoppedAll: 1 });
  });

  test('"Reply STOP" by hand: leaving by address, list only or everything', async () => {
    const { store, scans, mail } = setup();
    scans.addLead('scana', 'owner@shop.example', '203.0.113.7', { daily: true });
    expect(store.leaveByEmail(' OWNER@shop.example', 'list', NOW)).toBe(1);
    expect(store.waitlist()).toEqual([]);
    expect(await send(mail, 'owner@shop.example')).toBe('sent');
    store.leaveByEmail('owner@shop.example', 'all', NOW);
    expect(await send(mail, 'owner@shop.example')).toBe('stopped-all');
  });

  test('a database from the first email version: its "left the list" rows mean list only', () => {
    const file = path.join(tmp(), 'old.db');
    const old = new SqliteStore(file);
    old.db.exec('CREATE TABLE email_left_list (email_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL)');
    old.db.prepare('INSERT INTO email_left_list VALUES (?, ?)').run(emailHash('gone@shop.example'), NOW);
    old.close();
    const store = new SqliteStore(file);
    expect(store.stops('gone@shop.example')).toEqual({ list: true, all: false });
    expect(store.db.prepare("SELECT name FROM sqlite_master WHERE name = 'email_left_list'").get()).toBeUndefined();
    store.close();
  });

  test('a deletion request removes the send log and leave links but keeps what the person asked us to stop', async () => {
    const { store, mail, scans } = setup();
    const t = (scans.addLead('scana', 'owner@shop.example', '203.0.113.7', { daily: true }) as { leaveToken: string }).leaveToken;
    await send(mail, 'owner@shop.example');
    mail.leave(t, 'all');
    expect(store.deleteByEmail('owner@shop.example').emailLogEntries).toBe(1);
    expect(store.emailLog()).toEqual([]);
    expect(store.knownLeaveToken(t)).toBe(false);
    expect(store.stops('owner@shop.example')).toEqual({ list: true, all: true });
  });
});

test('the send log: result, masked address and driver id, never the email itself', async () => {
  const { mail, store, sender, lines } = setup();
  await send(mail, 'owner@shop.example');
  sender.fail = true;
  await send(mail, 'second@shop.example');
  const log = store.emailLog();
  expect(log).toEqual([
    expect.objectContaining({ kind: 'report', toMasked: 's***@shop.example', status: 'failed', error: 'mailbox unavailable', driver: 'fake', ip: '203.0.113.7' }),
    expect.objectContaining({ kind: 'report', scanId: 'scana', toMasked: 'o***@shop.example', status: 'sent', providerId: 'fake-1', toHash: emailHash('owner@shop.example') }),
  ]);
  const everything = JSON.stringify(store.db.prepare('SELECT * FROM email_log').all()) + lines.join('\n');
  expect(everything).not.toContain('owner@shop.example');
  expect(everything).not.toContain(example.findings[0].fix);
  expect(everything).not.toContain('Your store check');
  expect(lines[0]).toBe('[email] report to o***@shop.example: sent (fake, fake-1)');
  expect(maskEmail(' Jo@Shop.Example ')).toBe('j***@shop.example');
});

test.describe('drivers', () => {
  const env = { driver: 'dev', from: 'StoreCanary <reports@storecanary.localhost>', outboxDir: 'unused' };

  test('EMAIL_DRIVER picks the driver; "dev" is the default; mistakes are explained', () => {
    expect(createSender({ ...env, driver: '' }).name).toBe('dev');
    expect(createSender(env).name).toBe('dev');
    expect(createSender({ ...env, driver: 'resend', resendApiKey: 're_test', from: 'StoreCanary <reports@storecanary.example>' }).name).toBe('resend');
    expect(() => createSender({ ...env, driver: 'resend' })).toThrow('EMAIL_DRIVER=resend needs RESEND_API_KEY and EMAIL_FROM in .env');
    expect(() => createSender({ ...env, driver: 'resend', resendApiKey: 're_test' })).toThrow('EMAIL_DRIVER=resend needs EMAIL_FROM in .env');
    expect(() => createSender({ ...env, driver: 'sendgrid' })).toThrow('Unknown EMAIL_DRIVER "sendgrid". Use "dev" or "resend".');
  });

  test('resend: one POST to /emails with the key in the header only, both bodies, no tracking options', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Response.json({ id: 'resend-id-1' });
    }) as unknown as typeof fetch;
    const s = new ResendSender({ apiKey: 're_secret_key', from: 'StoreCanary <reports@storecanary.example>', replyTo: 'hello@storecanary.example', fetch: fakeFetch });
    const email = waitlistConfirmEmail({ to: 'owner@shop.example', host: 'mockthreads.example', leaveToken: 'tok_1234567890' }, CTX);
    expect(await s.send(email)).toEqual({ ok: true, id: 'resend-id-1' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.resend.com/emails');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer re_secret_key');
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toEqual({
      from: 'StoreCanary <reports@storecanary.example>',
      to: ['owner@shop.example'],
      subject: email.subject,
      html: email.html,
      text: email.text,
      reply_to: 'hello@storecanary.example',
      headers: email.headers,
      tags: [{ name: 'kind', value: 'waitlist-confirm' }],
    });
    expect(calls[0].init.body).not.toContain('re_secret_key');
  });

  test('resend: errors are reported without the key', async () => {
    const answer = (res: Response | Error) =>
      new ResendSender({ apiKey: 're_secret_key', from: 'a@b.example', fetch: (async () => { if (res instanceof Error) throw res; return res; }) as unknown as typeof fetch });
    const email = waitlistConfirmEmail({ to: 'o@shop.example', host: 'h', leaveToken: 'tok_1234567890' }, CTX);
    expect(await answer(Response.json({ name: 'validation_error', message: 'The domain is not verified' }, { status: 403 })).send(email)).toEqual({ ok: false, error: 'Resend answered 403: The domain is not verified' });
    const down = await answer(new Error('getaddrinfo ENOTFOUND')).send(email);
    expect(down).toEqual({ ok: false, error: 'Could not reach Resend: getaddrinfo ENOTFOUND' });
    expect(JSON.stringify(down)).not.toContain('re_secret');
  });

  test('resend: the setup script turns off open and click tracking on the sending domain', async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string, init: RequestInit = {}) => {
      calls.push(`${init.method ?? 'GET'} ${url} ${init.body ?? ''}`.trim());
      if (url.endsWith('/domains')) return Response.json({ data: [{ id: 'd1', name: 'other.example' }, { id: 'd2', name: 'storecanary.example', open_tracking: true, click_tracking: false }] });
      return Response.json({ object: 'domain', id: 'd2' });
    }) as unknown as typeof fetch;
    expect(await turnOffResendTracking({ apiKey: 'k', from: 'StoreCanary <reports@StoreCanary.example>', fetch: fakeFetch })).toBe('Turned off open and click tracking for storecanary.example.');
    expect(calls).toEqual(['GET https://api.resend.com/domains', 'PATCH https://api.resend.com/domains/d2 {"open_tracking":false,"click_tracking":false}']);
  });

  test('dev: saves .eml and .html to the outbox; Mailpit down is a warning, not a failure', async () => {
    const outboxDir = tmp();
    const warnings: string[] = [];
    const s = new DevSender({ outboxDir, from: 'StoreCanary <reports@storecanary.localhost>', mailpitSmtp: '127.0.0.1:9', warn: (m) => warnings.push(m), now: () => new Date(NOW) });
    const email = reportEmail(ownerReport(example, { unlocked: true }), { to: 'owner@shop.example', scanId: 'scana' }, CTX);
    const r = await s.send(email);
    expect(r).toEqual({ ok: true, id: expect.stringMatching(/^2026-12-03T09-00-00-000Z-report-[0-9a-f]{12}$/) });
    const files = readdirSync(outboxDir).sort();
    expect(files).toEqual([`${(r as { id: string }).id}.eml`, `${(r as { id: string }).id}.html`]);
    expect(readFileSync(path.join(outboxDir, files[1]), 'utf8')).toBe(email.html);
    const eml = readFileSync(path.join(outboxDir, files[0]), 'utf8');
    expect(eml).toContain('To: owner@shop.example');
    expect(eml).toContain('Content-Type: multipart/alternative');
    expect(warnings).toEqual([expect.stringContaining('saved to the outbox, but Mailpit at 127.0.0.1:9 did not take it')]);
  });

  test('dev with MAILPIT_SMTP: the message reaches the SMTP server in full', async () => {
    const received: string[] = [];
    const server = createServer((socket) => {
      socket.setEncoding('utf8');
      let data = false;
      let buf = '';
      socket.write('220 fake ESMTP\r\n');
      socket.on('data', (chunk: string) => {
        buf += chunk;
        if (data) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          received.push(buf.slice(0, end));
          buf = buf.slice(end + 5);
          data = false;
          socket.write('250 queued\r\n');
        }
        for (let i = buf.indexOf('\r\n'); !data && i >= 0; i = buf.indexOf('\r\n')) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          received.push(line);
          if (line.startsWith('EHLO')) socket.write('250-fake\r\n250 SIZE 1000000\r\n');
          else if (line === 'DATA') {
            data = true;
            socket.write('354 go ahead\r\n');
          } else if (line === 'QUIT') socket.end('221 bye\r\n');
          else socket.write('250 ok\r\n');
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const port = (server.address() as AddressInfo).port;
      const warnings: string[] = [];
      const s = new DevSender({ outboxDir: tmp(), from: 'StoreCanary <reports@storecanary.localhost>', mailpitSmtp: `127.0.0.1:${port}`, warn: (m) => warnings.push(m) });
      const email: OutgoingEmail = { kind: 'report', to: 'owner@shop.example', subject: 'Your store check: 67/100 — shop', html: '<p>hi</p>', text: '.starts with a dot\nnext' };
      expect(await s.send(email)).toMatchObject({ ok: true });
      expect(warnings).toEqual([]);
      expect(received.slice(0, 4)).toEqual(['EHLO storecanary.localhost', 'MAIL FROM:<reports@storecanary.localhost>', 'RCPT TO:<owner@shop.example>', 'DATA']);
      expect(received[4]).toContain('Subject: =?UTF-8?B?');
      expect(received[5]).toBe('QUIT');
    } finally {
      server.close();
    }
  });
});

test('the .eml: encoded subject, both parts, extra headers kept', () => {
  const eml = buildEml(
    { kind: 'report', to: 'o@shop.example', subject: 'Your store check: 67/100 — shop', html: '<p>é</p>', text: 'é', headers: { 'List-Unsubscribe': '<https://x.example/leave/t>' } },
    { from: 'StoreCanary <reports@storecanary.example>', date: new Date(NOW) },
  );
  expect(eml).toContain(`Subject: =?UTF-8?B?${Buffer.from('Your store check: 67/100 — shop').toString('base64')}?=`);
  expect(eml).toContain('From: StoreCanary <reports@storecanary.example>');
  expect(eml).toContain('Date: Thu, 03 Dec 2026 09:00:00 +0000');
  expect(eml).toContain('List-Unsubscribe: <https://x.example/leave/t>');
  expect(eml).toContain(Buffer.from('<p>é</p>').toString('base64'));
  expect(eml.match(/Content-Type: text\/(plain|html); charset=utf-8/g)).toEqual(['Content-Type: text/plain; charset=utf-8', 'Content-Type: text/html; charset=utf-8']);
});
