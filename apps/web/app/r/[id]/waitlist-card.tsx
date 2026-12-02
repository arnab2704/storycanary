'use client';

import { useState } from 'react';

type State = 'offer' | 'declining' | 'joined' | 'declined';

/** Monitoring waitlist (Phase 0 validation): would owners pay for daily checks? */
export function WaitlistCard({ scanId, offer, notice, answered }: { scanId: string; offer: string; notice: string; answered?: 'joined' | 'declined' }) {
  const [state, setState] = useState<State>(answered ?? 'offer');
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(body: Record<string, string>, next: State) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/scans/${scanId}/waitlist`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (res?.ok) return setState(next);
    setError(res ? ((await res.json().catch(() => ({}))) as { message?: string }).message ?? 'Please try again.' : "We couldn't reach our server. Please try again.");
  }

  if (state === 'joined') {
    return (
      <div className="waitlist done" role="status">
        <h3>You&apos;re on the early-access list</h3>
        <p>We&apos;ll email you when daily checks open. Nothing is charged until you say yes.</p>
      </div>
    );
  }
  if (state === 'declined') {
    return (
      <div className="waitlist done" role="status">
        <h3>Thanks for telling us</h3>
        <p>Your answer helps us decide what to build next.</p>
      </div>
    );
  }

  const errorBox = error && (
    <div role="alert" className="alert error">
      {error}
    </div>
  );

  if (state === 'declining') {
    return (
      <div className="waitlist">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void send({ choice: 'decline', reason }, 'declined');
          }}
        >
          <label className="field" htmlFor="waitlist-reason">
            What would make it worth it? <span className="optional">(optional)</span>
          </label>
          <textarea id="waitlist-reason" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: a lower price, checking more often, other shop platforms" />
          <div className="waitlist-actions">
            <button className="btn" type="submit" disabled={busy}>
              {busy ? 'Sending…' : 'Send'}
            </button>
            <button className="linkish" type="button" onClick={() => setState('offer')} disabled={busy}>
              Back
            </button>
          </div>
        </form>
        {errorBox}
      </div>
    );
  }

  return (
    <div className="waitlist">
      <h3>Want us to check this every day?</h3>
      <p>We&apos;ll alert you the moment customers can&apos;t buy.</p>
      <p className="offer">{offer}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send({ choice: 'join', email }, 'joined');
        }}
        noValidate
      >
        <label className="field" htmlFor="waitlist-email" style={{ position: 'absolute', left: -9999 }}>
          Email address for daily checks
        </label>
        <input id="waitlist-email" type="email" autoComplete="email" placeholder="you@yourstore.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={error ? true : undefined} />
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Join the list'}
        </button>
      </form>
      {errorBox}
      <p className="privacy">{notice}</p>
      <button className="linkish" type="button" onClick={() => setState('declining')}>
        Not for me
      </button>
    </div>
  );
}
