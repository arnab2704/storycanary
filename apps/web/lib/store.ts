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
  device: 'mobile' | 'desktop';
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
}

export interface NewScan {
  id: string;
  storeUrl: string;
  domain: string;
  device: 'mobile' | 'desktop';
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
  scanId: string;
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

export interface Stats {
  scans: number;
  scansByStatus: Partial<Record<ScanStatus, number>>;
  reportEmails: number;
  waitlistSignups: number;
  notForMe: number;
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
  scan_id TEXT NOT NULL UNIQUE REFERENCES scans(id),
  reason TEXT,
  ip TEXT,
  notice_version TEXT NOT NULL,
  offer_version TEXT NOT NULL,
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
});

export class SqliteStore implements ScanStore, LeadStore, WaitlistStore {
  readonly db: DatabaseSyncType;

  /** ':memory:' for tests. */
  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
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
      .run(d.scanId, d.reason ?? null, d.ip ?? null, d.noticeVersion, d.offerVersion, d.createdAt);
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
      scanId: r.scan_id as string,
      reason: (r.reason as string | null) ?? undefined,
      ip: (r.ip as string | null) ?? undefined,
      noticeVersion: r.notice_version as string,
      offerVersion: r.offer_version as string,
      createdAt: r.created_at as number,
    }));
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
      reasons: reasons.map((r) => r.reason),
    };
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
