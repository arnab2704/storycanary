# StoreCanary

Checks whether a customer, and an AI shopping assistant, can buy from an online store, then explains any problems in plain English.

| Folder | What it is |
| --- | --- |
| [`packages/scanner`](packages/scanner/README.md) | The scanner: CLI, journey, checks, report. |

```bash
npm install
npx playwright install chromium
npm test             # every workspace
npm run typecheck
npm run scan -- http://127.0.0.1:4010     # the scanner CLI, from the repo root
npm run smoke -- healthy                  # mock store + scan in one command
```

Put `ANTHROPIC_API_KEY` in a `.env` at the repo root; the scanner finds it from any folder inside the repo.
