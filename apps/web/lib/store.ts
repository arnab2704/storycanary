/**
 * Scan and lead records, behind small interfaces so SQLite can later be swapped for Supabase/Postgres.
 * SQLite comes from Node's built-in node:sqlite (no native build). It is loaded with process.getBuiltinModule so
 * the Next.js bundler never tries to resolve it.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import type { ScanProgress } from '@storecanary/scanner/types';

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
  /** Non-empty "what would make it worth it?" answers, oldest first. */
  reasons: string[];
}

export interface PruneResult {
  scans: number;
  leads: number;
  waitlist: number;
  declines: number;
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
  /** Scans whose visitor and consent IP addresses were removed, because a deleted email was given on them. */
  scansWithIpRemoved: string[];
  /** "Not for me" answers on those scans, kept but no longer linked to the scan or an IP address. */
  declinesUnlinked: number;
  /** Other "not for me" answers that mentioned the email address in their text. */
  emailRemovedFromAnswers: number;
}

export class SqliteStore implements ScanStore, LeadStore, WaitlistStore {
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
      .prepare('INSERT OR IGNORE INTO waitlist (scan_id, email, ip, notice_version, offer_version, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(s.scanId, s.email, s.ip ?? null, s.noticeVersion, s.offerVersion, s.createdAt);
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
      return { reportEmails, waitlistSignups, scansWithIpRemoved: scanIds, declinesUnlinked, emailRemovedFromAnswers: mentions.length };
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
    return { scans: Number(scans.changes), leads: ip('leads'), waitlist: ip('waitlist'), declines: ip('waitlist_declines') };
  }

  close(): void {
    this.db.close();
  }
}
