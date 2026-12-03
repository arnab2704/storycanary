/**
 * npm run email:render — previews the emails without sending anything. It renders the report email for the
 * example report (the several-problems mock store) and the daily-checks confirmation into
 * reports/email-preview/ as .html, and takes screenshots at phone (390px) and desktop (1280px) widths.
 * Pass a saved outbox .html file to screenshot that instead: npm run email:render -- data/outbox/<file>.html
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { ownerReport } from '@storecanary/scanner/view';
import { config, OPERATOR, REPO_ROOT } from '../lib/config';
import { loadExampleReport } from '../lib/example';
import { reportEmail, waitlistConfirmEmail } from '../lib/email/templates';

const outDir = path.join(REPO_ROOT, 'reports', 'email-preview');
mkdirSync(outDir, { recursive: true });
const ctx = { operator: OPERATOR.name, baseUrl: config.publicBaseUrl };

const pages: { name: string; html: string }[] = [];
const given = process.argv[2];
if (given) {
  pages.push({ name: path.basename(given, '.html'), html: readFileSync(path.resolve(given), 'utf8') });
} else {
  const r = ownerReport(await loadExampleReport(), { unlocked: true });
  pages.push({ name: 'report-email', html: reportEmail(r, { to: 'owner@mockthreads.example', scanId: 'example', leaveToken: 'preview-token-123' }, ctx).html });
  pages.push({ name: 'waitlist-confirm-email', html: waitlistConfirmEmail({ to: 'owner@mockthreads.example', host: r.host, leaveToken: 'preview-token-123' }, ctx).html });
}

const browser = await chromium.launch();
try {
  for (const p of pages) {
    const file = path.join(outDir, `${p.name}.html`);
    writeFileSync(file, p.html);
    for (const [label, width] of [['mobile', 390], ['desktop', 1280]] as const) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: label === 'mobile' ? 2 : 1 });
      await page.goto(`file://${file.replace(/\\/g, '/')}`);
      const shot = path.join(outDir, `${p.name}-${label}.png`);
      await page.screenshot({ path: shot, fullPage: true });
      await page.close();
      console.log(shot);
    }
  }
} finally {
  await browser.close();
}
