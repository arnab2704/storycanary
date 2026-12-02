/**
 * Decides which web addresses the scanner may visit. Used by the web app before queueing a scan, and by the
 * scanner for every request the browser makes (see browser-guard.ts), so a store can't send our browser to a
 * private network, the machine it runs on, or a cloud metadata service. See SECURITY.md for what this does not cover.
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export type UnsafeReason = 'scheme' | 'credentials' | 'bad-url' | 'local-name' | 'unresolvable' | 'private-address' | 'port';

const MESSAGES: Record<UnsafeReason, string> = {
  scheme: "We can't test this address: please enter a normal web address starting with http:// or https://.",
  credentials: "We can't test this address: please leave out any username or password.",
  'bad-url': "We can't test this address: it doesn't look like a web address. Please check it and try again.",
  'local-name': "We can't test this address: it points to a private network, not a public online store.",
  unresolvable: "We can't test this address: we couldn't find a website there. Please check the spelling.",
  'private-address': "We can't test this address: it points to a private network, not a public online store.",
  port: "We can't test this address: please enter your store's normal web address, without a port number.",
};

export class UnsafeUrlError extends Error {
  constructor(
    readonly reason: UnsafeReason,
    /** The address that was refused, for logs. Never shown to owners as the cause of a store problem. */
    readonly url: string,
  ) {
    super(MESSAGES[reason]);
    this.name = 'UnsafeUrlError';
  }
}

export interface ApprovedUrl {
  url: URL;
  /** Lower-case host without brackets or a trailing dot. */
  host: string;
  /** Every address the host resolved to; all of them passed. */
  addresses: string[];
  /** The address the browser is pinned to for this host. */
  pinned: string;
}

export interface UrlGuardOptions {
  /** DEV_ALLOW_LOCAL=1: also allow exactly 127.0.0.1 (any port), for the local mock store. */
  allowLocal?: boolean;
  /** Replaces DNS, for tests. Returns every address for the name. */
  lookup?: (host: string) => Promise<string[]>;
  /** How long a lookup result is reused. Default 60s. */
  cacheMs?: number;
}

const LOCAL_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home\.arpa|localdomain)$/;

export class UrlGuard {
  private readonly cache = new Map<string, { at: number; addresses: string[] }>();
  private readonly lookup: (host: string) => Promise<string[]>;

  constructor(private readonly opts: UrlGuardOptions = {}) {
    this.lookup = opts.lookup ?? (async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address));
  }

  get allowLocal(): boolean {
    return !!this.opts.allowLocal;
  }

  /**
   * Throws UnsafeUrlError unless the address is safe to visit.
   * @param knownAddresses use these instead of looking the host up (the store host, pinned for the whole scan).
   */
  async check(input: string, knownAddresses?: string[]): Promise<ApprovedUrl> {
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      throw new UnsafeUrlError('bad-url', input);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UnsafeUrlError('scheme', input);
    if (url.username || url.password) throw new UnsafeUrlError('credentials', input);
    const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    if (!host) throw new UnsafeUrlError('bad-url', input);

    let addresses: string[];
    if (isIP(host)) {
      addresses = [host]; // the URL parser has already turned 2130706433, 0x7f000001, 127.1 etc. into 127.0.0.1
    } else {
      if (LOCAL_NAMES.test(host) || !host.includes('.')) throw new UnsafeUrlError('local-name', input);
      addresses = await (knownAddresses ? Promise.resolve(knownAddresses) : this.resolve(host)).catch(() => {
        throw new UnsafeUrlError('unresolvable', input);
      });
      if (!addresses.length) throw new UnsafeUrlError('unresolvable', input);
    }
    const local = (a: string) => this.allowLocal && a === '127.0.0.1';
    if (addresses.some((a) => !local(a) && isBlockedAddress(a))) throw new UnsafeUrlError('private-address', input);
    // Real stores use the normal ports. Other ports on a public address are often admin panels or databases.
    if (url.port && !addresses.every(local)) throw new UnsafeUrlError('port', input);
    return { url, host, addresses, pinned: addresses[0] };
  }

  /** Chromium --host-resolver-rules entry pinning the host to its approved address; undefined for IP addresses. */
  static resolverRule(a: ApprovedUrl): string | undefined {
    if (isIP(a.host)) return undefined;
    return `MAP ${a.host} ${isIP(a.pinned) === 6 ? `[${a.pinned}]` : a.pinned}`;
  }

  private async resolve(host: string): Promise<string[]> {
    const hit = this.cache.get(host);
    if (hit && Date.now() - hit.at < (this.opts.cacheMs ?? 60_000)) return hit.addresses;
    const addresses = await this.lookup(host);
    this.cache.set(host, { at: Date.now(), addresses });
    return addresses;
  }
}

