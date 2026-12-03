import { DevSender } from './dev-sender';
import { ResendSender } from './resend-sender';
import type { EmailSender } from './types';

export interface EmailEnv {
  driver: string;
  from: string;
  replyTo?: string;
  resendApiKey?: string;
  mailpitSmtp?: string;
  outboxDir: string;
}

/** Picks the driver from EMAIL_DRIVER (see config.emailEnv). A misconfiguration stops with a clear message. */
export function createSender(env: EmailEnv, extra: { fetch?: typeof fetch } = {}): EmailSender {
  switch (env.driver.trim().toLowerCase()) {
    case '':
    case 'dev':
      return new DevSender({ outboxDir: env.outboxDir, from: env.from, replyTo: env.replyTo, mailpitSmtp: env.mailpitSmtp });
    case 'resend': {
      // The built-in dev address (…@storecanary.localhost) doesn't count: it must be on your verified Resend domain.
      const missing = [!env.resendApiKey && 'RESEND_API_KEY', (!env.from || /\.localhost>?\s*$/i.test(env.from)) && 'EMAIL_FROM'].filter(Boolean);
      if (missing.length) throw new Error(`EMAIL_DRIVER=resend needs ${missing.join(' and ')} in .env`);
      return new ResendSender({ apiKey: env.resendApiKey!, from: env.from, replyTo: env.replyTo, fetch: extra.fetch });
    }
    default:
      throw new Error(`Unknown EMAIL_DRIVER "${env.driver}". Use "dev" or "resend".`);
  }
}

export type { EmailSender, OutgoingEmail, SendResult } from './types';
