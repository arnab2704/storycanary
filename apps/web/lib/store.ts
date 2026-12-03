/**
 * Scan and lead records, behind small interfaces so SQLite can later be swapped for Supabase/Postgres.
 * SQLite comes from Node's built-in node:sqlite (no native build). It is loaded with process.getBuiltinModule so
 * the Next.js bundler never tries to resolve it.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import type { ScanProgress } from '@storecanary/scanner/types';
import { emailHash, normaliseEmail } from './email/address';

export type ScanStatus = 'queued' | 'running' | 'done' | 'unsafe' | 'error';

export interface ScanRecord {
  id: string;
  storeUrl: string;
  /** Rate-limit key: lower-case host without "www.". */
  domain: string;
  /** Device profiles, comma-separated (e.g. "mobile-chrome,desktop-chrome"); older rows say "mobile" or "desktop". */
  device: string;
  status: ScanStatus;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  /** Removed after the retention period. */
  visitorIp?: string;
  consentAt: number;
  consentIp?: string;
  consentVersion: string;
  /** Latest status of each journey step, in order. */
  progress: ScanProgress[];
  score?: number;
  /** Owner-facing message for unsafe/error. */
  message?: string;
  /** Set when the report folder (report and screenshots) was deleted by retention. */
  reportDeletedAt?: number;
}

export interface NewScan {
  id: string;
  storeUrl: string;
  domain: string;
  /** Device profiles, comma-separated (e.g. "mobile-chrome,desktop-chrome"); older rows say "mobile" or "desktop". */
  device: string;
  createdAt: number;
  visitorIp: string;
  consentAt: number;
  consentIp: string;
  consentVersion: string;
}

export interface ScanStore {
  create(s: NewScan): ScanRecord;
  get(id: string): ScanRecord | undefined;
  update(id: string, patch: Partial<Pick<ScanRecord, 'status' | 'startedAt' | 'finishedAt' | 'progress' | 'score' | 'message'>>): void;
  /** Scans that count towards limits (everything except worker errors) since a time. */
  countForDomainSince(domain: string, since: number): number;
  countForIpSince(ip: string, since: number): number;
  /** Most recent finished scan for a domain since a time, to link to instead of rescanning. */
  latestDoneForDomain(domain: string, since: number): ScanRecord | undefined;
  /** Durations of recent finished scans, newest first, for the time estimate. */
  recentDurationsMs(limit: number): number[];
  withStatus(status: ScanStatus): ScanRecord[];
}

export interface Lead {
  scanId: string;
  email: string;
  ip?: string;
  noticeVersion: string;
  createdAt: number;
  /** Random; kept in the visitor's cookie to unlock the full report. */
  token: string;
}

export interface LeadStore {
  add(lead: Lead): void;
  /** True when this token unlocked this scan's report. */
  unlocks(scanId: string, token: string): boolean;
  forScan(scanId: string): Lead[];
}

/** Monitoring waitlist sign-up. Kept apart from report emails (leads): a different purpose and notice. */
export interface WaitlistSignup {
  scanId: string;
  email: string;
  ip?: string;
  noticeVersion: string;
  /** Which price and offer wording the visitor saw. */
  offerVersion: string;
  createdAt: number;
  /** Random; the one-click leave link. Every sign-up for one address shares the same token. */
  leaveToken?: string;
}

/** A "Not for me" answer; the reason is optional free text. */
export interface WaitlistDecline {
  /** Removed by retention or a deletion request, so the answer can't be linked back to a person. */
  scanId?: string;
  reason?: string;
  ip?: string;
  noticeVersion: string;
  offerVersion: string;
  createdAt: number;
}

export interface WaitlistStore {
  /** Stores a sign-up once per report and email address. */
  joinWaitlist(s: WaitlistSignup): void;
  /** One answer per report: a later answer replaces the earlier one. */
  decline(d: WaitlistDecline): void;
  waitlist(): WaitlistSignup[];
  declines(): WaitlistDecline[];
  /** Is this address on the daily-checks list (any capitalisation)? */
  onWaitlist(email: string): boolean;
}

