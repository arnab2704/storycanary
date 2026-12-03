/** One email, ready to send: both an HTML and a plain-text body. */
export interface OutgoingEmail {
  /** What kind of email this is, for the send log and file names: never the body. */
  kind: 'report' | 'waitlist-confirm';
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Extra headers, such as List-Unsubscribe. */
  headers?: Record<string, string>;
}

export type SendResult = { ok: true; id: string } | { ok: false; error: string };

/** Sends email. Drivers: DevSender (outbox folder + Mailpit) and ResendSender. Tests use a fake. */
export interface EmailSender {
  readonly name: string;
  send(email: OutgoingEmail): Promise<SendResult>;
}
