'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function EmailGate({ scanId, notice, button }: { scanId: string; notice: string; button: string }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/scans/${scanId}/email`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) }).catch(() => null);
    if (res?.ok) {
      router.refresh(); // the server now sends the full fix list
      return;
    }
    setError(res ? ((await res.json().catch(() => ({}))) as { message?: string }).message ?? 'Please try again.' : "We couldn't reach our server. Please try again.");
    setBusy(false);
  }

  return (
    <>
      <form onSubmit={submit} noValidate>
        <label className="field" htmlFor="lead-email" style={{ position: 'absolute', left: -9999 }}>
          Email address
        </label>
        <input id="lead-email" type="email" autoComplete="email" placeholder="you@yourstore.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={error ? true : undefined} required />
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Saving…' : button}
        </button>
      </form>
      {error && (
        <div role="alert" className="alert error">
          {error}
        </div>
      )}
      <p className="privacy">{notice}</p>
    </>
  );
}