/**
 * Refused sends: "left-list" is a list email to an address that left the daily-checks list;
 * "stopped-all" is any email to an address that chose "Stop all emails from StoreCanary".
 */
export type EmailStatus = 'sent' | 'failed' | 'limited' | 'left-list' | 'stopped-all';

/**
 * What an address asked us to stop. "list": daily-checks list emails only (report emails it asks for still go).
 * "all": every email, including reports.
 */
export type SuppressionScope = 'list' | 'all';

/** One send attempt. Never the email's body: only what's needed to troubleshoot and to apply the limits. */
export interface EmailLogEntry {
  createdAt: number;
  kind: string;
  scanId?: string;
  /** emailHash() of the recipient. */
  toHash: string;
  /** "o***@shop.example". */
  toMasked: string;
  /** The visitor's IP address that asked for it; removed by retention. */
  ip?: string;
  driver: string;
  status: EmailStatus;
  /** The driver's message id (the outbox file name, or Resend's id). */
  providerId?: string;
  error?: string;
}

/**
 * Email sending: the send log (for limits and troubleshooting), leave tokens, and what each address asked us to
 * stop. Stops are kept as a fingerprint of the address (emailHash), never the address itself.
 */
export interface MailStore {
  logEmail(e: EmailLogEntry): void;
  /** Emails sent or attempted (not ones refused by a limit) to an address, or for an IP address, since a time. */
  emailsSince(by: { toHash: string } | { ip: string }, since: number): number;
  /** What this address asked us to stop. */
  stops(email: string): { list: boolean; all: boolean };
  /** Ticking the daily-checks box again is new consent: it clears an earlier "leave the list" (never "stop all"). */
  clearListStop(email: string): void;
  /** The address's leave token: one per address, created the first time, the same in every email after that. */
  leaveToken(email: string, now: number): string;
  /** Does this token exist? (The leave page looks the same either way, so this is only for tests and logs.) */
  knownLeaveToken(token: string): boolean;
  /**
   * The leave page's buttons (POST only): "list" removes every sign-up for the token's address and stops list
   * emails; "all" does that and stops every email, reports included. False for an unknown token.
   */
  leaveByToken(token: string, scope: SuppressionScope, now: number): boolean;
  /** For "Reply STOP" by hand: the same, by address. Returns how many sign-ups were removed. */
  leaveByEmail(email: string, scope: SuppressionScope, now: number): number;
}

/** Pages whose views are counted. */
export const PAGES = ['landing', 'report', 'example'] as const;
export type PageName = (typeof PAGES)[number];

export interface Stats {
  scans: number;
  scansByStatus: Partial<Record<ScanStatus, number>>;
  reportEmails: number;
  waitlistSignups: number;
  notForMe: number;
  /** Page views counted on the server, all time. Only daily totals are stored: no cookies, IPs or visitors. */
  views: Record<PageName, number>;
  /** Send attempts by status, all time (within the log's retention). */
  emails: Partial<Record<EmailStatus, number>>;
  /** Addresses that left the daily-checks list (and haven't re-joined), and those that stopped all emails. */
  leftList: number;
  stoppedAll: number;
  /** Non-empty "what would make it worth it?" answers, oldest first. */
  reasons: string[];
}

export interface PruneResult {
  scans: number;
  leads: number;
  waitlist: number;
  declines: number;
  emailLog: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS scans (
  id TEXT PRIMARY KEY,
  store_url TEXT NOT NULL,
  domain TEXT NOT NULL,
  device TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  visitor_ip TEXT,
  consent_at INTEGER NOT NULL,
  consent_ip TEXT,
  consent_version TEXT NOT NULL,
  progress TEXT NOT NULL DEFAULT '[]',
  score INTEGER,
  message TEXT
);
CREATE INDEX IF NOT EXISTS scans_domain ON scans (domain, created_at);
CREATE INDEX IF NOT EXISTS scans_ip ON scans (visitor_ip, created_at);
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id),
  email TEXT NOT NULL,
  ip TEXT,
  notice_version TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  token TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS leads_scan ON leads (scan_id);
