/**
 * The emails' words and layout, as HTML and plain text. Pure: no sending, no database.
 * HTML is table-based with inline styles so it reads the same in Gmail, Outlook and phone mail apps.
 * No tracking pixels and no images except an optional logo. Every value from a report is escaped.
 */
import { BLOCKED_NOTE, ownerEvidence, SAFETY_FOOTER, type OwnerReport } from '@storecanary/scanner/view';
import type { Finding } from '@storecanary/scanner/types';
import type { OutgoingEmail } from './types';

export const DAILY_CHECKS_LINE = 'Want daily checks? Reply to this email or join the list on your report.';
export const WAITLIST_CONFIRM_SUBJECT = "You're on the early-access list for daily checks";

export interface EmailContext {
  /** Who sends it ([Operator] until configured). */
  operator: string;
  /** e.g. https://storecanary.example: links are built from it. */
  baseUrl: string;
  logoUrl?: string;
}

const SEVERITY: Record<Finding['severity'], string> = { critical: 'Urgent', high: 'Important', medium: 'Worth fixing', low: 'Nice to fix' };
const TONE = {
  good: { fg: '#1f7a4d', bg: '#ecf6f0' },
  ok: { fg: '#a66300', bg: '#fdf5e8' },
  bad: { fg: '#b42318', bg: '#fdf0ef' },
} as const;
const INK = '#1c1f24';
const QUIET = '#5d6470';
const LINE = '#e3e6ea';
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const siteHost = (ctx: EmailContext) => new URL(ctx.baseUrl).host;
export const reportUrl = (ctx: EmailContext, scanId: string) => `${ctx.baseUrl}/r/${encodeURIComponent(scanId)}`;
export const privacyUrl = (ctx: EmailContext) => `${ctx.baseUrl}/privacy`;
/** The leave page: opening it changes nothing; its buttons do ("Leave the list", "Stop all emails"). */
export const leaveUrl = (ctx: EmailContext, token: string) => `${ctx.baseUrl}/leave/${encodeURIComponent(token)}`;
/** Where mail apps' own "Unsubscribe" button POSTs (RFC 8058). A GET there only shows the leave page. */
export const unsubscribeUrl = (ctx: EmailContext, token: string) => `${ctx.baseUrl}/api/leave/${encodeURIComponent(token)}`;

/** One-click leave for mail apps (RFC 8058): List-Unsubscribe plus List-Unsubscribe-Post, handled by a POST. */
const listUnsubscribe = (ctx: EmailContext, token: string) => ({
  'List-Unsubscribe': `<${unsubscribeUrl(ctx, token)}>`,
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
});

export const LIST_SECTION_TITLE = "You're on the early-access list for daily checks";
const LIST_SECTION_TEXT = "We'll email you when daily checks are ready, with the price before anything starts. Nothing is charged and nothing runs until you say yes.";

