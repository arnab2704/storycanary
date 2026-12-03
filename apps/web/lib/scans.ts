/**
 * The web app's scan rules in one place: consent, URL safety, rate limits, queueing, progress and the email gate.
 * Route handlers stay thin and call this. Everything it depends on comes in through ScanServiceDeps.
 */
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { UnsafeUrlError, type UrlGuard } from '@storecanary/scanner/guard';
import { JOURNEY_STEPS, type ScanJob, type WorkerEvent } from '@storecanary/scanner/worker-protocol';
import type { ScanProgress } from '@storecanary/scanner/types';
import { DEVICES, FREE_DEVICES, parseDevices, type DeviceId } from '@storecanary/scanner/devices';
import { CONSENT_MISSING, CONSENT_VERSION, LIMITS, PRIVACY_NOTICE_VERSION, WAITLIST_OFFER_VERSION } from './config';
import type { JobQueue } from './queue';
import { InProcessQueue } from './queue';
import type { LeadStore, MailStore, ScanRecord, ScanStore, WaitlistStore } from './store';
import type { ScanRunner } from './worker-runner';

export interface ScanServiceDeps {
  store: ScanStore & LeadStore & WaitlistStore & MailStore;
  guard: UrlGuard;
  runner: ScanRunner;
  /** Where each scan's report folder goes: <reportsDir>/<id>. */
  reportsDir: string;
  /** DEV_ALLOW_LOCAL=1: no per-domain limit for 127.0.0.1 (the guard separately allows only that address). */
  devAllowLocal: boolean;
  maxConcurrent?: number;
  now?: () => number;
}

export type StartError =
  | { code: 'consent'; message: string }
  | { code: 'invalid-url'; message: string }
  | { code: 'unsafe'; message: string }
  | { code: 'domain-limit'; message: string; retryAt: number; existingReportId?: string }
  | { code: 'ip-limit'; message: string; retryAt: number };

export type StartResult = { ok: true; id: string } | ({ ok: false } & StartError);

export interface StartInput {
  url: unknown;
  consent: unknown;
  device?: unknown;
  /** The visitor's IP address, as seen by the server. */
  ip: string;
  /** Anything else the browser sent is ignored, including any attempt to turn on Claude navigation. */
  [extra: string]: unknown;
}

export interface ScanStatusView {
  id: string;
  host: string;
  status: ScanRecord['status'];
  /** The devices this scan checks, in order, with their owner-facing names. */
  devices: { id: DeviceId; label: string }[];
  /** Latest status of each step on each device (`device` says which). */
  steps: ScanProgress[];
  /** 0 = running, n = n-th in line, undefined when finished. */
  queuePosition?: number;
  /** Rough time left, in seconds. */
  etaSeconds?: number;
  message?: string;
}

/** A first guess at how long one device takes, before there are recent scans to go by. */
const DEFAULT_DEVICE_MS = 45_000;
/** Each device's time budget. The worker is stopped after all of them plus a margin (see worker-runner). */
export const DEVICE_TIMEOUT_MS = 120_000;

/** The device profiles stored with a scan (older rows say "mobile" or "desktop"). */
export const recordDevices = (rec: Pick<ScanRecord, 'device'>): DeviceId[] => parseDevices(rec.device);
const newId = () => randomBytes(9).toString('base64url'); // 12 characters, not guessable

/** The trimmed address when it looks like an email address, otherwise undefined. */
function validEmail(input: unknown): string | undefined {
  const email = typeof input === 'string' ? input.trim() : '';
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined;
}

/** Lower-case host without a leading "www.": one scan per store per day, however the address was typed. */
export const domainKey = (u: URL) => u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '').replace(/^www\./, '');

const when = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
const whenDay = (t: number, now: number) => (t - now > 12 * 3600_000 ? `tomorrow at ${when(t)}` : `at ${when(t)}`);

export class ScanService {
  readonly queue: JobQueue;
  private readonly events = new EventEmitter();
  private readonly now: () => number;

  constructor(private readonly deps: ScanServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.queue = new InProcessQueue((id) => this.run(id), deps.maxConcurrent ?? 2);
    this.events.setMaxListeners(0);
  }

  /** After a restart: scans that were running can't be resumed; queued ones go back in the queue. */
  recover(): void {
    for (const s of this.deps.store.withStatus('running')) {
      this.deps.store.update(s.id, { status: 'error', finishedAt: this.now(), message: 'The check was interrupted. Please try again.' });
    }
    for (const s of this.deps.store.withStatus('queued')) this.queue.enqueue(s.id);
  }

