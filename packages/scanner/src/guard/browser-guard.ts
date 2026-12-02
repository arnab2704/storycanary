/**
 * Applies the URL guard to everything the scan's browsers do.
 *
 * Chromium is started with --proxy-server pointing at a small proxy in this process. Every http request, https
 * tunnel and WebSocket from every page, frame and worker goes through it, including each hop of a redirect (a
 * Playwright route() handler only sees the first URL of a redirect chain, so it can't do this). The proxy:
 * - checks the address with the URL guard, and refuses it if it is private, loopback, link-local or internal;
 * - connects to the exact IP address it checked, so a host name can't be re-resolved to a private address in
 *   between (DNS rebinding). The store host always uses the address approved before the scan started.
 * Chromium is also given --host-resolver-rules pinning the store host to that address, as a second layer.
 *
 * A refused address for the store itself, or for a page the browser is sent to, stops the scan with
 * UnsafeUrlError. Anything else (an image, a script) is simply not loaded and listed in blockedRequests.
 * What this does not cover is listed in SECURITY.md.
 */
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import type { BrowserContext, LaunchOptions, Request } from 'playwright';
import { UnsafeUrlError, UrlGuard, type ApprovedUrl } from './url-guard.js';
import type { BlockedRequest } from '../types.js';

/** Response header the proxy adds to a refused plain-http request, so the scan can tell it from a store 403. */
const REFUSED_HEADER = 'x-storecanary-guard';
const HOP_BY_HOP = ['proxy-connection', 'proxy-authorization', 'connection', 'keep-alive', 'upgrade', 'te', 'trailer'];

const normHost = (h: string) => h.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
const hostPort = (u: URL) => `${normHost(u.hostname)}:${u.port || (u.protocol === 'https:' || u.protocol === 'wss:' ? '443' : '80')}`;

export class BrowserGuard {
  readonly blocked: BlockedRequest[] = [];
  private error?: UnsafeUrlError;
  private rejectStop!: (e: UnsafeUrlError) => void;
  /** Rejects with the UnsafeUrlError that stopped the scan. Race it against the journey. */
  readonly stopped: Promise<never>;
  /** host:port → why a tunnel (https/wss) was refused; the browser only reports a failed request for those. */
  private readonly refusedTunnels = new Map<string, UnsafeUrlError>();
  private readonly sockets = new Set<Socket>();

  private constructor(
    private readonly guard: UrlGuard,
    readonly store: ApprovedUrl,
    private readonly server: Server,
  ) {
    this.stopped = new Promise<never>((_, reject) => (this.rejectStop = reject));
    this.stopped.catch(() => undefined); // also surfaced by throwIfStopped
  }

  static async start(guard: UrlGuard, store: ApprovedUrl): Promise<BrowserGuard> {
    const server = createServer();
    const g = new BrowserGuard(guard, store, server);
    server.on('request', (req, res) => void g.onHttp(req, res));
    server.on('connect', (req, socket: Socket, head) => void g.onConnect(req, socket, head));
    server.on('connection', (s: Socket) => {
      g.sockets.add(s);
      s.on('close', () => g.sockets.delete(s));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return g;
  }

  /** Chromium launch options: all traffic (loopback included) through the proxy, store host pinned, no WebRTC UDP. */
  launchOptions(): Pick<LaunchOptions, 'proxy' | 'args'> {
    const rule = UrlGuard.resolverRule(this.store);
    return {
      proxy: { server: `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`, bypass: '<-loopback>' },
      args: [...(rule ? [`--host-resolver-rules=${rule}`] : []), '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
    };
  }

  /** Watches a context so a refused page load stops the scan, and a refused image or script doesn't. */
  watch(context: BrowserContext): void {
    context.on('response', (res) => {
      const reason = res.headers()[REFUSED_HEADER];
      if (reason) this.refused(res.request(), new UnsafeUrlError(reason as UnsafeUrlError['reason'], res.url()));
    });
    context.on('requestfailed', (req) => {
      let u: URL;
      try {
        u = new URL(req.url());
      } catch {
        return;
      }
      const e = this.refusedTunnels.get(hostPort(u));
      if (e) this.refused(req, new UnsafeUrlError(e.reason, req.url()));
    });
  }

  throwIfStopped(): void {
    if (this.error) throw this.error;
  }

  async close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    await new Promise((r) => this.server.close(r));
  }

  // --- browser side ------------------------------------------------------------------------------

  private refused(req: Request, e: UnsafeUrlError) {
    let mainFrame = false;
    try {
      mainFrame = req.isNavigationRequest() && req.frame().parentFrame() === null;
    } catch {
      // service-worker requests have no frame
    }
    if (mainFrame || this.isStore(e.url)) {
      if (!this.error) {
        this.error = e;
        this.rejectStop(e);
      }
    } else if (!this.blocked.some((b) => b.url === e.url)) {
      this.blocked.push({ url: e.url, reason: e.reason });
    }
  }

  private isStore(url: string): boolean {
    try {
      return normHost(new URL(url).hostname) === this.store.host;
    } catch {
      return false;
    }
  }

  // --- proxy side --------------------------------------------------------------------------------

  /** Checks a URL; returns the IP address to connect to. The store host is never looked up again. */
  private async approve(url: string): Promise<string> {
    const host = normHost(new URL(url).hostname);
    const known = host === this.store.host ? this.store.addresses : undefined;
    return (await this.guard.check(url, known)).pinned;
  }

  /** Plain http: req.url is the absolute URL. */
  private async onHttp(req: IncomingMessage, res: ServerResponse) {
    const target = req.url ?? '';
    let ip: string;
    try {
      ip = await this.approve(target);
    } catch (e) {
      const reason = e instanceof UnsafeUrlError ? e.reason : 'bad-url';
      res.writeHead(403, { [REFUSED_HEADER]: reason, 'content-type': 'text/plain' });
      return res.end('Blocked by StoreCanary: not a public address');
    }
    const u = new URL(target);
    const headers = { ...req.headers };
    for (const h of HOP_BY_HOP) delete headers[h];
    const upstream = httpRequest(
      { host: ip, port: Number(u.port || 80), method: req.method, path: u.pathname + u.search, headers, setHost: false, agent: false },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  }

  /** https and wss: a CONNECT tunnel to host:port. Only the address is checked; the encrypted contents are not touched. */
  private async onConnect(req: IncomingMessage, client: Socket, head: Buffer) {
    client.on('error', () => undefined);
    const authority = req.url ?? '';
    const u = new URL(`https://${authority}/`);
    let ip: string;
    try {
      ip = await this.approve(u.toString());
    } catch (e) {
      const err = e instanceof UnsafeUrlError ? e : new UnsafeUrlError('bad-url', u.toString());
      this.refusedTunnels.set(hostPort(u), err);
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const upstream = connect(Number(u.port || 443), ip, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('close', () => upstream.destroy());
  }
}
