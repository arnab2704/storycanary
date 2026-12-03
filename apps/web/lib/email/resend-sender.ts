/**
 * EMAIL_DRIVER=resend: sends through Resend's API (POST https://api.resend.com/emails).
 *
 * Open and click tracking: Resend has no per-email switch; they are set per sending domain. Run
 * `npm run email:tracking-off` once (needs a full-access key) to turn both off for EMAIL_FROM's domain.
 * These emails also carry no images except an optional logo, so there is nothing for a tracking pixel to hide in.
 *
 * The API key is only ever sent in the Authorization header: never logged, never in an error message.
 */
import type { EmailSender, OutgoingEmail, SendResult } from './types';

export const RESEND_API = 'https://api.resend.com';

export interface ResendSenderOptions {
  apiKey: string;
  from: string;
  replyTo?: string;
  /** Tests pass a fake; nothing in the test suite calls Resend. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class ResendSender implements EmailSender {
  readonly name = 'resend';
  private readonly fetch: typeof fetch;

  constructor(private readonly opts: ResendSenderOptions) {
    this.fetch = opts.fetch ?? fetch;
  }

  async send(email: OutgoingEmail): Promise<SendResult> {
    const body = {
      from: this.opts.from,
      to: [email.to],
      subject: email.subject,
      html: email.html,
      text: email.text,
      ...(this.opts.replyTo ? { reply_to: this.opts.replyTo } : {}),
      ...(email.headers ? { headers: email.headers } : {}),
      tags: [{ name: 'kind', value: email.kind }],
    };
    let res: Response;
    try {
      res = await this.fetch(`${RESEND_API}/emails`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.opts.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
      });
    } catch (e) {
      return { ok: false, error: `Could not reach Resend: ${(e as Error).message}` };
    }
    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
    if (!res.ok || !data.id) return { ok: false, error: `Resend answered ${res.status}${data.message ? `: ${data.message}` : ''}`.slice(0, 300) };
    return { ok: true, id: data.id };
  }
}

/**
 * Turns off open and click tracking on the Resend domain that EMAIL_FROM uses. Needs a full-access API key
 * (a sending-only key can't change domains). Returns what it did, for the setup script to print.
 */
export async function turnOffResendTracking(opts: { apiKey: string; from: string; fetch?: typeof fetch }): Promise<string> {
  const f = opts.fetch ?? fetch;
  const auth = { authorization: `Bearer ${opts.apiKey}`, 'content-type': 'application/json' };
  const domain = (opts.from.match(/<([^>]+)>/)?.[1] ?? opts.from).split('@')[1]?.trim().toLowerCase();
  if (!domain) throw new Error('EMAIL_FROM has no domain');
  const list = await f(`${RESEND_API}/domains`, { headers: auth });
  if (!list.ok) throw new Error(`Resend answered ${list.status} when listing domains (this needs a full-access API key)`);
  const data = ((await list.json()) as { data?: { id: string; name: string; open_tracking?: boolean; click_tracking?: boolean }[] }).data ?? [];
  const d = data.find((x) => x.name.toLowerCase() === domain);
  if (!d) throw new Error(`${domain} is not a domain in this Resend account`);
  if (d.open_tracking === false && d.click_tracking === false) return `Open and click tracking were already off for ${domain}.`;
  const res = await f(`${RESEND_API}/domains/${encodeURIComponent(d.id)}`, { method: 'PATCH', headers: auth, body: JSON.stringify({ open_tracking: false, click_tracking: false }) });
  if (!res.ok) throw new Error(`Resend answered ${res.status} when updating ${domain}`);
  return `Turned off open and click tracking for ${domain}.`;
}
