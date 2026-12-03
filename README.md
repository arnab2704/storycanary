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

Put settings in a `.env` at the repo root. The scanner and the web app both read it:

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
- **Email form and daily-checks waitlist.** The report has one email form. Ticking "Also check my store every day" also adds a waitlist sign-up, stored apart from report emails; "Not for me" records an optional reason. `npm run stats` prints scans, report emails, sign-ups and "not for me" answers with their reasons. No emails are sent yet.
- **Page views.** The landing page, report pages and `/example` count views on the server: one total per page per day, with no cookies and no IP addresses. `npm run stats` shows them, then the funnel from landing-page views to scans, report emails and waitlist sign-ups. Robots, link previews, headless browsers and a report refreshing itself after the email form are not counted.
- **Example report.** `/example` shows a fixed scan of the `several-problems` mock store, saved in `apps/web/fixtures/example-report/`. The site never scans for it. After changing report wording, rebuild it with `npm run example:build -w @storecanary/web`, check the page and commit the folder.
- **Who's behind this.** The landing-page section reads `FOUNDER` in `apps/web/lib/config.ts`. Replace the placeholder photo at `apps/web/public/arnab.jpg` and the LinkedIn address there.
- **Devices.** Free scans check an Android phone, then a desktop computer (`mobile-chrome`, `desktop-chrome`), each with up to 2 minutes. The report shows both side by side for each step, with one combined score. Daily checks will add the Safari-engine profiles; see `packages/scanner/README.md`.
- **Free scans never use `--ai-nav`.** At most 2 scans run at once; the rest wait in a queue.
- **Safety.** [SECURITY.md](SECURITY.md) explains how scans are kept away from private and internal addresses.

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
