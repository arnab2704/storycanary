'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

interface FormError {
  code: string;
  message: string;
  existingReportId?: string;
}

export function ScanForm({ consentText, consentMissing }: { consentText: string; consentMissing: string }) {
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!url.trim()) return setError({ code: 'invalid-url', message: "Please enter your store's web address, for example yourstore.com." });
    if (!consent) return setError({ code: 'consent', message: consentMissing });
    setBusy(true);
    try {
      const res = await fetch('/api/scans', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, consent }) });
      const data = await res.json();
      if (res.ok) return router.push(`/scan/${data.id}`);
      setError(data as FormError);
    } catch {
      setError({ code: 'network', message: "We couldn't reach our server. Please check your connection and try again." });
    }
    setBusy(false);
  }

  const urlError = error && (error.code === 'invalid-url' || error.code === 'unsafe');
  const kind = error?.code === 'domain-limit' || error?.code === 'ip-limit' ? 'limit' : 'error';

  return (
    <form className="scan-card" onSubmit={submit} noValidate>
      <label className="field" htmlFor="store-url">Your store&apos;s web address</label>
      <input
        id="store-url" name="url" type="text" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false}
        placeholder="yourstore.com" value={url} onChange={(e) => setUrl(e.target.value)}
        aria-invalid={urlError ? true : undefined} aria-describedby={error ? 'form-error' : undefined}
      />
      <label className="consent">
        <input type="checkbox" name="consent" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-invalid={error?.code === 'consent' ? true : undefined} />
        <span>
          {/* The wording ends with "Terms", which links to the terms (in a new tab, so the form is kept). */}
          {consentText.replace(/Terms$/, '')}
          <a href="/terms" target="_blank" rel="noopener">
            Terms
          </a>
        </span>
      </label>
      <button className="btn" type="submit" disabled={busy}>
        {busy ? 'Starting your check…' : 'Scan my store'}
      </button>
      <p className="hint">Free. No sign-up needed to start.</p>
      <p className="example-link">
        <Link href="/example" prefetch={false}>See an example report</Link>
      </p>
      {error && (
        <div id="form-error" role="alert" className={`alert ${kind}`}>
          {error.message}
          {error.existingReportId && (
            <>
              {' '}
              <Link href={`/r/${error.existingReportId}`} prefetch={false}>See the earlier report</Link>
            </>
          )}
        </div>
      )}
    </form>
  );
}
