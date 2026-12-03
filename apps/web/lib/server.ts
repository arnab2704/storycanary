/**
 * One store and one scan service per server process. Kept on globalThis so Next's hot reload in development
 * doesn't start a second queue (which would allow more than 2 scans at once).
 */
import path from 'node:path';
import { UrlGuard } from '@storecanary/scanner/guard';
import { config, emailEnv, OPERATOR } from './config';
import { createSender, type EmailSender } from './email';
import { MailService } from './mail';
import { ScanService } from './scans';
import { SqliteStore } from './store';
import { processRunner } from './worker-runner';

interface Services {
  store: SqliteStore;
  scans: ScanService;
  mail: MailService;
}

/**
 * The configured email driver. A mistake in .env (say EMAIL_DRIVER=resend without RESEND_API_KEY) is printed
 * once and every send then fails and is logged, rather than taking the whole site down.
 */
function sender(): EmailSender {
  try {
    return createSender(emailEnv());
  } catch (e) {
    const message = (e as Error).message;
    console.error(`[email] ${message}. No emails will be sent until this is fixed.`);
    return { name: 'misconfigured', send: async () => ({ ok: false, error: message }) };
  }
}

const g = globalThis as typeof globalThis & { __storecanary?: Services };

export function services(): Services {
  if (!g.__storecanary) {
    const store = new SqliteStore(path.join(config.dataDir, 'storecanary.db'));
    const scans = new ScanService({
      store,
      guard: new UrlGuard({ allowLocal: config.devAllowLocal }),
      runner: processRunner(config.scannerDir),
      reportsDir: path.join(config.dataDir, 'reports'),
      devAllowLocal: config.devAllowLocal,
      maxConcurrent: config.maxConcurrentScans,
    });
    scans.recover();
    const mail = new MailService({ store, sender: sender(), ctx: { operator: OPERATOR.name, baseUrl: config.publicBaseUrl, logoUrl: emailEnv().logoUrl } });
    g.__storecanary = { store, scans, mail };
  }
  return g.__storecanary;
}

/**
 * The visitor's IP address. Locally this comes from the x-forwarded-for header that Next's own server sets.
 * A visitor could send that header themselves, so in production it must come from the trusted proxy only
 * (for example the platform's real-IP header), and this function must change before going live.
 */
export function clientIp(h: Headers): string {
  const first = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'unknown';
  return first.replace(/^::ffff:/, '');
}

/** This browser's last report-email result for a report ("sent", "limited", …), to say what happened. */
export const emailedCookie = (scanId: string) => `sc_emailed_${scanId}`;
export const unlockCookie = (scanId: string) => `sc_unlock_${scanId}`;
/** Remembers this browser's waitlist answer for a report: "joined" or "declined". */
export const waitlistCookie = (scanId: string) => `sc_waitlist_${scanId}`;
