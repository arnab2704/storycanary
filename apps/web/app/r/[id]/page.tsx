import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { BLOCKED_NOTE, ownerReport, STATUS_LABEL } from '@storecanary/scanner/view';
import type { Finding } from '@storecanary/scanner/types';
import { PRIVACY_NOTICE, WAITLIST_NOTICE, WAITLIST_OFFER } from '@/lib/config';
import { loadReport } from '@/lib/report';
import { services, unlockCookie, waitlistCookie } from '@/lib/server';
import { EmailGate } from './email-gate';
import { WaitlistCard } from './waitlist-card';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your store report · StoreCanary', robots: { index: false } };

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

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rec = services().store.get(id);
  if (!rec) notFound();
  if (rec.status !== 'done') redirect(`/scan/${id}`);
  const result = await loadReport(id);
  if (!result) notFound();

  const jar = await cookies();
  const token = jar.get(unlockCookie(id))?.value;
  const answer = jar.get(waitlistCookie(id))?.value;
  const answered = answer === 'joined' || answer === 'declined' ? answer : undefined;
  // Built on the server: when locked, the other findings are never sent to the browser at all.
  const unlocked = services().scans.unlocked(id, token);
  const r = ownerReport(result, { unlocked });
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
            <div className="gate">
              <div className="ghost" aria-hidden="true">
                <div className="line" style={{ width: '40%' }} />
                <div className="line" style={{ width: '90%' }} />
                <div className="line" style={{ width: '75%' }} />
              </div>
              <h3>
                {r.lockedFindings} more {r.lockedFindings === 1 ? 'fix' : 'fixes'} in your full report
              </h3>
              <p style={{ margin: 0 }}>Enter your email to see every fix, most important first.</p>
              <EmailGate scanId={id} notice={PRIVACY_NOTICE} button="Show all fixes" />
            </div>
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

      <section className="block" aria-label="Daily checks">
        <WaitlistCard scanId={id} offer={WAITLIST_OFFER} notice={WAITLIST_NOTICE} answered={answered} />
      </section>

      {r.lockedFindings === 0 && (
        <section className="block" aria-label="Get this report by email">
          {unlocked ? (
            <div className="good-news">Thanks, we&apos;ve saved your email address.</div>
          ) : (
            <div className="gate">
              <h3>Get this report by email</h3>
              <p style={{ margin: 0 }}>Keep a copy, or forward it to whoever looks after your store.</p>
              <EmailGate scanId={id} notice={PRIVACY_NOTICE} button="Email me this report" />
            </div>
          )}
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
                <a href={`/r/${id}/shots/${s.screenshot}`} target="_blank" rel="noopener">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/r/${id}/shots/${s.screenshot}`} alt={`What our test shopper saw at "${s.name}"`} loading="lazy" />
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
