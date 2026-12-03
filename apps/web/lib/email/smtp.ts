/**
 * A minimal SMTP client for local development only: plain, unauthenticated SMTP to Mailpit
 * (EHLO, MAIL FROM, RCPT TO, DATA, QUIT). Real email goes through the Resend driver, never this.
 */
import { createConnection, type Socket } from 'node:net';

/** "localhost:1025" → { host, port }. */
export function parseHostPort(value: string): { host: string; port: number } {
  const m = value.trim().replace(/^smtp:\/\//, '').match(/^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/);
  if (!m) throw new Error(`MAILPIT_SMTP should look like localhost:1025, not "${value}"`);
  return { host: m[1].replace(/^\[|\]$/g, ''), port: Number(m[2] ?? 1025) };
}

export async function sendSmtp(target: string, envelope: { from: string; to: string }, eml: string, timeoutMs = 5_000): Promise<void> {
  const { host, port } = parseHostPort(target);
  const socket: Socket = createConnection({ host, port });
  socket.setEncoding('utf8');
  socket.setTimeout(timeoutMs);

  let buffer = '';
  let waiting: { resolve: (reply: string) => void; reject: (e: Error) => void } | undefined;
  let failure: Error | undefined;
  const fail = (e: Error) => {
    failure ??= e;
    waiting?.reject(e);
    waiting = undefined;
  };
  /** A full reply has arrived when a line has a space after its 3-digit code ("250 OK", not "250-SIZE"). */
  const take = () => {
    const lines = buffer.split('\r\n');
    const end = lines.findIndex((l) => /^\d{3} /.test(l) || /^\d{3}$/.test(l));
    if (end < 0 || !waiting) return;
    const reply = lines.slice(0, end + 1).join('\n');
    buffer = lines.slice(end + 1).join('\r\n');
    const w = waiting;
    waiting = undefined;
    w.resolve(reply);
  };
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    take();
  });
  socket.on('error', fail);
  socket.on('timeout', () => fail(new Error(`No answer from ${host}:${port} within ${timeoutMs} ms`)));
  socket.on('close', () => fail(new Error(`${host}:${port} closed the connection`)));

  const reply = (expect: number) =>
    new Promise<string>((resolve, reject) => {
      if (failure) return reject(failure);
      waiting = { resolve, reject };
      take();
    }).then((r) => {
      if (!r.startsWith(String(expect))) throw new Error(`SMTP: expected ${expect}, got "${r.split('\n').pop()}"`);
      return r;
    });
  const command = (line: string, expect: number) => {
    socket.write(`${line}\r\n`);
    return reply(expect);
  };

  try {
    await reply(220);
    await command('EHLO storecanary.localhost', 250);
    await command(`MAIL FROM:<${envelope.from}>`, 250);
    await command(`RCPT TO:<${envelope.to}>`, 250);
    await command('DATA', 354);
    // Dot-stuffing: a line starting with "." gets a second one, so it can't end the message early.
    const body = eml.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
    socket.write(body.endsWith('\r\n') ? body : `${body}\r\n`);
    await command('.', 250);
    await command('QUIT', 221).catch(() => undefined);
  } finally {
    socket.removeAllListeners('close');
    socket.end();
  }
}
