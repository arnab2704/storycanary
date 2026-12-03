# StoreCanary scanner

Checks whether a customer, and an AI shopping assistant, can buy from an online store. It walks **home → search → product → add to cart → cart → checkout**, stops before entering any details, then writes a plain-English report with a 0–100 score.

## Quick start

```bash
npm install
npx playwright install chromium webkit   # WebKit is the engine behind Safari
npm test                                   # tests against a local mock store

# Try it on the mock store
npm run mock-store -- healthy 4010         # in one terminal
npm run scan -- http://127.0.0.1:4010      # in another
```

Open `reports/<store>-<time>/report.html` to see the result.

## Scanning a real store

```bash
npm run scan -- yourstore.com                               # Android phone (mobile-chrome)
npm run scan -- yourstore.com --device desktop-chrome --headed   # watch it work
npm run scan -- yourstore.com --devices mobile-chrome,desktop-chrome,iphone-safari,ipad-safari,desktop-safari
```

### Devices

| Profile | Engine | Shown to owners as |
| --- | --- | --- |
| `mobile-chrome` | Chromium, Pixel 7 (Android) | Android phone |
| `desktop-chrome` | Chromium, 1366×900 | Desktop computer |
| `iphone-safari` | WebKit, iPhone 13 | iPhone (Safari engine) |
| `ipad-safari` | WebKit, iPad (gen 7) | iPad (Safari engine) |
| `desktop-safari` | WebKit, 1366×900 | Mac (Safari engine) |

`--devices` runs the profiles one after another (never in parallel) and writes one report: each device's journey, plus combined findings. A step takes the worse result across devices, and a finding seen on only some devices ends with "— only on iPhone (Safari engine)" (for example). The score comes from the combined findings. The home page speed is measured 3 times on the first device and once on each of the others. `--timeout` is per device. `--device mobile` and `--device desktop` still work (they mean `mobile-chrome` and `desktop-chrome`).

WebKit is Safari's engine, not a real iPhone, iPad or Mac, so owner-facing text always says "(Safari engine)". Free web scans run `mobile-chrome` and `desktop-chrome`; the WebKit profiles can't yet run behind the web app's URL guard (see SECURITY.md).

**Only scan stores you own or have permission to test.** For the free-check outreach, ask the owner first.

Optional: set `ANTHROPIC_API_KEY` to get a summary written by Claude (model set by `STORECANARY_MODEL`). Without a key, or with `--no-ai`, a built-in template summary is used.

Exit codes: `0` all good, `2` a store problem was found (handy for scheduled runs).

### Themes our selectors don't cover: `--ai-nav`

```bash
npm run scan -- yourstore.com --ai-nav      # needs ANTHROPIC_API_KEY; default time budget becomes 180s
```

When the product link, the Add to cart button or the checkout button can't be found, or Add to cart is disabled until an option (such as a size) is chosen, Claude is shown a short list of the visible buttons and links on that page and picks one. Rules:

- At most **3 Claude calls per scan**, off by default, and `--no-ai` turns it off as well.
- Claude can only **click an element from the list** or **go to a page on the same store**. It never types, never opens account, login or checkout pages directly, and never leaves the store. To choose an option, it may only click radios, options and buttons inside the add-to-cart form.
- Pass or fail is still decided by our own checks (for example `/cart.js` must show an item). HTTP errors, bot walls and "cart still empty" never trigger it.
- **What Claude is sent:** element names and the page title, marked as untrusted content. Hidden elements, off-site links, text fields, field values and labels over 60 characters are never sent.
- **What to do with the result:** a step that passed thanks to Claude ends with *"found with AI assistance: update selectors for this theme"*. Every decision is logged in `report.json` under `aiNavigation`. Used clicks include a `suggestedSelector` you can turn into a permanent selector for that theme.

## What it checks

| Area | Checks |
| --- | --- |
| Can customers buy? | Home loads · product found · search · price and Add to cart visible · cart updates · checkout opens |
| Can AI assistants shop here? | No bot wall/CAPTCHA · robots.txt allows ChatGPT, Claude, Perplexity, Gemini · product structured data (name, price, currency, stock, GTIN/SKU) |
| Speed and trust | Main content load time · page weight · shipping cost before checkout · returns and contact links · script errors |

Each step ends as **pass**, **problem**, **blocked** (bot protection, which is *not* a broken store) or **not reached**.

## Smoke runs against the mock store

```bash
npm run smoke -- nonstandard --ai-nav          # mock store + real scan (live Claude if ANTHROPIC_API_KEY is set)
npm run smoke -- variant-select --ai-nav --headed
```

This starts the mock store in the same process on a free port, runs the CLI against it, and always closes the store afterwards (on success, on error, or Ctrl+C). Prefer it to a background `npm run mock-store`, which can leave a server holding its port.

## Mock store modes

`healthy`, `broken-add-to-cart`, `checkout-captcha`, `akamai`, `robots-blocks-ai`, `no-structured-data`, `dawn`, `no-trust-links`, `collection-home`, `nonstandard`, `nonstandard-injection`, `variant-required`, `variant-select`, `small-screen-no-add-to-cart` (Add to cart hidden under 768px wide), and others listed in `test/mock-store/server.ts`. Add a mode for every new real-world problem you find, then a test.

## Known limits (v0.1)
- Tuned for Shopify themes based on Dawn / Online Store 2.0. Other themes may need selector updates (the next task).
- Search uses Shopify's `/search?q=` URL; stores with third-party search apps may show "Search: problem".
- No live tests against real stores yet; run against your 20 validation stores to tune selectors.
