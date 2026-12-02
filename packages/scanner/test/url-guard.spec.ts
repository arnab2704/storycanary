import { expect, test } from '@playwright/test';
import { isBlockedAddress, UnsafeUrlError, UrlGuard } from '../src/guard/url-guard.js';

/** A fake DNS: never asks the real network. */
const dns = (table: Record<string, string[]>) => async (host: string) => {
  const hit = table[host];
  if (!hit) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
  return hit;
};
const guard = (table: Record<string, string[]> = {}, allowLocal = false) => new UrlGuard({ allowLocal, lookup: dns(table) });

async function reason(g: UrlGuard, url: string) {
  try {
    await g.check(url);
    return 'allowed';
  } catch (e) {
    if (e instanceof UnsafeUrlError) return e.reason;
    throw e;
  }
}

test('only http and https web addresses are accepted', async () => {
  const g = guard({ 'shop.example': ['93.184.215.14'] });
  for (const url of ['ftp://shop.example/', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi', 'ws://shop.example/', 'gopher://shop.example/']) {
    expect(await reason(g, url), url).toBe('scheme');
  }
  expect(await reason(g, 'https://shop.example/')).toBe('allowed');
  expect(await reason(g, 'http://shop.example/products/a?x=1')).toBe('allowed');
});

test('addresses with a username or password, or an unusual port, are refused', async () => {
  const g = guard({ 'shop.example': ['93.184.215.14'] });
  expect(await reason(g, 'https://admin:secret@shop.example/')).toBe('credentials');
  expect(await reason(g, 'https://shop.example:8443/')).toBe('port');
  expect(await reason(g, 'http://shop.example:6379/')).toBe('port');
  expect(await reason(g, 'https://shop.example:443/')).toBe('allowed'); // the normal port, written out
});

const BLOCKED_V4 = [
  '0.0.0.0', '0.1.2.3', // "this network"
  '10.0.0.1', '10.255.255.255', // private
  '100.64.0.1', '100.127.255.254', // carrier-grade NAT
  '127.0.0.1', '127.0.0.2', '127.255.255.255', // loopback
  '169.254.169.254', '169.254.0.1', // link-local, cloud metadata
  '172.16.0.1', '172.31.255.255', // private
  '192.0.0.1', '192.0.2.1', '198.51.100.7', '203.0.113.9', // IETF / documentation
  '192.168.0.1', '192.168.255.255', // private
  '198.18.0.1', '198.19.255.255', // benchmarking
  '224.0.0.1', '239.255.255.250', // multicast
  '240.0.0.1', '255.255.255.255', // reserved, broadcast
];
const PUBLIC_V4 = ['93.184.215.14', '8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.1', '100.63.255.255', '100.128.0.1', '192.169.0.1', '23.227.38.65'];

test('private, loopback, link-local and other internal IPv4 addresses are blocked', () => {
  for (const ip of BLOCKED_V4) expect(isBlockedAddress(ip), ip).toBe(true);
  for (const ip of PUBLIC_V4) expect(isBlockedAddress(ip), ip).toBe(false);
});

const BLOCKED_V6 = [
  '::', '::1', // unspecified, loopback
  'fe80::1', 'febf::1', // link-local
  'fc00::1', 'fd12:3456:789a::1', // unique local (private)
  'ff02::1', // multicast
  '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '::ffff:7f00:1', // IPv4-mapped
  '::127.0.0.1', // IPv4-compatible (deprecated)
  '64:ff9b::a9fe:a9fe', '64:ff9b::10.0.0.1', // NAT64 wrapping an internal IPv4
  '2002:7f00:0001::1', '2002:c0a8:0101::', // 6to4 wrapping 127.0.0.1 / 192.168.1.1
  '2001:0:4136:e378::1', // Teredo
  '2001:db8::1', // documentation
  '100::1', // discard
];
const PUBLIC_V6 = ['2606:4700::6810:84e5', '2a00:1450:4009:81f::200e', '::ffff:93.184.215.14', '64:ff9b::808:808', '2002:0808:0808::1'];

test('internal IPv6 addresses are blocked, including IPv4 addresses wrapped inside IPv6', () => {
  for (const ip of BLOCKED_V6) expect(isBlockedAddress(ip), ip).toBe(true);
  for (const ip of PUBLIC_V6) expect(isBlockedAddress(ip), ip).toBe(false);
});

test('web addresses written as IP addresses are checked, in every spelling', async () => {
  const g = guard();
  for (const url of [
    'http://127.0.0.1/', 'http://2130706433/', 'http://0x7f000001/', 'http://127.1/', 'http://0177.0.0.1/', // all 127.0.0.1
    'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[fe80::1]/', 'http://10.1.2.3/',
  ]) {
    expect(await reason(g, url), url).toBe('private-address');
  }
  expect(await reason(g, 'http://93.184.215.14/')).toBe('allowed');
  expect(await reason(g, 'http://[2606:4700::6810:84e5]/')).toBe('allowed');
});

test('a host name is blocked if any of its addresses is internal', async () => {
  const g = guard({
    'shop.example': ['93.184.215.14', '2606:4700::6810:84e5'],
    'sneaky.example': ['93.184.215.14', '10.0.0.5'],
    'sneaky6.example': ['2606:4700::1', '::1'],
    'metadata.example': ['169.254.169.254'],
  });
  expect(await reason(g, 'https://shop.example/')).toBe('allowed');
  expect(await reason(g, 'https://sneaky.example/')).toBe('private-address');
  expect(await reason(g, 'https://sneaky6.example/')).toBe('private-address');
  expect(await reason(g, 'https://metadata.example/')).toBe('private-address');
});

test('local and internal names are refused without looking them up, and unknown names are refused', async () => {
  const g = guard({ localhost: ['93.184.215.14'], 'printer.local': ['93.184.215.14'], 'db.internal': ['93.184.215.14'] });
  expect(await reason(g, 'http://localhost/')).toBe('local-name');
  expect(await reason(g, 'http://LOCALHOST./')).toBe('local-name');
  expect(await reason(g, 'http://shop.localhost/')).toBe('local-name');
  expect(await reason(g, 'http://printer.local/')).toBe('local-name');
  expect(await reason(g, 'http://db.internal/')).toBe('local-name');
  expect(await reason(g, 'http://intranet/')).toBe('local-name'); // a bare name with no dot
  expect(await reason(g, 'https://no-such-shop.example/')).toBe('unresolvable');
});

test('DEV_ALLOW_LOCAL allows exactly 127.0.0.1 (any port, for the mock store) and nothing else internal', async () => {
  const g = guard({ 'shop.test': ['127.0.0.1'], 'other.test': ['127.0.0.2'] }, true);
  expect(await reason(g, 'http://127.0.0.1:4010/')).toBe('allowed');
  expect(await reason(g, 'http://shop.test:4010/')).toBe('allowed');
  for (const url of ['http://127.0.0.2/', 'http://other.test/', 'http://10.0.0.1/', 'http://169.254.169.254/', 'http://[::1]:4010/', 'http://[::ffff:127.0.0.1]/']) {
    expect(await reason(g, url), url).toBe('private-address');
  }
  expect(await reason(g, 'http://localhost:4010/')).toBe('local-name');
  // Without the flag, 127.0.0.1 is blocked like any other loopback address.
  expect(await reason(guard(), 'http://127.0.0.1:4010/')).toBe('private-address');
});

test('check() returns the approved address so the browser can be pinned to it', async () => {
  const g = guard({ 'shop.example': ['93.184.215.14', '2606:4700::1'] });
  const ok = await g.check('https://Shop.Example/');
  expect(ok.host).toBe('shop.example');
  expect(ok.addresses).toEqual(['93.184.215.14', '2606:4700::1']);
  expect(ok.pinned).toBe('93.184.215.14');
});

test('the browser pin rule maps the store host to its approved address, and is empty for IP addresses', async () => {
  const g = guard({ 'shop.example': ['2606:4700::1'], 'v4.example': ['93.184.215.14'] }, true);
  expect(UrlGuard.resolverRule(await g.check('https://shop.example/'))).toBe('MAP shop.example [2606:4700::1]');
  expect(UrlGuard.resolverRule(await g.check('https://v4.example/'))).toBe('MAP v4.example 93.184.215.14');
  expect(UrlGuard.resolverRule(await g.check('http://127.0.0.1:4010/'))).toBeUndefined();
});

test('error messages are plain English and never say the store is broken', async () => {
  const g = guard({ 'sneaky.example': ['10.0.0.5'] });
  const err = (await g.check('https://sneaky.example/').catch((e: unknown) => e)) as UnsafeUrlError;
  expect(err).toBeInstanceOf(UnsafeUrlError);
  expect(err.message).toMatch(/can't test this address/i);
  expect(err.message).not.toMatch(/broken|ECONN|getaddrinfo/i);
});