  async start(input: StartInput): Promise<StartResult> {
    if (input.consent !== true) {
      return { ok: false, code: 'consent', message: CONSENT_MISSING };
    }
    const raw = typeof input.url === 'string' ? input.url.trim() : '';
    if (!raw || raw.length > 2048) return { ok: false, code: 'invalid-url', message: "Please enter your store's web address, for example yourstore.com." };
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;

    let approved;
    try {
      approved = await this.deps.guard.check(withScheme);
    } catch (e) {
      if (e instanceof UnsafeUrlError) {
        return { ok: false, code: e.reason === 'bad-url' || e.reason === 'scheme' ? 'invalid-url' : 'unsafe', message: e.message };
      }
      throw e;
    }
    const storeUrl = `${approved.url.origin}/`;
    const domain = domainKey(approved.url);
    const now = this.now();

    const ip = this.deps.store;
    const ipSince = now - LIMITS.perIp.windowMs;
    if (ip.countForIpSince(input.ip, ipSince) >= LIMITS.perIp.max) {
      const retryAt = this.retryAt((since) => ip.countForIpSince(input.ip, since), LIMITS.perIp, now);
      return {
        ok: false, code: 'ip-limit', retryAt,
        message: `You've used your ${LIMITS.perIp.max} free checks for today. You can check another store ${whenDay(retryAt, now)}.`,
      };
    }

    const localDev = this.deps.devAllowLocal && approved.host === '127.0.0.1';
    if (!localDev) {
      const since = now - LIMITS.perDomain.windowMs;
      if (this.deps.store.countForDomainSince(domain, since) >= LIMITS.perDomain.max) {
        const existing = this.deps.store.latestDoneForDomain(domain, since);
        const retryAt = this.retryAt((s) => this.deps.store.countForDomainSince(domain, s), LIMITS.perDomain, now);
        return {
          ok: false, code: 'domain-limit', retryAt, existingReportId: existing?.id,
          message: `We already checked ${domain} in the last 24 hours. ${existing ? 'You can see that report now, or' : 'You can'} check it again ${whenDay(retryAt, now)}.`,
        };
      }
    }

    // Free scans always check an Android phone and a desktop computer; the browser can't choose.
    const device = FREE_DEVICES.join(',');
    const rec = this.deps.store.create({
      id: newId(), storeUrl, domain, device, createdAt: now,
      visitorIp: input.ip, consentAt: now, consentIp: input.ip, consentVersion: CONSENT_VERSION,
    });
    this.queue.enqueue(rec.id);
    return { ok: true, id: rec.id };
  }

  /** The job sent to the worker. Built only from the stored record: nothing from the request reaches it. */
  buildJob(rec: ScanRecord): ScanJob {
    return { storeUrl: rec.storeUrl, outDir: this.reportDir(rec.id), devices: recordDevices(rec), allowLocal: this.deps.devAllowLocal, timeoutMs: DEVICE_TIMEOUT_MS };
  }

  reportDir(id: string): string {
    if (!/^[A-Za-z0-9_-]{6,32}$/.test(id)) throw new Error('Bad scan id');
    return path.join(this.deps.reportsDir, id);
  }

  status(id: string): ScanStatusView | undefined {
    const rec = this.deps.store.get(id);
    if (!rec) return undefined;
    const finished = rec.status === 'done' || rec.status === 'unsafe' || rec.status === 'error';
    const pos = finished ? undefined : this.queue.position(id);
    return {
      id, host: new URL(rec.storeUrl).host, status: rec.status, steps: rec.progress,
      devices: recordDevices(rec).map((d) => ({ id: d, label: DEVICES[d].label })),
      ...(pos !== undefined ? { queuePosition: pos } : {}),
      ...(finished ? {} : { etaSeconds: this.etaSeconds(rec, pos) }),
      ...(rec.message ? { message: rec.message } : {}),
    };
  }

  /** Live updates for one scan. Returns an unsubscribe function. */
  subscribe(id: string, fn: (v: ScanStatusView) => void): () => void {
    this.events.on(id, fn);
    return () => this.events.off(id, fn);
  }

