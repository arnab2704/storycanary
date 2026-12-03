/**
 * Builds a standard .eml message (MIME, multipart/alternative: plain text then HTML), for the dev outbox
 * and for SMTP (Mailpit). Bodies are base64 so any character and line length is safe.
 */
import { randomBytes } from 'node:crypto';
import type { OutgoingEmail } from './types';

/** "Name <a@b.c>" → "a@b.c"; a bare address is returned as it is. */
export const addressOf = (mailbox: string) => (mailbox.match(/<([^>]+)>/)?.[1] ?? mailbox).trim();

/** RFC 2047 encoding for header text that isn't plain ASCII (the subject's "—", for example). */
function headerText(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

/** A mailbox header: only the display name is encoded, the address stays readable. */
function mailbox(value: string): string {
  const m = value.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return m && m[1] ? `${headerText(m[1])} <${m[2]}>` : value;
}

const base64Lines = (s: string) => Buffer.from(s, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');

export function buildEml(email: OutgoingEmail, opts: { from: string; replyTo?: string; date?: Date; messageId?: string }): string {
  const boundary = `sc-${randomBytes(12).toString('hex')}`;
  const domain = addressOf(opts.from).split('@')[1] ?? 'localhost';
  const headers: [string, string][] = [
    ['From', mailbox(opts.from)],
    ['To', email.to],
    ...(opts.replyTo ? ([['Reply-To', mailbox(opts.replyTo)]] as [string, string][]) : []),
    ['Subject', headerText(email.subject)],
    ['Date', (opts.date ?? new Date()).toUTCString().replace('GMT', '+0000')],
    ['Message-ID', opts.messageId ?? `<${randomBytes(12).toString('hex')}@${domain}>`],
    ...Object.entries(email.headers ?? {}),
    ['MIME-Version', '1.0'],
    ['Content-Type', `multipart/alternative; boundary="${boundary}"`],
  ];
  const part = (type: string, body: string) =>
    [`--${boundary}`, `Content-Type: ${type}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', base64Lines(body)].join('\r\n');
  return [...headers.map(([k, v]) => `${k}: ${v}`), '', part('text/plain', email.text), part('text/html', email.html), `--${boundary}--`, ''].join('\r\n');
}
