import { SUMMARY_MAX_SENTENCES, SUMMARY_MAX_WORDS } from './summary.js';
import type { ScanResult, StepResult } from '../types.js';
import { andList, deviceLabel } from '../devices.js';
import { BLOCKED_NOTE, CHECK_GROUPS, ownerEvidence, reportVerdict, SAFETY_FOOTER, STATUS_LABEL as BADGE } from './view.js';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);


export function renderHtml(r: ScanResult): string {
  const { label: verdict, tone: grade } = reportVerdict(r);
  const host = new URL(r.storeUrl).host;
  const findings = r.findings
    .map(
      (f) => `<li class="finding ${f.severity}">
  <div class="sev">${esc(f.severity)}</div>
  <div><h3>${esc(f.title)}</h3><p>${esc(f.fix)}</p>${ownerEvidence(f) ? `<p class="ev">What we saw: ${esc(ownerEvidence(f))}</p>` : ''}</div>
</li>`,
    )
    .join('\n');
  const stepList = (list: StepResult[]) => list
    .map(
      (s, i) => `<li class="step ${s.status}">
  <span class="n">${i + 1}</span>
  <div class="body"><strong>${esc(s.name)}</strong> <span class="badge ${s.status}">${BADGE[s.status]}</span>
  <div class="detail">${esc(s.detail ?? '')}${s.durationMs ? ` · ${(s.durationMs / 1000).toFixed(1)}s` : ''}</div></div>
  ${s.screenshot ? `<a href="${esc(s.screenshot)}" target="_blank"><img src="${esc(s.screenshot)}" alt="Screenshot of ${esc(s.name)}" loading="lazy"></a>` : ''}
</li>`,
    )
    .join('\n');
  // One journey per device when several were checked; the findings above already combine them.
  const steps = r.devices
    ? r.devices.map((d) => `<h3>${esc(deviceLabel(d.device))}</h3><ul>${stepList(d.steps)}</ul>`).join('\n')
    : `<ul>${stepList(r.steps)}</ul>`;
  const devicesChecked = andList((r.devices?.map((d) => d.device) ?? [r.device]).map(deviceLabel));
  const checks = CHECK_GROUPS
    .map(({ category, title }) => {
      const rows = r.checks.filter((c) => c.category === category);
      if (!rows.length) return '';
      return `<h3>${title}</h3><table>${rows
        .map((c) => `<tr><td><span class="badge ${c.status}">${BADGE[c.status]}</span></td><td>${esc(c.label)}${c.detail ? `<div class="detail">${esc(c.detail)}</div>` : ''}</td></tr>`)
        .join('')}</table>`;
    })
    .join('');

  const technical = renderTechnical(r);

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Store health report · ${esc(host)}</title>
<style>
:root{--ink:#1c1f24;--quiet:#5d6470;--line:#e3e6ea;--good:#1f7a4d;--ok:#a66300;--bad:#b42318;--block:#5a4fcf;--bg:#fafbfc}
*{box-sizing:border-box}body{margin:0;font:15px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:860px;margin:0 auto;padding:32px 20px 64px}
header{display:flex;gap:24px;align-items:center;border-bottom:1px solid var(--line);padding-bottom:24px}
.score{flex:none;width:112px;height:112px;border-radius:50%;display:grid;place-items:center;font-size:40px;font-weight:700;border:6px solid}
.score.good{color:var(--good);border-color:var(--good)}.score.ok{color:var(--ok);border-color:var(--ok)}.score.bad{color:var(--bad);border-color:var(--bad)}
.verdict{display:inline-block;margin:0 0 6px;padding:2px 10px;border-radius:999px;font-weight:700;font-size:14px;border:1px solid}.verdict.good{color:var(--good)}.verdict.ok{color:var(--ok)}.verdict.bad{color:var(--bad)}
h1{font-size:22px;margin:0 0 4px}h2{font-size:18px;margin:36px 0 12px}h3{font-size:15px;margin:0 0 4px}
.meta,.detail,.ev{color:var(--quiet);font-size:13px}.summary{font-size:16px;margin:8px 0 0}
.partial{background:#efedfd;border:1px solid #cfc9f6;padding:10px 14px;border-radius:8px;margin-top:16px}
ul{list-style:none;padding:0;margin:0}
.finding{display:grid;grid-template-columns:84px 1fr;gap:12px;padding:14px 0;border-bottom:1px solid var(--line)}
.finding p{margin:2px 0}.sev{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;padding-top:2px}
.critical .sev{color:var(--bad)}.high .sev{color:#c4320a}.medium .sev{color:var(--ok)}.low .sev{color:var(--quiet)}
.step{display:grid;grid-template-columns:28px 1fr 160px;gap:12px;align-items:start;padding:12px 0;border-bottom:1px solid var(--line)}
.step .n{width:24px;height:24px;border-radius:50%;background:var(--line);display:grid;place-items:center;font-size:12px;font-weight:700}
.step img{width:160px;height:110px;object-fit:cover;object-position:top;border:1px solid var(--line);border-radius:6px;display:block}
.badge{display:inline-block;font-size:12px;font-weight:600;padding:1px 8px;border-radius:999px;border:1px solid}
.badge.pass{color:var(--good)}.badge.fail{color:var(--bad)}.badge.blocked{color:var(--block)}.badge.skipped{color:var(--quiet)}
table{width:100%;border-collapse:collapse;margin-bottom:20px}td{padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}td:first-child{width:110px}
footer{margin-top:40px;color:var(--quiet);font-size:12px}
details.tech{margin-top:40px;border:1px dashed var(--line);border-radius:8px;padding:10px 14px;background:#fff;font-size:13px}
details.tech summary{cursor:pointer;font-weight:600;color:var(--quiet)}
details.tech h3{margin:16px 0 6px;font-size:13px}details.tech .who{color:var(--quiet);margin:8px 0 0}
details.tech table{font-size:12px}details.tech th{text-align:left;font-weight:600;padding:6px;border-bottom:1px solid var(--line)}
details.tech td:first-child{width:auto}details.tech code{font:12px/1.4 ui-monospace,SFMono-Regular,Consolas,monospace;word-break:break-all}
.q-stable{color:var(--good)}.q-positional{color:var(--ok)}
@media(max-width:600px){header{flex-direction:column;align-items:flex-start}.step{grid-template-columns:28px 1fr}.step a{grid-column:2}.step img{width:100%;height:160px}}
</style></head><body><main>
<header>
  <div class="score ${grade}" aria-label="Score ${r.score} out of 100: ${esc(verdict)}">${r.score}</div>
  <div><p class="verdict ${grade}">${esc(verdict)}</p><h1>Store health report: ${esc(host)}</h1>
  <div class="meta">${esc(new Date(r.startedAt).toUTCString())} · ${esc(devicesChecked)} ·${(r.durationMs / 1000).toFixed(0)}s · platform: ${r.platform}</div>
  <p class="summary">${esc(r.summary)}</p></div>
</header>
${r.blocked ? `<div class="partial"><strong>Partial result.</strong> ${esc(BLOCKED_NOTE)}</div>` : ''}
<h2>What to fix, most important first</h2>
${r.findings.length ? `<ul>${findings}</ul>` : '<p>No issues found.</p>'}
<h2>The shopping journey we tried</h2>
${steps}
<h2>Other checks</h2>
${checks}
${technical}
<footer>${SAFETY_FOOTER}</footer>
</main></body></html>
`;
}

/**
 * Developer-only details, collapsed at the bottom of the report: the technical detail behind steps, checks and findings, internal step notes, the --ai-nav log and
 * Claude usage. Left out entirely when there is nothing to show. Nothing in here is written for store owners.
 */
function renderTechnical(r: ScanResult): string {
  const notes = r.steps.filter((s) => s.internalNote);
  const log = r.aiNavigation ?? [];
  const refused = r.blockedRequests ?? [];
  const tech = [
    ...(r.devices ?? [{ device: '', steps: r.steps }]).flatMap((d) =>
      d.steps.filter((s) => s.technical).map((s) => [`Step: ${s.name}${d.device ? ` (${d.device})` : ''}`, s.technical!]),
    ),
    ...r.checks.filter((c) => c.technical).map((c) => [`Check: ${c.id}`, c.technical!]),
    ...r.findings.filter((f) => f.technical).map((f) => [`Finding: ${f.id}`, f.technical!]),
  ];
  if (!notes.length && !log.length && !r.usage?.calls && !refused.length && !tech.length) return '';
  const decision = (d: unknown) => {
    if (d && typeof d === 'object' && 'action' in d && 'target' in d) {
      const x = d as { action: string; target: string; reason?: string };
      return `${esc(x.action)} <code>${esc(x.target)}</code>${x.reason ? `<div class="detail">${esc(x.reason)}</div>` : ''}`;
    }
    return d === undefined ? '–' : `<code>${esc(typeof d === 'string' ? d : JSON.stringify(d))}</code>`;
  };
  const rows = log
    .map(
      (e) => `<tr><td>${e.call ?? '–'}</td><td>${esc(e.step)}<div class="detail">${esc(e.goal)}</div></td><td>${esc(e.outcome)}${e.reason ? `<div class="detail">${esc(e.reason)}</div>` : ''}${e.error ? `<div class="detail">${esc(e.error)}</div>` : ''}</td>
<td>${decision(e.decision)}</td>
<td>${e.suggestedSelector ? `<code>${esc(e.suggestedSelector)}</code> <span class="q-${esc(e.suggestedSelectorQuality ?? '')}">${esc(e.suggestedSelectorQuality ?? '')}</span>` : '–'}</td>
<td>${e.inputTokens ?? 0} / ${e.outputTokens ?? 0}</td><td>${(e.durationMs / 1000).toFixed(1)}s</td></tr>`,
    )
    .join('\n');
  return `<details class="tech" id="technical-details">
<summary>Technical details (for your developer)</summary>
<p class="who">For whoever maintains the store's theme or this scanner. It is the raw detail behind the findings above.</p>
${tech.length ? `<h3>What we measured</h3><ul>${tech.map(([k, v]) => `<li><strong>${esc(k)}:</strong> <code>${esc(v)}</code></li>`).join('')}</ul>` : ''}
${notes.length ? `<h3>Internal notes</h3><ul>${notes.map((s) => `<li><strong>${esc(s.name)}:</strong> ${esc(s.internalNote)}</li>`).join('')}</ul>` : ''}
${log.length ? `<h3>AI navigation log</h3><table><tr><th>Call</th><th>Step / goal</th><th>Outcome</th><th>Decision</th><th>Suggested selector</th><th>Tokens in / out</th><th>Time</th></tr>${rows}</table>` : ''}
${r.usage?.calls ? `<h3>Claude usage</h3><p>${r.usage.calls} call${r.usage.calls === 1 ? '' : 's'}, ${(r.usage.inputTokens + r.usage.outputTokens).toLocaleString('en-GB')} tokens (${r.usage.inputTokens.toLocaleString('en-GB')} in, ${r.usage.outputTokens.toLocaleString('en-GB')} out)${r.aiNavigation?.length ? '' : ' (summary only)'}${r.summarySource === 'template' && r.summaryFallbackReason ? `. Summary written by the template: ${esc(r.summaryFallbackReason)}` : ''}</p>` : ''}
${refused.length ? `<h3>Requests not made (private or internal addresses)</h3><ul>${refused.map((b) => `<li><code>${esc(b.url)}</code> (${esc(b.reason)})</li>`).join('')}</ul>` : ''}
${r.summaryRejected ? `<p>Claude's summary was not used (${esc(r.summaryFallbackReason)}): it had ${r.summaryRejected.words} words and ${r.summaryRejected.sentences} sentences (limits: ${SUMMARY_MAX_WORDS} words, ${SUMMARY_MAX_SENTENCES} sentences).</p>` : ''}
</details>`;
}