function layout(ctx: EmailContext, opts: { title: string; preheader: string; body: string; footer: string }): string {
  const logo = ctx.logoUrl
    ? `<tr><td style="padding:0 0 16px"><img src="${esc(ctx.logoUrl)}" alt="StoreCanary" width="140" style="display:block;border:0;height:auto;max-width:140px"></td></tr>`
    : `<tr><td style="padding:0 0 16px;font-size:16px;font-weight:700;color:${INK}">StoreCanary</td></tr>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${esc(opts.title)}</title>
<style>
  @media (max-width: 620px) { .card { padding: 20px 16px !important; } .outer { padding: 12px 8px !important; } .score { font-size: 36px !important; } }
  a { color: #2457c5; }
</style>
</head>
<body style="margin:0;padding:0;background:#fafbfc;font-family:${FONT};color:${INK}">
<div style="display:none;max-height:0;overflow:hidden">${esc(opts.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fafbfc">
<tr><td class="outer" align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
${logo}
<tr><td class="card" style="background:#ffffff;border:1px solid ${LINE};border-radius:12px;padding:28px 28px;font-size:16px;line-height:1.5">
${opts.body}
</td></tr>
<tr><td style="padding:16px 4px;font-size:13px;line-height:1.5;color:${QUIET}">
${opts.footer}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

const button = (href: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0"><tr><td style="border-radius:8px;background:${INK}"><a href="${esc(href)}" style="display:inline-block;padding:12px 22px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px">${esc(label)}</a></td></tr></table>`;

function finding(f: Finding): string {
  const tone = f.severity === 'critical' ? TONE.bad : f.severity === 'high' ? TONE.ok : { fg: QUIET, bg: '#f1f3f5' };
  const saw = ownerEvidence(f);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px;border:1px solid ${LINE};border-left:4px solid ${tone.fg};border-radius:8px">
<tr><td style="padding:14px 16px">
<div style="display:inline-block;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:${tone.fg};background:${tone.bg};padding:2px 8px;border-radius:999px">${SEVERITY[f.severity]}</div>
<div style="margin:8px 0 6px;font-size:17px;font-weight:700;line-height:1.35">${esc(f.title)}</div>
${saw ? `<div style="margin:0 0 6px;color:${QUIET}"><strong style="color:${INK}">What we saw:</strong> ${esc(saw)}</div>` : ''}
<div><strong>How to fix it:</strong> ${esc(f.fix)}</div>
</td></tr></table>`;
}

/**
 * The report email: everything in the report (it unlocks all findings), and a button to the full report.
 * With `listToken` (the address is on the daily-checks list) it also confirms the list, with a leave link,
 * so ticking the box means one email, not two.
 */
export function reportEmail(r: OwnerReport, input: { to: string; scanId: string; listToken?: string }, ctx: EmailContext): OutgoingEmail {
  const subject = `Your store check: ${r.score}/100 — ${r.host}`;
  const tone = TONE[r.grade];
  const url = reportUrl(ctx, input.scanId);
  const findingsHtml = r.findings.length
    ? `<h2 style="margin:28px 0 12px;font-size:19px">What to fix, most important first (${r.findings.length})</h2>${r.findings.map(finding).join('\n')}`
    : `<p style="margin:24px 0 0">We didn't find anything to fix. Nice work.</p>`;
  const leave = input.listToken ? leaveUrl(ctx, input.listToken) : undefined;
  const listHtml = leave
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0;background:#f4f6f8;border-radius:8px"><tr><td style="padding:14px 16px">
<div style="font-weight:700;margin:0 0 4px">${esc(LIST_SECTION_TITLE)}</div>
<div style="margin:0 0 4px">${esc(LIST_SECTION_TEXT)}</div>
<div>Reply STOP or <a href="${esc(leave)}">click here to leave</a>.</div>
</td></tr></table>`
    : `<p style="margin:0">${esc(DAILY_CHECKS_LINE)}</p>`;
  const why = `Sent by ${ctx.operator} because you asked us to email you this report about ${r.host} on ${siteHost(ctx)}.`;
  const whyMore = leave ? " You're also on the early-access list for daily checks." : " You won't get other emails unless you join the list for daily checks.";

  const html = layout(ctx, {
    title: subject,
    preheader: `${r.verdict}. ${r.findings.length ? `${r.findings.length} thing${r.findings.length === 1 ? '' : 's'} to look at.` : 'Nothing to fix.'}`,
    body: `<p style="margin:0 0 4px;color:${QUIET}">Your store check for <strong style="color:${INK}">${esc(r.host)}</strong></p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 16px"><tr>
<td class="score" style="font-size:44px;font-weight:800;line-height:1;color:${tone.fg};padding-right:14px;white-space:nowrap">${r.score}<span style="font-size:18px;font-weight:600;color:${QUIET}">/100</span></td>
<td><span style="display:inline-block;padding:3px 12px;border-radius:999px;font-size:15px;font-weight:700;color:${tone.fg};background:${tone.bg}">${esc(r.verdict)}</span></td>
</tr></table>
<p style="margin:0 0 12px">${esc(r.summary)}</p>
<p style="margin:0;color:${QUIET};font-size:14px">${esc(r.checkedOn)}</p>
${r.blocked ? `<p style="margin:16px 0 0;padding:12px 14px;background:#efedfd;border-radius:8px;color:#3d348f">${esc(BLOCKED_NOTE)}</p>` : ''}
${findingsHtml}
${button(url, 'See your full report')}
${listHtml}`,
    footer: `<p style="margin:0 0 8px">${esc(why + whyMore)}</p>
<p style="margin:0 0 8px">${esc(SAFETY_FOOTER)}</p>
<p style="margin:0">${leave ? `<a href="${esc(leave)}" style="color:${QUIET}">Leave the list or stop all emails</a> · ` : ''}<a href="${esc(privacyUrl(ctx))}" style="color:${QUIET}">Privacy policy</a></p>`,
  });

  const text = [
    `Your store check for ${r.host}`,
    '',
    `Score: ${r.score}/100 — ${r.verdict}`,
    '',
    r.summary,
    '',
    r.checkedOn,
    ...(r.blocked ? ['', BLOCKED_NOTE] : []),
    '',
    ...(r.findings.length
      ? [
          `WHAT TO FIX, MOST IMPORTANT FIRST (${r.findings.length})`,
          '',
          ...r.findings.flatMap((f, i) => {
            const saw = ownerEvidence(f);
            return [`${i + 1}. [${SEVERITY[f.severity]}] ${f.title}`, ...(saw ? [`   What we saw: ${saw}`] : []), `   How to fix it: ${f.fix}`, ''];
          }),
        ]
      : ["We didn't find anything to fix. Nice work.", '']),
    `See your full report: ${url}`,
    '',
    ...(leave ? [`${LIST_SECTION_TITLE.toUpperCase()}`, LIST_SECTION_TEXT, `Reply STOP or click here to leave: ${leave}`] : [DAILY_CHECKS_LINE]),
    '',
    '--',
    why + whyMore,
    SAFETY_FOOTER,
    ...(leave ? [`Leave the list or stop all emails: ${leave}`] : []),
    `Privacy policy: ${privacyUrl(ctx)}`,
    '',
  ].join('\n');

  return { kind: 'report', to: input.to, subject, html, text, ...(input.listToken ? { headers: listUnsubscribe(ctx, input.listToken) } : {}) };
}

/**
 * The separate list confirmation, only for someone who joins without a report email going out
 * (normally the confirmation is part of the report email).
 */
export function waitlistConfirmEmail(input: { to: string; host: string; leaveToken: string }, ctx: EmailContext): OutgoingEmail {
  const leave = leaveUrl(ctx, input.leaveToken);
  const html = layout(ctx, {
    title: WAITLIST_CONFIRM_SUBJECT,
    preheader: 'Reply STOP or use the link inside to leave.',
    body: `<h1 style="margin:0 0 12px;font-size:22px">You're on the list</h1>
<p style="margin:0 0 12px">You're on the early-access list for daily checks. Reply STOP or <a href="${esc(leave)}">click here to leave</a>.</p>
<p style="margin:0">We'll email you when daily checks are ready for ${esc(input.host)}, with the price before anything starts. We won't charge you or check your store every day until you say yes.</p>`,
    footer: `<p style="margin:0 0 8px">Sent by ${esc(ctx.operator)} because you ticked "check my store every day" on your report on ${esc(siteHost(ctx))}.</p>
<p style="margin:0"><a href="${esc(leave)}" style="color:${QUIET}">Leave the list or stop all emails</a> · <a href="${esc(privacyUrl(ctx))}" style="color:${QUIET}">Privacy policy</a></p>`,
  });
  const text = [
    "You're on the list",
    '',
    `You're on the early-access list for daily checks. Reply STOP or click here to leave: ${leave}`,
    '',
    `We'll email you when daily checks are ready for ${input.host}, with the price before anything starts. We won't charge you or check your store every day until you say yes.`,
    '',
    '--',
    `Sent by ${ctx.operator} because you ticked "check my store every day" on your report on ${siteHost(ctx)}.`,
    `Leave the list or stop all emails: ${leave}`,
    `Privacy policy: ${privacyUrl(ctx)}`,
    '',
  ].join('\n');
  return { kind: 'waitlist-confirm', to: input.to, subject: WAITLIST_CONFIRM_SUBJECT, html, text, headers: listUnsubscribe(ctx, input.leaveToken) };
}