CREATE TABLE IF NOT EXISTS waitlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id),
  email TEXT NOT NULL,
  ip TEXT,
  notice_version TEXT NOT NULL,
  offer_version TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (scan_id, email)
);
CREATE TABLE IF NOT EXISTS waitlist_declines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT UNIQUE REFERENCES scans(id),
  reason TEXT,
  ip TEXT,
  notice_version TEXT NOT NULL,
  offer_version TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS page_views (
  day TEXT NOT NULL,
  page TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, page)
);
CREATE TABLE IF NOT EXISTS email_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  scan_id TEXT,
  to_hash TEXT NOT NULL,
  to_masked TEXT NOT NULL,
  ip TEXT,
  driver TEXT NOT NULL,
  status TEXT NOT NULL,
  provider_id TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS email_log_to ON email_log (to_hash, created_at);
CREATE INDEX IF NOT EXISTS email_log_ip ON email_log (ip, created_at);
CREATE TABLE IF NOT EXISTS email_stops (
  email_hash TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('list', 'all')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (email_hash, scope)
);
CREATE TABLE IF NOT EXISTS leave_tokens (
  token TEXT PRIMARY KEY,
  email_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
`;

type Row = Record<string, string | number | null>;

const toScan = (r: Row): ScanRecord => ({
  id: r.id as string,
  storeUrl: r.store_url as string,
  domain: r.domain as string,
  device: r.device as ScanRecord['device'],
  status: r.status as ScanStatus,
  createdAt: r.created_at as number,
  startedAt: (r.started_at as number | null) ?? undefined,
  finishedAt: (r.finished_at as number | null) ?? undefined,
  visitorIp: (r.visitor_ip as string | null) ?? undefined,
  consentAt: r.consent_at as number,
  consentIp: (r.consent_ip as string | null) ?? undefined,
  consentVersion: r.consent_version as string,
  progress: JSON.parse(r.progress as string),
  score: (r.score as number | null) ?? undefined,
  message: (r.message as string | null) ?? undefined,
  reportDeletedAt: (r.report_deleted_at as number | null) ?? undefined,
});

/** Email addresses written into free text ("not for me" answers). */
const EMAIL_IN_TEXT = /[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[^\s@<>()"',;:]+/g;
const scrubEmails = (text: string) => text.replace(EMAIL_IN_TEXT, '[email removed]');

/** Replaces every occurrence of a lower-case needle, whatever its capitalisation in the text. */
function replaceIgnoringCase(text: string, needle: string, by: string): string {
  let out = '';
  let from = 0;
  const lower = text.toLowerCase();
  for (let i = lower.indexOf(needle); i >= 0; i = lower.indexOf(needle, from)) {
    out += text.slice(from, i) + by;
    from = i + needle.length;
  }
  return out + text.slice(from);
}

export interface DeletionResult {
  reportEmails: number;
  waitlistSignups: number;
  /** Send-log entries for this address. */
  emailLogEntries: number;
  /** Scans whose visitor and consent IP addresses were removed, because a deleted email was given on them. */
  scansWithIpRemoved: string[];
  /** "Not for me" answers on those scans, kept but no longer linked to the scan or an IP address. */
  declinesUnlinked: number;
  /** Other "not for me" answers that mentioned the email address in their text. */
  emailRemovedFromAnswers: number;
}

export class SqliteStore implements ScanStore, LeadStore, WaitlistStore, MailStore {
  readonly db: DatabaseSyncType;

  /** ':memory:' for tests. */
  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
    this.migrate();
  }

  create(s: NewScan): ScanRecord {
    this.db
      .prepare(
        `INSERT INTO scans (id, store_url, domain, device, status, created_at, visitor_ip, consent_at, consent_ip, consent_version)
         VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?)`,
      )
      .run(s.id, s.storeUrl, s.domain, s.device, s.createdAt, s.visitorIp, s.consentAt, s.consentIp, s.consentVersion);
    return this.get(s.id)!;
  }

  get(id: string): ScanRecord | undefined {
    const r = this.db.prepare('SELECT * FROM scans WHERE id = ?').get(id) as Row | undefined;
    return r ? toScan(r) : undefined;
  }

  update(id: string, patch: Parameters<ScanStore['update']>[1]): void {
    const cols: Record<string, string> = { status: 'status', startedAt: 'started_at', finishedAt: 'finished_at', progress: 'progress', score: 'score', message: 'message' };
    const entries = Object.entries(patch).filter(([k]) => k in cols);
    if (!entries.length) return;
    const sql = `UPDATE scans SET ${entries.map(([k]) => `${cols[k]} = ?`).join(', ')} WHERE id = ?`;
    const values = entries.map(([k, v]) => (k === 'progress' ? JSON.stringify(v) : (v as string | number | null)));
    this.db.prepare(sql).run(...values, id);
  }

  countForDomainSince(domain: string, since: number): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM scans WHERE domain = ? AND created_at >= ? AND status != 'error'`).get(domain, since) as { n: number }).n;
  }

  countForIpSince(ip: string, since: number): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM scans WHERE visitor_ip = ? AND created_at >= ? AND status != 'error'`).get(ip, since) as { n: number }).n;
  }

  latestDoneForDomain(domain: string, since: number): ScanRecord | undefined {
    const r = this.db.prepare(`SELECT * FROM scans WHERE domain = ? AND created_at >= ? AND status = 'done' ORDER BY created_at DESC LIMIT 1`).get(domain, since) as Row | undefined;
    return r ? toScan(r) : undefined;
  }

  recentDurationsMs(limit: number): number[] {
    const rows = this.db
      .prepare(`SELECT finished_at - started_at AS ms FROM scans WHERE status = 'done' AND started_at IS NOT NULL AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT ?`)
      .all(limit) as { ms: number }[];
    return rows.map((r) => r.ms);
  }

  withStatus(status: ScanStatus): ScanRecord[] {
    return (this.db.prepare('SELECT * FROM scans WHERE status = ? ORDER BY created_at').all(status) as Row[]).map(toScan);
  }

  add(lead: Lead): void {
    this.db
      .prepare('INSERT INTO leads (scan_id, email, ip, notice_version, created_at, token) VALUES (?, ?, ?, ?, ?, ?)')
      .run(lead.scanId, lead.email, lead.ip ?? null, lead.noticeVersion, lead.createdAt, lead.token);
  }

  unlocks(scanId: string, token: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM leads WHERE scan_id = ? AND token = ?').get(scanId, token);
  }

  forScan(scanId: string): Lead[] {
    return (this.db.prepare('SELECT * FROM leads WHERE scan_id = ? ORDER BY id').all(scanId) as Row[]).map((r) => ({
      scanId: r.scan_id as string,
      email: r.email as string,
      ip: (r.ip as string | null) ?? undefined,
      noticeVersion: r.notice_version as string,
      createdAt: r.created_at as number,
      token: r.token as string,
    }));
  }

  joinWaitlist(s: WaitlistSignup): void {
    this.db
      .prepare('INSERT OR IGNORE INTO waitlist (scan_id, email, ip, notice_version, offer_version, created_at, leave_token) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(s.scanId, s.email, s.ip ?? null, s.noticeVersion, s.offerVersion, s.createdAt, s.leaveToken ?? null);
  }

  onWaitlist(email: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM waitlist WHERE lower(email) = ? LIMIT 1').get(normaliseEmail(email));
  }

  logEmail(e: EmailLogEntry): void {
    this.db
      .prepare('INSERT INTO email_log (created_at, kind, scan_id, to_hash, to_masked, ip, driver, status, provider_id, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(e.createdAt, e.kind, e.scanId ?? null, e.toHash, e.toMasked, e.ip ?? null, e.driver, e.status, e.providerId ?? null, e.error ?? null);
  }

  emailsSince(by: { toHash: string } | { ip: string }, since: number): number {
    const [col, value] = 'toHash' in by ? ['to_hash', by.toHash] : ['ip', by.ip];
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM email_log WHERE ${col} = ? AND created_at >= ? AND status IN ('sent', 'failed')`).get(value, since) as { n: number }).n;
  }

  /** Send attempts, newest first, for troubleshooting (no email bodies are ever stored). */
  emailLog(limit = 50): EmailLogEntry[] {
    return (this.db.prepare('SELECT * FROM email_log ORDER BY id DESC LIMIT ?').all(limit) as Row[]).map((r) => ({
      createdAt: r.created_at as number,
      kind: r.kind as string,
      scanId: (r.scan_id as string | null) ?? undefined,
      toHash: r.to_hash as string,
      toMasked: r.to_masked as string,
      ip: (r.ip as string | null) ?? undefined,
      driver: r.driver as string,
      status: r.status as EmailStatus,
      providerId: (r.provider_id as string | null) ?? undefined,
      error: (r.error as string | null) ?? undefined,
    }));
  }

  stops(email: string): { list: boolean; all: boolean } {
    const scopes = (this.db.prepare('SELECT scope FROM email_stops WHERE email_hash = ?').all(emailHash(email)) as { scope: SuppressionScope }[]).map((r) => r.scope);
    return { list: scopes.includes('list') || scopes.includes('all'), all: scopes.includes('all') };
  }

  clearListStop(email: string): void {
    this.db.prepare("DELETE FROM email_stops WHERE email_hash = ? AND scope = 'list'").run(emailHash(email));
  }

  leaveToken(email: string, now: number): string {
    const hash = emailHash(email);
    const r = this.db.prepare('SELECT token FROM leave_tokens WHERE email_hash = ?').get(hash) as Row | undefined;
    if (r) return r.token as string;
    const token = randomBytes(18).toString('base64url');
    this.db.prepare('INSERT INTO leave_tokens (token, email_hash, created_at) VALUES (?, ?, ?)').run(token, hash, now);
    return token;
  }

  knownLeaveToken(token: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM leave_tokens WHERE token = ?').get(token);
  }

  leaveByToken(token: string, scope: SuppressionScope, now: number): boolean {
    const r = this.db.prepare('SELECT email_hash FROM leave_tokens WHERE token = ?').get(token) as Row | undefined;
    if (!r) return false;
    const hash = r.email_hash as string;
    // Sign-ups carry the address's token; match by fingerprint too, in case one was stored without it.
    const emails = (this.db.prepare('SELECT DISTINCT lower(email) AS email FROM waitlist').all() as { email: string }[]).map((x) => x.email).filter((e) => emailHash(e) === hash);
    this.db.prepare('DELETE FROM waitlist WHERE leave_token = ?').run(token);
    for (const e of emails) this.db.prepare('DELETE FROM waitlist WHERE lower(email) = ?').run(e);
    this.stop(hash, scope, now);
    return true;
  }

  leaveByEmail(email: string, scope: SuppressionScope, now: number): number {
    const removed = Number(this.db.prepare('DELETE FROM waitlist WHERE lower(email) = ?').run(normaliseEmail(email)).changes);
    this.stop(emailHash(email), scope, now);
    return removed;
  }

  /** "all" also records "list": stopping everything includes leaving the list. */
  private stop(hash: string, scope: SuppressionScope, now: number): void {
    const add = this.db.prepare('INSERT OR IGNORE INTO email_stops (email_hash, scope, created_at) VALUES (?, ?, ?)');
    add.run(hash, 'list', now);
    if (scope === 'all') add.run(hash, 'all', now);
  }

  /** Retention: deletes send-log rows recorded before a time. */
  deleteEmailLogBefore(cutoff: number): number {
    return Number(this.db.prepare('DELETE FROM email_log WHERE created_at < ?').run(cutoff).changes);
  }

  decline(d: WaitlistDecline): void {
    this.db
      .prepare(
        `INSERT INTO waitlist_declines (scan_id, reason, ip, notice_version, offer_version, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (scan_id) DO UPDATE SET reason = excluded.reason, ip = excluded.ip, notice_version = excluded.notice_version,
           offer_version = excluded.offer_version, created_at = excluded.created_at`,
      )
      .run(d.scanId ?? null, d.reason ?? null, d.ip ?? null, d.noticeVersion, d.offerVersion, d.createdAt);
  }

  waitlist(): WaitlistSignup[] {
    return (this.db.prepare('SELECT * FROM waitlist ORDER BY id').all() as Row[]).map((r) => ({
      scanId: r.scan_id as string,
      email: r.email as string,
      ip: (r.ip as string | null) ?? undefined,
      noticeVersion: r.notice_version as string,
      offerVersion: r.offer_version as string,
      createdAt: r.created_at as number,
      leaveToken: (r.leave_token as string | null) ?? undefined,
    }));
  }

  declines(): WaitlistDecline[] {
    return (this.db.prepare('SELECT * FROM waitlist_declines ORDER BY id').all() as Row[]).map((r) => ({
      scanId: (r.scan_id as string | null) ?? undefined,
      reason: (r.reason as string | null) ?? undefined,
      ip: (r.ip as string | null) ?? undefined,
      noticeVersion: r.notice_version as string,
      offerVersion: r.offer_version as string,
      createdAt: r.created_at as number,
    }));
  }

  /** Upgrades a database made by an earlier version. Safe to run every time. */
  private migrate(): void {
    const cols = (t: string) => this.db.prepare(`PRAGMA table_info(${t})`).all() as { name: string; notnull: number }[];
    if (!cols('scans').some((c) => c.name === 'report_deleted_at')) this.db.exec('ALTER TABLE scans ADD COLUMN report_deleted_at INTEGER');
    if (!cols('waitlist').some((c) => c.name === 'leave_token')) this.db.exec('ALTER TABLE waitlist ADD COLUMN leave_token TEXT');
    this.db.exec('CREATE INDEX IF NOT EXISTS waitlist_leave ON waitlist (leave_token)');
    // The first email version kept one "left the list" table; those addresses left the list only.
    if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'email_left_list'").get()) {
      this.db.exec(`INSERT OR IGNORE INTO email_stops (email_hash, scope, created_at) SELECT email_hash, 'list', created_at FROM email_left_list;
        DROP TABLE email_left_list;`);
    }
    // Sign-ups from before leave_tokens existed: register their tokens so old links keep working.
    const orphans = this.db.prepare('SELECT DISTINCT leave_token, lower(email) AS email, MIN(created_at) AS at FROM waitlist w WHERE leave_token IS NOT NULL AND NOT EXISTS (SELECT 1 FROM leave_tokens t WHERE t.token = w.leave_token) GROUP BY leave_token').all() as { leave_token: string; email: string; at: number }[];
    for (const o of orphans) this.db.prepare('INSERT OR IGNORE INTO leave_tokens (token, email_hash, created_at) VALUES (?, ?, ?)').run(o.leave_token, emailHash(o.email), o.at);
    // "Not for me" answers can now outlive their link to a scan: scan_id must allow NULL.
    if (cols('waitlist_declines').find((c) => c.name === 'scan_id')?.notnull) {
      this.db.exec(`BEGIN;
        CREATE TABLE waitlist_declines_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT, scan_id TEXT UNIQUE REFERENCES scans(id), reason TEXT, ip TEXT,
          notice_version TEXT NOT NULL, offer_version TEXT NOT NULL, created_at INTEGER NOT NULL);
        INSERT INTO waitlist_declines_new (id, scan_id, reason, ip, notice_version, offer_version, created_at)
          SELECT id, scan_id, reason, ip, notice_version, offer_version, created_at FROM waitlist_declines;
        DROP TABLE waitlist_declines;
        ALTER TABLE waitlist_declines_new RENAME TO waitlist_declines;
        COMMIT;`);
    }
  }

  /** Finished scans created before a time whose report folder is still there, oldest first. */
  reportsBefore(cutoff: number): string[] {
    return (this.db.prepare('SELECT id FROM scans WHERE created_at < ? AND report_deleted_at IS NULL ORDER BY created_at').all(cutoff) as { id: string }[]).map((r) => r.id);
  }

  markReportDeleted(id: string, at: number): void {
    this.db.prepare('UPDATE scans SET report_deleted_at = ? WHERE id = ?').run(at, id);
  }

  /** Retention: deletes report emails (leads) recorded before a time. */
  deleteLeadsBefore(cutoff: number): number {
    return Number(this.db.prepare('DELETE FROM leads WHERE created_at < ?').run(cutoff).changes);
  }

  /**
   * Keeps "not for me" answers recorded before a time, but removes what links them to a person:
   * the scan (and through it, report emails), the IP address, and any email address written in the answer.
   */
  unlinkDeclinesBefore(cutoff: number): number {
    const rows = this.db.prepare('SELECT id, reason FROM waitlist_declines WHERE created_at < ? AND (scan_id IS NOT NULL OR ip IS NOT NULL OR reason LIKE ?)').all(cutoff, '%@%') as { id: number; reason: string | null }[];
    const update = this.db.prepare('UPDATE waitlist_declines SET scan_id = NULL, ip = NULL, reason = ? WHERE id = ?');
    for (const r of rows) update.run(r.reason === null ? null : scrubEmails(r.reason), r.id);
    return rows.length;
  }

  /**
   * A deletion request: removes every report email and waitlist sign-up for this address (any capitalisation),
   * the IP addresses of the scans it was given on, the link between those scans and their "not for me" answers,
   * and the address wherever it was written in an answer. Store reports themselves are kept.
   */
  deleteByEmail(emailInput: string): DeletionResult {
    const email = emailInput.trim().toLowerCase();
    const scanIds = (
      this.db.prepare('SELECT scan_id FROM leads WHERE lower(email) = ? UNION SELECT scan_id FROM waitlist WHERE lower(email) = ? ORDER BY scan_id').all(email, email) as { scan_id: string }[]
    ).map((r) => r.scan_id);
    this.db.exec('BEGIN');
    try {
      const reportEmails = Number(this.db.prepare('DELETE FROM leads WHERE lower(email) = ?').run(email).changes);
      const waitlistSignups = Number(this.db.prepare('DELETE FROM waitlist WHERE lower(email) = ?').run(email).changes);
      // The send log goes too. If the address asked us to stop emails, that fingerprint stays, so we keep stopping.
      const emailLogEntries = Number(this.db.prepare('DELETE FROM email_log WHERE to_hash = ?').run(emailHash(email)).changes);
      // Old leave links stop working; what the person asked us to stop (email_stops) is kept.
      this.db.prepare('DELETE FROM leave_tokens WHERE email_hash = ?').run(emailHash(email));
      const clearIps = this.db.prepare('UPDATE scans SET visitor_ip = NULL, consent_ip = NULL WHERE id = ?');
      const unlink = this.db.prepare('UPDATE waitlist_declines SET scan_id = NULL, ip = NULL WHERE scan_id = ?');
      let declinesUnlinked = 0;
      for (const id of scanIds) {
        clearIps.run(id);
        declinesUnlinked += Number(unlink.run(id).changes);
      }
      const mentions = (this.db.prepare('SELECT id, reason FROM waitlist_declines WHERE reason IS NOT NULL').all() as { id: number; reason: string }[]).filter((r) =>
        r.reason.toLowerCase().includes(email),
      );
      const setReason = this.db.prepare('UPDATE waitlist_declines SET reason = ? WHERE id = ?');
      for (const r of mentions) setReason.run(replaceIgnoringCase(r.reason, email, '[email removed]'), r.id);
      this.db.exec('COMMIT');
      return { reportEmails, waitlistSignups, emailLogEntries, scansWithIpRemoved: scanIds, declinesUnlinked, emailRemovedFromAnswers: mentions.length };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  stats(): Stats {
    const count = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n;
    const byStatus = this.db.prepare('SELECT status, COUNT(*) AS n FROM scans GROUP BY status ORDER BY status').all() as { status: ScanStatus; n: number }[];
    const reasons = this.db.prepare("SELECT reason FROM waitlist_declines WHERE reason IS NOT NULL AND reason != '' ORDER BY id").all() as { reason: string }[];
    return {
      scans: count('SELECT COUNT(*) AS n FROM scans'),
      scansByStatus: Object.fromEntries(byStatus.map((r) => [r.status, r.n])),
      reportEmails: count('SELECT COUNT(*) AS n FROM leads'),
      waitlistSignups: count('SELECT COUNT(*) AS n FROM waitlist'),
      notForMe: count('SELECT COUNT(*) AS n FROM waitlist_declines'),
      views: this.views(),
      emails: Object.fromEntries(
        (this.db.prepare('SELECT status, COUNT(*) AS n FROM email_log GROUP BY status ORDER BY status').all() as { status: EmailStatus; n: number }[]).map((r) => [r.status, r.n]),
      ),
      leftList: count("SELECT COUNT(*) AS n FROM email_stops s WHERE scope = 'list' AND NOT EXISTS (SELECT 1 FROM email_stops a WHERE a.email_hash = s.email_hash AND a.scope = 'all')"),
      stoppedAll: count("SELECT COUNT(*) AS n FROM email_stops WHERE scope = 'all'"),
      reasons: reasons.map((r) => r.reason),
    };
  }

  /** Adds one view of a page to that day's total (UTC). Nothing about the visitor is stored. */
  countView(page: PageName, now: number): void {
    const day = new Date(now).toISOString().slice(0, 10);
    this.db.prepare('INSERT INTO page_views (day, page, views) VALUES (?, ?, 1) ON CONFLICT(day, page) DO UPDATE SET views = views + 1').run(day, page);
  }

  /** Views per page, all time, or from `sinceDay` (YYYY-MM-DD) on. */
  views(sinceDay = ''): Record<PageName, number> {
    const rows = this.db.prepare('SELECT page, SUM(views) AS n FROM page_views WHERE day >= ? GROUP BY page').all(sinceDay) as { page: string; n: number }[];
    const out = Object.fromEntries(PAGES.map((p) => [p, 0])) as Record<PageName, number>;
    for (const r of rows) if ((PAGES as readonly string[]).includes(r.page)) out[r.page as PageName] = Number(r.n);
    return out;
  }

  /**
   * Retention: removes visitor, consent, report-email and waitlist IP addresses recorded before `now - days`.
   * The records themselves stay (the consent timestamp and wording version are kept).
   */
  pruneIps(now: number, days: number): PruneResult {
    const cutoff = now - days * 24 * 60 * 60 * 1000;
    const scans = this.db.prepare('UPDATE scans SET visitor_ip = NULL, consent_ip = NULL WHERE created_at < ? AND (visitor_ip IS NOT NULL OR consent_ip IS NOT NULL)').run(cutoff);
    const ip = (table: string) => Number(this.db.prepare(`UPDATE ${table} SET ip = NULL WHERE created_at < ? AND ip IS NOT NULL`).run(cutoff).changes);
    return { scans: Number(scans.changes), leads: ip('leads'), waitlist: ip('waitlist'), declines: ip('waitlist_declines'), emailLog: ip('email_log') };
  }

  close(): void {
    this.db.close();
  }
}
