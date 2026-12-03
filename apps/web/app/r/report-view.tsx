import type { ReactNode } from 'react';
import { BLOCKED_NOTE, STATUS_LABEL, type OwnerReport } from '@storecanary/scanner/view';
import type { Finding } from '@storecanary/scanner/types';

const SEVERITY: Record<Finding['severity'], string> = { critical: 'Urgent', high: 'Important', medium: 'Worth fixing', low: 'Nice to fix' };

function FindingCard({ f }: { f: Finding }) {
  return (
    <article className={`finding ${f.severity}`}>
      <div className="sev">{SEVERITY[f.severity]}</div>
      <h3>{f.title}</h3>
      <p>{f.fix}</p>
      {f.evidence && <p className="ev">What we saw: {f.evidence}</p>}
    </article>
  );
}

/**
 * The owner's report, shared by real reports (/r/<id>) and the example (/example).
 * `gate` is shown under the top fix while the other fixes are locked; `emailBlock` after the fixes once nothing is
 * locked. `shots` is the address screenshots are served from.
 */
export function ReportView({ r, shots, gate, emailBlock }: { r: OwnerReport; shots: string; gate?: ReactNode; emailBlock?: ReactNode }) {
  const when = new Date(r.startedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  return (
    <>
      <header className="report-head">
        <div className={`score ${r.grade}`} role="img" aria-label={`Score ${r.score} out of 100`}>
          <div>
            {r.score}
            <small>/ 100</small>
          </div>
        </div>
        <div>
          <p className={`verdict ${r.grade}`}>{r.verdict}</p>
          <h1>{r.host}</h1>
          <div className="meta">
            Checked {when} UTC · {r.device === 'mobile' ? 'on a phone' : 'on a computer'} · took {Math.round(r.durationMs / 1000)}s
          </div>
        </div>
      </header>
      <p className="summary">{r.summary}</p>
      {r.blocked && (
        <div className="alert block">
          <strong>Partial result.</strong> {BLOCKED_NOTE}
        </div>
      )}

      <section className="block" aria-labelledby="fix">
        {r.totalFindings === 0 ? (
          <>
            <h2 id="fix">What to fix</h2>
            <div className="good-news">No issues found. A shopper got all the way to checkout without problems.</div>
          </>
        ) : r.lockedFindings > 0 ? (
          <>
            <h2 id="fix">The most important fix</h2>
            <FindingCard f={r.findings[0]} />
            {gate}
          </>
        ) : (
          <>
            <h2 id="fix">What to fix, most important first</h2>
            {r.findings.map((f) => (
              <FindingCard key={f.id} f={f} />
            ))}
          </>
        )}
      </section>

      {r.lockedFindings === 0 && emailBlock && (
        <section className="block" aria-label="Get this report by email">
          {emailBlock}
        </section>
      )}

      <section className="block" aria-labelledby="journey">
        <h2 id="journey">The shopping journey we tried</h2>
        <ol className="journey">
          {r.steps.map((s, i) => (
            <li key={s.name}>
              <div className="top">
                <span className="name">
                  <span className="num">{i + 1}</span>
                  {s.name}
                </span>
                <span className={`chip ${s.status}`}>{STATUS_LABEL[s.status]}</span>
              </div>
              {s.detail && <div className="detail">{s.detail}</div>}
              {s.screenshot && (
                <a href={`${shots}/${s.screenshot}`} target="_blank" rel="noopener">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`${shots}/${s.screenshot}`} alt={`What our test shopper saw at "${s.name}"`} loading="lazy" />
                </a>
              )}
            </li>
          ))}
        </ol>
      </section>

      {r.checkGroups.length > 0 && (
        <section className="block" aria-labelledby="other">
          <h2 id="other">Other checks</h2>
          {r.checkGroups.map((g) => (
            <div className="checks" key={g.title}>
              <h3>{g.title}</h3>
              {g.checks.map((c) => (
                <div className="row" key={c.id}>
                  <div>
                    {c.label}
                    {c.detail && <div className="detail">{c.detail}</div>}
                  </div>
                  <span className={`chip ${c.status}`}>{STATUS_LABEL[c.status]}</span>
                </div>
              ))}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
