/**
 * EMAIL_DRIVER=dev (the default): nothing leaves the machine. Each email is saved to the outbox folder as
 * <time>-<kind>-<id>.eml (the full message) and .html (the HTML body, to open in a browser). When MAILPIT_SMTP
 * is set, it is also sent to Mailpit, whose inbox you can open in a browser (npm run dev:mail).
 */
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { addressOf, buildEml } from './mime';
import { sendSmtp } from './smtp';
import type { EmailSender, OutgoingEmail, SendResult } from './types';

export interface DevSenderOptions {
  outboxDir: string;
  from: string;
  replyTo?: string;
  /** host:port of Mailpit's SMTP port, e.g. localhost:1025. */
  mailpitSmtp?: string;
  /** Where a Mailpit problem is reported (the email is still saved to the outbox). */
  warn?: (message: string) => void;
  now?: () => Date;
}

export class DevSender implements EmailSender {
  readonly name = 'dev';

  constructor(private readonly opts: DevSenderOptions) {}

  async send(email: OutgoingEmail): Promise<SendResult> {
    const now = this.opts.now?.() ?? new Date();
    const id = randomBytes(6).toString('hex');
    const base = `${now.toISOString().replace(/[:.]/g, '-')}-${email.kind}-${id}`;
    const eml = buildEml(email, { from: this.opts.from, replyTo: this.opts.replyTo, date: now });
    try {
      await mkdir(this.opts.outboxDir, { recursive: true });
      await writeFile(path.join(this.opts.outboxDir, `${base}.eml`), eml);
      await writeFile(path.join(this.opts.outboxDir, `${base}.html`), email.html);
    } catch (e) {
      return { ok: false, error: `Could not save to the outbox: ${(e as Error).message}` };
    }
    if (this.opts.mailpitSmtp) {
      await sendSmtp(this.opts.mailpitSmtp, { from: addressOf(this.opts.from), to: email.to }, eml).catch((e: Error) =>
        (this.opts.warn ?? console.warn)(`[email] saved to the outbox, but Mailpit at ${this.opts.mailpitSmtp} did not take it: ${e.message}`),
      );
    }
    return { ok: true, id: base };
  }
}
