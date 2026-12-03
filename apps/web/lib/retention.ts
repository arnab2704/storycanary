/**
 * Retention, run by `npm run db:prune` (daily):
 * - after ipDays (default 90): visitor, consent, report-email and waitlist IP addresses are removed, and
 *   "not for me" answers are unlinked from their scan, their IP address and any email address in the text;
 * - after recordDays (default 365, 12 months): reports and screenshots, and report emails, are deleted.
 * - after ipDays too: the email send log (masked addresses, IP addresses, send results; never email bodies) is deleted.
 * Scan records stay (the consent time and wording version are kept). Waitlist sign-ups are not removed by time.
 */
import { rmSync } from 'node:fs';
import path from 'node:path';
import type { PruneResult, SqliteStore } from './store';

export interface RetentionPolicy {
  ipDays: number;
  recordDays: number;
}

export interface RetentionResult {
  ips: PruneResult;
  declinesUnlinked: number;
  reportsDeleted: number;
  reportEmailsDeleted: number;
  emailLogDeleted: number;
}

const DAY = 24 * 60 * 60 * 1000;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function runRetention(store: SqliteStore, reportsDir: string, now: number, policy: RetentionPolicy): RetentionResult {
  const ips = store.pruneIps(now, policy.ipDays);
  const declinesUnlinked = store.unlinkDeclinesBefore(now - policy.ipDays * DAY);
  const emailLogDeleted = store.deleteEmailLogBefore(now - policy.ipDays * DAY);

  const recordCutoff = now - policy.recordDays * DAY;
  let reportsDeleted = 0;
  for (const id of store.reportsBefore(recordCutoff)) {
    // Only ever delete <reportsDir>/<id>, never anything outside it.
    if (SAFE_ID.test(id)) rmSync(path.join(reportsDir, id), { recursive: true, force: true });
    store.markReportDeleted(id, now);
    reportsDeleted++;
  }
  const reportEmailsDeleted = store.deleteLeadsBefore(recordCutoff);
  return { ips, declinesUnlinked, reportsDeleted, reportEmailsDeleted, emailLogDeleted };
}
