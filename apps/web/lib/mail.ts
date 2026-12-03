/**
 * Email rules in one place, in front of whichever EmailSender is configured:
 * - never email an address that has left the daily-checks list;
 * - at most EMAIL_LIMITS.perAddress emails to one address and EMAIL_LIMITS.perIp for one visitor IP in 24 hours;
 * - every attempt is logged (masked address, result, the driver's id or error), never the email's body.
 */
import { ownerReport } from '@storecanary/scanner/view';
import type { ScanResult } from '@storecanary/scanner/types';
import { EMAIL_LIMITS } from './config';
import { emailHash, maskEmail } from './email/address';
import { reportEmail, waitlistConfirmEmail, type EmailContext } from './email/templates';
import type { EmailSender, OutgoingEmail } from './email/types';
import type { EmailStatus, MailStore } from './store';

export type SendOutcome = EmailStatus;

export interface MailServiceDeps {
  store: MailStore;
  sender: EmailSender;
  ctx: EmailContext;
  now?: () => number;
  /** One line per attempt, for the server log. Defaults to console.log. */
  log?: (line: string) => void;
}

export class MailService {
  private readonly now: () => number;
  private readonly log: (line: string) => void;

  constructor(private readonly deps: MailServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? ((l) => console.log(l));
  }

  /** The report email, with every finding (the email unlocks everything). */
  sendReport(input: { scanId: string; to: string; ip: string; report: ScanResult; leaveToken?: string }): Promise<SendOutcome> {
    const r = ownerReport(input.report, { unlocked: true });
    return this.deliver(reportEmail(r, { to: input.to, scanId: input.scanId, leaveToken: input.leaveToken }, this.deps.ctx), input);
  }

  /** Sent once, when an address first joins the daily-checks list. */
  sendWaitlistConfirmation(input: { scanId: string; to: string; ip: string; host: string; leaveToken: string }): Promise<SendOutcome> {
    return this.deliver(waitlistConfirmEmail({ to: input.to, host: input.host, leaveToken: input.leaveToken }, this.deps.ctx), input);
  }

  /** The one-click leave link. False when the token is unknown (or was already used). */
  leave(token: string): boolean {
    return this.deps.store.leaveByToken(token, this.now());
  }

  private async deliver(email: OutgoingEmail, meta: { scanId: string; ip: string }): Promise<SendOutcome> {
    const { store, sender } = this.deps;
    const now = this.now();
    const toHash = emailHash(email.to);
    const base = { createdAt: now, kind: email.kind, scanId: meta.scanId, toHash, toMasked: maskEmail(email.to), ip: meta.ip, driver: sender.name };

    let status: SendOutcome;
    let providerId: string | undefined;
    let error: string | undefined;
    if (store.hasLeft(email.to)) {
      status = 'left-list';
    } else if (
      store.emailsSince({ toHash }, now - EMAIL_LIMITS.perAddress.windowMs) >= EMAIL_LIMITS.perAddress.max ||
      store.emailsSince({ ip: meta.ip }, now - EMAIL_LIMITS.perIp.windowMs) >= EMAIL_LIMITS.perIp.max
    ) {
      status = 'limited';
    } else {
      const res = await sender.send(email).catch((e: Error) => ({ ok: false as const, error: e.message }));
      status = res.ok ? 'sent' : 'failed';
      if (res.ok) providerId = res.id;
      else error = res.error.slice(0, 500);
    }
    store.logEmail({ ...base, status, providerId, error });
    this.log(`[email] ${email.kind} to ${base.toMasked}: ${status} (${sender.name}${providerId ? `, ${providerId}` : ''}${error ? `: ${error}` : ''})`);
    return status;
  }
}
