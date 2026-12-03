# StoreCanary scanner — context for Claude

AI shopper that checks whether customers **and AI shopping agents** can buy from a small online store, then explains problems in plain English. npm workspaces monorepo: `packages/scanner` is the scanner core, `apps/web` the local-only web UI (Phase 1 slice). Billing, auth and the hosted queue come later.

## Non-negotiable product rules
- Never submit payment, create accounts, or type personal data into a live store. The journey stops on the checkout page.
- Never solve, bypass or evade CAPTCHAs, Akamai/Cloudflare or other bot protection. No stealth plugins, residential proxies or fingerprint spoofing. A challenge ends the step as `blocked` and becomes a finding.
- `blocked` is never reported as "your store is broken". Three outcomes per step: pass / fail / blocked (+ skipped).
- Identify honestly: real browser UA + `StoreCanaryBot/x.y` token. Allowlisted stores get `X-StoreCanary-Token`.
- Report text is for non-technical owners: no jargon (CTA, LCP, JSON-LD, funnel) in titles or fixes. Every finding carries evidence.
- Accessibility findings (later) say "issues found", never "compliant".
- Speed findings must never trigger an alert on their own in monitoring (later). Home-page speed changes from load to load, even though we report the median of 3 loads (`metrics.lcpSamplesMs`). Alerts come from journey failures. Speed is reported, and at most adds context to an alert raised for another reason.

## Layout (scanner: `packages/scanner/`)
- `src/journey/` — step runner (pass/fail/blocked, screenshots) and the Shopify journey.
- `src/detect/challenge.ts` — bot-wall detection (Akamai, Cloudflare, CAPTCHA, Shopify).
- `src/checks/` — AI-readiness (robots.txt, product structured data, bot wall) and speed/trust checks.
- `src/report/` — scoring (critical issue caps score at 40), HTML/JSON report, Claude summary with template fallback.
- `test/mock-store/` — fake Shopify store; one mode per real-world problem. Never test against real stores in CI.
- `src/guard/` — URL guard and the per-scan proxy every browser request goes through (see SECURITY.md).
- `src/worker.ts` — one web scan per process (job on stdin, events on stdout); never uses `--ai-nav`.

## Layout (web: `apps/web/`)
- `lib/scans.ts` — consent, URL safety, rate limits, queue, email gate. `lib/store.ts` — SQLite (`node:sqlite`) behind `ScanStore`/`LeadStore`. `lib/queue.ts` — `JobQueue`, max 2 running.
- `lib/config.ts` — `siteInfo()`: brand, contact, LinkedIn and operator details from .env (`.env.example`); unset values are hidden, never shown as placeholders. `/about` renders `app/about/about-content.tsx`.
- `lib/email/` — `EmailSender` drivers (dev outbox + Mailpit, Resend) and the email templates. `lib/mail.ts` — per-address/IP limits, left-list check, send log. Tests use a fake sender; never call Resend in tests.
- Owner pages render `ownerReport()` from the scanner, built on the server; developer-only data never reaches the browser.
- `test/` unit tests, `e2e/` browser tests against `next dev` on port 3100 with a temporary data folder.

## Conventions
- TypeScript, ESM, Node 22, Playwright. `npm test` must pass and `npm run typecheck` must be clean before any commit.
- Test-first: add a mock-store mode reproducing a problem, write the failing test, then the fix.
- Deterministic checks first; Claude only for route planning (later) and the summary. Keep AI cost per scan in pennies.

## Next up (see build plan doc)
1. Generalise selectors for non-Dawn themes; Claude-planned navigation fallback.
2. Web app: URL form → queue → worker runs `scan()` → report page + email capture.
3. Daily monitoring: scheduler, compare with last good run, alert only on repeated failure, never on speed alone (see rules above).
