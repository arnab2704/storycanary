# Security notes: where scans are allowed to go

Anyone can paste a web address into the free check. So the scanner must never be usable to reach private networks, the machine it runs on, or cloud metadata services (server-side request forgery). This page covers what is in place, what is still missing, and what production needs.

## What is in place

**1. Checking the address before a scan is queued** (`packages/scanner/src/guard/url-guard.ts`, used by `apps/web/lib/scans.ts`)

- Only `http:` and `https:` are accepted. Addresses with a username or password, or an unusual port, are refused.
- `localhost`, `*.localhost`, `*.local`, `*.internal`, `*.lan`, `*.home.arpa` and bare names without a dot are refused without being looked up.
- Every address the host name resolves to (A and AAAA records) must be public. One private address is enough to refuse the scan.
- Blocked IPv4 ranges:
  - 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.168/16
  - 192.0.0/24, 192.0.2/24, 192.88.99/24, 198.18/15, 198.51.100/24, 203.0.113/24
  - multicast and reserved space (224/4 and 240/4)
- IPv6 is allowed only inside global unicast 2000::/3. That rules out `::1`, `::`, fc00::/7, fe80::/10, ff00::/8 and everything else outside it. Inside 2000::/3, Teredo, documentation, benchmarking and ORCHID ranges are also blocked.
- IPv4 addresses wrapped inside IPv6 (IPv4-mapped `::ffff:a.b.c.d`, NAT64 `64:ff9b::/96`, 6to4 `2002::/16`) are unwrapped, and the IPv4 address is checked.
- Unusual spellings of IP addresses, such as `2130706433`, `0x7f000001`, `127.1` and `0177.0.0.1`, are normalised by the URL parser before checking.
- `DEV_ALLOW_LOCAL=1` allows exactly `127.0.0.1`, for the local mock store, and nothing else. It is ignored when `NODE_ENV=production`.

**2. Checking every request the browser makes** (`packages/scanner/src/guard/browser-guard.ts`)

Each scan starts a small proxy inside the worker process and launches Chromium with `--proxy-server` pointing at it. Loopback addresses go through the proxy too (`<-loopback>`).

- **Coverage.** Every http request, https tunnel and WebSocket goes through the proxy. That includes every page, frame and worker, and every hop of a redirect, each checked before it is requested. Checks in Playwright's `route()` would not have worked: `route()` only sees the first address of a redirect chain.
- **No re-lookup.** The proxy connects to the exact IP address it checked, so a host name can't be looked up again between the check and the connection. The store's host name is never looked up again during the scan; it stays on the address approved before the scan started.
- **Second layer.** Chromium is also given `--host-resolver-rules` that pin the store's host name to that address.
- **Store data requests.** The scanner fetches the product feed, `/cart.js` and `robots.txt` with the same browser, in a background tab, not with Playwright's separate request client. So these requests get the same checks.
- **WebRTC.** WebRTC is limited to proxied connections (`--force-webrtc-ip-handling-policy=disable_non_proxied_udp`).
- **What a refusal does.** If the store itself, or a page the browser is sent to, is refused, the scan stops. It is reported as "we can't test this address", never as a broken store. Anything else that is refused (an image or script on a private address) is simply not loaded, and listed under `blockedRequests` in `report.json`.

Tests: `packages/scanner/test/url-guard.spec.ts` and `guard-scan.spec.ts`. The latter includes a test proving that no request reaches a listening internal server through a redirect.

## Known gaps

- **DNS rebinding, third-party hosts.** For hosts other than the store, the proxy looks the name up once per request and connects to the address it checked, so the browser can't be pointed somewhere else in between. But the guard keeps a lookup result for up to 60 seconds, and the operating system's resolver and any DNS server in between are trusted. A hostile DNS server can still answer differently for different requests. Each answer is checked, so this can't reach a private address through the proxy. It is still a reason not to rely on the proxy alone.
- **Anything that doesn't go through the proxy.** Chromium may still look up host names itself for prefetching (no connection is made). The Anthropic API call for the summary, and the worker's own Node process, are not routed through the proxy. They only connect to fixed, trusted destinations.
- **Other processes on the scan machine** are not covered at all.
- **WebKit (Safari engine) profiles.** The guard relies on Chromium-only switches (`--host-resolver-rules`, the WebRTC policy and the `<-loopback>` proxy bypass rule). A guarded scan therefore refuses the `iphone-safari`, `ipad-safari` and `desktop-safari` profiles before any browser starts, and free web scans use Chromium profiles only. Running WebKit behind the guard needs its own review before daily checks use it.

## What production needs

- **Run scan workers in an isolated network** with an egress firewall that denies private, loopback, link-local and metadata ranges (IPv4 and IPv6) at the network level. Allow only ports 80 and 443 outbound, plus the Anthropic API. The guard and proxy are a second layer, not the only one.
- **Turn off the cloud metadata service for worker machines**, or require session tokens (IMDSv2 on AWS).
- **Find the visitor's IP address another way.** Rate limits and consent records use the visitor's IP address, which is read from `x-forwarded-for` in local development. In production it must come from the trusted proxy only (`apps/web/lib/server.ts`, `clientIp`).
- **Never set `DEV_ALLOW_LOCAL` in production.** It is ignored when `NODE_ENV=production`, and a warning is logged.

## Personal data

- **What is stored.**
  - The consent record stores the time of consent, the visitor's IP address and the version of the consent wording (`consent-v2` includes agreeing to the Terms).
  - The report's email form stores the email address, the IP address and the version of the privacy notice that was shown.
  - When the daily-checks box is ticked, it also stores a separate waitlist sign-up with the offer version.
  - "Not for me" stores the optional answer, the IP address and the versions shown.
- **Retention** (`npm run db:prune`, run it daily):
  - **After 90 days** (`STORECANARY_RETENTION_DAYS`): it removes all IP addresses. "Not for me" answers are kept, but are unlinked from their scan and lose any email address written in them.
  - **After 12 months** (`STORECANARY_RECORD_RETENTION_DAYS`, default 365): it deletes reports, screenshots and report emails. The scan record stays, with the consent time and wording version.
  - Waitlist sign-ups are not removed by time, because those people asked to be contacted.
- **Deletion requests.** `npm run delete-data -- <email>` deletes the report emails and waitlist sign-ups for that address, whatever its capitalisation. It also:
  - removes the IP addresses of the scans the address was given on;
  - unlinks those scans' "not for me" answers;
  - removes the address from any answer that mentions it.

  The store reports themselves are kept.