// --- Address ranges ----------------------------------------------------------------------------

const v4ToInt = (ip: string) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);

/** IPv4 ranges that are not the public internet. */
const BLOCKED_V4: [string, number][] = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, including cloud metadata 169.254.169.254
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay anycast (deprecated)
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and 255.255.255.255 broadcast
];
const V4_RULES = BLOCKED_V4.map(([base, bits]) => ({ base: v4ToInt(base), size: 2 ** (32 - bits) }));

function blockedV4(ip: string): boolean {
  const n = v4ToInt(ip);
  return V4_RULES.some((r) => n >= r.base && n < r.base + r.size);
}

/** Expands any valid IPv6 spelling (::, embedded dotted IPv4) to a 128-bit number. */
function v6ToBigInt(ip: string): bigint {
  let s = ip.toLowerCase().split('%')[0];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const n = v4ToInt(dotted[1]);
    s = s.slice(0, -dotted[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, tail] = s.includes('::') ? s.split('::') : [s, undefined];
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.reduce((n, g) => (n << 16n) | BigInt(parseInt(g || '0', 16)), 0n);
}

const v6 = (base: string, bits: number) => ({ base: v6ToBigInt(base), shift: BigInt(128 - bits) });
const inV6 = (n: bigint, r: { base: bigint; shift: bigint }) => n >> r.shift === r.base >> r.shift;
const lowV4 = (n: bigint, shift = 0n) => {
  const x = Number((n >> shift) & 0xffffffffn);
  return [x >>> 24, (x >>> 16) & 255, (x >>> 8) & 255, x & 255].join('.');
};

const MAPPED = v6('::ffff:0:0', 96); // IPv4-mapped
const NAT64 = v6('64:ff9b::', 96); // well-known NAT64 prefix
const SIX_TO_FOUR = v6('2002::', 16); // 6to4: IPv4 in bits 16-48
const GLOBAL_UNICAST = v6('2000::', 3); // everything public lives in here
/** Inside 2000::/3 but still not ordinary public addresses. */
const BLOCKED_V6 = [
  v6('2001::', 32), // Teredo (wraps an IPv4 address)
  v6('2001:2::', 48), // benchmarking
  v6('2001:10::', 28), // ORCHID
  v6('2001:20::', 28), // ORCHIDv2
  v6('2001:db8::', 32), // documentation
  v6('3fff::', 20), // documentation (2024)
];

function blockedV6(ip: string): boolean {
  const n = v6ToBigInt(ip);
  if (inV6(n, MAPPED) || inV6(n, NAT64)) return blockedV4(lowV4(n));
  if (inV6(n, SIX_TO_FOUR)) return blockedV4(lowV4(n, 80n));
  // Outside 2000::/3 is never public: ::/96 (unspecified, loopback, IPv4-compatible), 100::/64 discard,
  // 64:ff9b:1::/48 local NAT64, fc00::/7 private, fe80::/10 link-local, fec0::/10 site-local, ff00::/8 multicast.
  if (!inV6(n, GLOBAL_UNICAST)) return true;
  return BLOCKED_V6.some((r) => inV6(n, r));
}

/** True for any address that is not on the public internet. Anything that isn't an IP address is blocked. */
export function isBlockedAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return blockedV4(ip);
  if (kind === 6) return blockedV6(ip);
  return true;
}
