'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * The report's one email form: email address, "Email me this report", and an unticked daily-checks box
 * (the monitoring waitlist). "Not for me" sits under the box and asks what would make it worth it.
 */
export function EmailForm({ scanId, notice, offer, declined }: { scanId: string; notice: string; offer: string; declined: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [daily, setDaily] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [saidNo, setSaidNo] = useState(declined);

  async function post(path: string, body: unknown): Promise<boolean> {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/scans/${scanId}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (res?.ok) return true;
    setError(res ? ((await res.json().catch(() => ({}))) as { message?: string }).message ?? 'Please try again.' : "We couldn't reach our server. Please try again.");
    return false;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (await post('email', { email, daily })) router.refresh(); // the server now sends the full report
  }

  async function decline(e: React.FormEvent) {
    e.preventDefault();
    if (await post('waitlist', { reason })) {
      setAsking(false);
      setSaidNo(true);
      setDaily(false);
    }
  }

  return (
    <>
      <form onSubmit={submit} noValidate className="email-form">
        <label className="field" htmlFor="lead-email" style={{ position: 'absolute', left: -9999 }}>
          Email address
        </label>
        <input id="lead-email" type="email" autoComplete="email" placeholder="you@yourstore.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={error ? true : undefined} required />
        {!saidNo && (
          <label className="daily">
            <input type="checkbox" checked={daily} onChange={(e) => setDaily(e.target.checked)} />
            <span>{offer}</span>
          </label>
        )}
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Email me this report'}
        </button>
      </form>

      {saidNo ? (
        <p className="hint">Thanks for telling us. It helps us decide what to build next.</p>
      ) : asking ? (
        <form onSubmit={decline} className="not-for-me">
          <label className="field" htmlFor="waitlist-reason">
            What would make it worth it? <span className="optional">(optional)</span>
          </label>
          <textarea id="waitlist-reason" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: a lower price, checking more often, other shop platforms" />
          <div className="actions">
            <button className="btn secondary" type="submit" disabled={busy}>
              {busy ? 'Sending…' : 'Send'}
            </button>
            <button className="linkish" type="button" onClick={() => setAsking(false)} disabled={busy}>
              Back
            </button>
          </div>
        </form>
      ) : (
        <button className="linkish" type="button" onClick={() => setAsking(true)}>
          Not for me
        </button>
      )}

      {error && (
        <div role="alert" className="alert error">
          {error}
        </div>
      )}
      <p className="privacy">{notice}</p>
    </>
  );
}
