# StoreCanary

Checks whether a customer, and an AI shopping assistant, can buy from an online store, then explains any problems in plain English.

| Folder | What it is |
| --- | --- |
| [`packages/scanner`](packages/scanner/README.md) | The scanner: CLI, journey, checks, report, URL guard, scan worker. |
| `apps/web` | The free-check website (Next.js), local only for now. |

## Setup

```bash
npm install
npx playwright install chromium webkit
```

Put settings in a `.env` at the repo root (copy `.env.example`, which lists every setting). The scanner and the web app both read it:

```
ANTHROPIC_API_KEY=...      # optional: Claude writes the report summary (template otherwise)
DEV_ALLOW_LOCAL=1          # local development only: lets the web app scan the mock stores on 127.0.0.1
```

## Run the website locally

```bash
npm run dev          # http://localhost:3000
npm run dev:mock     # in another terminal: mock stores on http://127.0.0.1:4010 (healthy)
                     # and http://127.0.0.1:4011 (broken add to cart)
```

Paste a mock store address into the form, tick the box and press **Scan my store**. You'll see the steps update live, then the report at `/r/<id>`. Other mock stores: `npm run dev:mock -- several-problems=4012 checkout-captcha=4013`.

- **Limits.** Each visitor IP gets 5 scans a day, and each store 1 scan a day. `DEV_ALLOW_LOCAL=1` lifts the per-store limit for `127.0.0.1` only. If you hit the per-visitor limit while developing, run `npm run db:reset` (stop `npm run dev` first).
- **Where things are kept.** The database and reports go in `data/`, which is gitignored. Run `npm run db:prune` daily:
  - after `STORECANARY_RETENTION_DAYS` (default 90) it removes IP addresses, and unlinks "not for me" answers from their scan and from any email address;
  - after `STORECANARY_RECORD_RETENTION_DAYS` (default 365) it deletes reports, screenshots and report emails.
- **Deletion requests.** `npm run delete-data -- someone@example.com` removes every record for that email address and prints what it deleted.
- **Legal pages.** `/privacy` and `/terms` show `apps/web/content/privacy.md` and `apps/web/content/terms.md`. Edit those files; the pages update without a code change.
- **Email form and daily-checks waitlist.** The report has one email form. Ticking "Also check my store every day" also adds a waitlist sign-up, stored apart from report emails; "Not for me" records an optional reason. `npm run stats` prints scans, report emails, sign-ups, "not for me" answers with their reasons, and email send results. See **Email** below.
- **Page views.** The landing page, report pages and `/example` count views on the server: one total per page per day, with no cookies and no IP addresses. `npm run stats` shows them, then the funnel from landing-page views to scans, report emails and waitlist sign-ups. Robots, link previews, headless browsers and a report refreshing itself after the email form are not counted.
- **Example report.** `/example` shows a fixed scan of the `several-problems` mock store, saved in `apps/web/fixtures/example-report/`. The site never scans for it. After changing report wording, rebuild it with `npm run example:build -w @storecanary/web`, check the page and commit the folder.
- **Who's behind this.** The landing-page section and `/about` read `FOUNDER` in `apps/web/lib/config.ts`. Replace the placeholder photo at `apps/web/public/founder.jpg`; the LinkedIn address is `LINKEDIN_URL` in `.env`.
- **About page and brand.** `/about` (linked in the header and footer) takes the brand name, contact email, LinkedIn address and the operator's details from `.env`; see `.env.example`. Anything unset is left off the page, never shown as a placeholder. Without `OPERATOR_NAME` the "operated by" line is hidden, and a production start logs a warning. The page carries Organization structured data with the logo at `apps/web/public/logo.png`.
- **Devices.** Free scans check an Android phone, then a desktop computer (`mobile-chrome`, `desktop-chrome`), each with up to 2 minutes. The report shows both side by side for each step, with one combined score. Daily checks will add the Safari-engine profiles; see `packages/scanner/README.md`.
- **Free scans never use `--ai-nav`.** At most 2 scans run at once; the rest wait in a queue.
- **Safety.** [SECURITY.md](SECURITY.md) explains how scans are kept away from private and internal addresses.

## Email

"Email me this report" sends the whole report (every fix, a button to `/r/<id>`). Ticking the daily-checks box doesn't add a second email: the report email gets a short "You're on the early-access list" section with a leave link. A separate confirmation only goes out if someone joins without a report email being sent. `EMAIL_DRIVER` in `.env` picks how emails go out:

| Setting | What it does |
|---|---|
| `EMAIL_DRIVER=dev` (default) | Nothing leaves your machine. Each email is saved to `data/outbox/` as `.eml` (the full message) and `.html` (open it in a browser). |
| `MAILPIT_SMTP=localhost:1025` | With `dev`: also sends each email to Mailpit. Start it with `npm run dev:mail` (needs Docker) and open the inbox at http://localhost:8025. |
| `EMAIL_DRIVER=resend` | Sends through Resend. Needs `RESEND_API_KEY` and `EMAIL_FROM` (e.g. `StoreCanary <reports@yourdomain>`, on a domain verified in Resend). Optional: `EMAIL_REPLY_TO`. |
| `PUBLIC_BASE_URL` | The site's address for links in emails (default `http://localhost:3000`). |
| `EMAIL_LOGO_URL` | Optional logo at the top of emails. No other images are used. |

- **Tracking is off.** Resend sets open and click tracking per domain, not per email. After adding your domain, run `npm run email:tracking-off` once with a full-access API key. The emails have no tracking pixels.
- **Limits.** At most 3 emails to one address and 20 for one visitor IP in 24 hours. Past that, the report still unlocks on the page, and the page says the email wasn't sent.
- **Leaving.** The leave link opens `/leave/<token>`, which changes nothing by itself: email scanners open links on their own. Its buttons POST:
  - **Leave the list** stops list emails only. A report the person asks for later is still emailed (rate limits still apply). Ticking the box again re-joins them, as new consent with its own time and notice version.
  - **Stop all emails from StoreCanary** blocks every email, reports included. Only this option blocks reports, and ticking the box doesn't undo it.
  - Mail apps' own "Unsubscribe" button uses `List-Unsubscribe` / `List-Unsubscribe-Post` (RFC 8058): a POST to `/api/leave/<token>` that leaves the list. A GET there only shows the leave page.
  - For a "STOP" reply, run `npm run leave-list -- someone@example.com` (add `--all` to stop every email).
  - What each address asked us to stop is kept as a one-way fingerprint (SHA-256) per type, never the address. A deletion request keeps it, so the stop still holds.
- **Send log.** Each attempt is logged (masked address, result, the driver's id or error), never the email's content, and deleted after the IP retention period by `npm run db:prune`. The server log prints one line per email.
- **Before sending real emails**, set `OPERATOR_NAME` in `.env` (until then every email's footer says `[Operator]`) and fill in the privacy policy.
- **Preview.** `npm run email:render` writes both emails for the example report to `reports/email-preview/`, with screenshots at 390px and 1280px wide. To screenshot a saved outbox email instead: `npm run email:render -- data/outbox/<file>.html`.

## Tests

```bash
npm test             # scanner tests, web unit tests, web end-to-end tests (mock stores only)
npm run typecheck
npm run screenshots -w @storecanary/web   # the four pages on a phone and a computer → reports/web-screenshots/
```

## Scanner CLI

```bash
npm run scan -- http://127.0.0.1:4010     # from the repo root
npm run smoke -- healthy                  # mock store + scan in one command
```