  /**
   * The report's email form: stores the report email (lead) and returns the token that unlocks the full report.
   * With the daily-checks box ticked (daily === true, nothing else counts), it also adds a waitlist sign-up,
   * stored apart from report emails. Ticking it after leaving the list is new consent: the address re-joins,
   * with a new sign-up (its own time and notice version). Only "Stop all emails" keeps an address off the list.
   * `onList` says whether the address is on the list after this request; `leaveToken` is then its leave token.
   */
  addLead(
    scanId: string,
    emailInput: unknown,
    ip: string,
    opts: { daily?: unknown } = {},
  ): { ok: true; token: string; email: string; joinedWaitlist: boolean; onList: boolean; leaveToken?: string } | { ok: false; message: string } {
    const rec = this.deps.store.get(scanId);
    if (!rec || rec.status !== 'done') return { ok: false, message: 'This report is not ready yet.' };
    const email = validEmail(emailInput);
    if (!email) return { ok: false, message: 'Please enter a valid email address.' };
    const token = randomBytes(18).toString('base64url');
    const createdAt = this.now();
    const store = this.deps.store;
    store.add({ scanId, email, ip, noticeVersion: PRIVACY_NOTICE_VERSION, createdAt, token });
    const joinedWaitlist = opts.daily === true && !store.stops(email).all;
    if (joinedWaitlist) {
      store.clearListStop(email);
      store.joinWaitlist({ scanId, email: email.toLowerCase(), ip, noticeVersion: PRIVACY_NOTICE_VERSION, offerVersion: WAITLIST_OFFER_VERSION, createdAt, leaveToken: store.leaveToken(email, createdAt) });
    }
    const onList = store.onWaitlist(email);
    return { ok: true, token, email, joinedWaitlist, onList, ...(onList ? { leaveToken: store.leaveToken(email, createdAt) } : {}) };
  }

  unlocked(scanId: string, token: string | undefined): boolean {
    return !!token && this.deps.store.unlocks(scanId, token);
  }

  /** "Not for me", with an optional answer to "What would make it worth it?". */
  declineWaitlist(scanId: string, reasonInput: unknown, ip: string): { ok: true } | { ok: false; message: string } {
    const rec = this.deps.store.get(scanId);
    if (!rec || rec.status !== 'done') return { ok: false, message: 'This report is not ready yet.' };
    const reason = typeof reasonInput === 'string' ? reasonInput.trim().slice(0, 1000) : '';
    this.deps.store.decline({ scanId, reason: reason || undefined, ip, noticeVersion: PRIVACY_NOTICE_VERSION, offerVersion: WAITLIST_OFFER_VERSION, createdAt: this.now() });
    return { ok: true };
  }

  // --- running ---------------------------------------------------------------------------------

  private async run(id: string): Promise<void> {
    const rec = this.deps.store.get(id);
    if (!rec || rec.status !== 'queued') return;
    this.deps.store.update(id, { status: 'running', startedAt: this.now() });
    this.notify(id);
    const steps: ScanProgress[] = [];
    await this.deps.runner(this.buildJob(rec), (e: WorkerEvent) => {
      if (e.type === 'progress') {
        const i = steps.findIndex((s) => s.step === e.step && s.device === e.device);
        const p: ScanProgress = { step: e.step, ...(e.device ? { device: e.device } : {}), status: e.status, ...(e.detail ? { detail: e.detail } : {}) };
        if (i >= 0) steps[i] = p;
        else steps.push(p);
        this.deps.store.update(id, { progress: steps });
      } else if (e.type === 'done') {
        this.deps.store.update(id, { status: 'done', finishedAt: this.now(), score: e.score });
      } else if (e.type === 'unsafe') {
        this.deps.store.update(id, { status: 'unsafe', finishedAt: this.now(), message: e.message });
      } else {
        this.deps.store.update(id, { status: 'error', finishedAt: this.now(), message: 'Something went wrong on our side while checking this store. Please try again later.' });
      }
      this.notify(id);
    });
    this.notify(id);
  }

  private notify(id: string) {
    const v = this.status(id);
    if (v) this.events.emit(id, v);
  }

  private etaSeconds(rec: ScanRecord, pos: number | undefined): number {
    const durations = this.deps.store.recentDurationsMs(20).sort((a, b) => a - b);
    const devices = recordDevices(rec).length;
    const typical = durations.length ? durations[Math.floor(durations.length / 2)] : DEFAULT_DEVICE_MS * devices;
    const done = rec.progress.filter((p) => p.status !== 'running').length;
    const total = JOURNEY_STEPS.length * devices;
    const left = rec.status === 'running' && rec.startedAt ? Math.max(5_000, typical - (this.now() - rec.startedAt), typical * (1 - done / total)) : typical;
    const waitAhead = pos && pos > 0 ? Math.ceil(pos / (this.deps.maxConcurrent ?? 2)) * typical : 0;
    return Math.round((left + waitAhead) / 1000);
  }

  /** When the oldest counted scan in the window drops out, so the count falls below the limit. */
  private retryAt(count: (since: number) => number, limit: { max: number; windowMs: number }, now: number): number {
    // Binary search over the window for the first moment the rolling count drops below the limit.
    let lo = now, hi = now + limit.windowMs;
    while (hi - lo > 60_000) {
      const mid = Math.floor((lo + hi) / 2);
      if (count(mid - limit.windowMs) >= limit.max) lo = mid;
      else hi = mid;
    }
    return hi;
  }
}
