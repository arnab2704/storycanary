'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { STATUS_LABEL } from '@storecanary/scanner/view';
import { JOURNEY_STEPS } from '@storecanary/scanner/worker-protocol';
import { progressPercent } from '@/lib/progress';
import type { ScanStatusView } from '@/lib/scans';

/** What each step means, for an owner watching it run. */
const ABOUT: Record<string, string> = {
  'Home page': 'Opening your store',
  'Find a product': 'Looking for something to buy',
  Search: 'Trying your search box',
  'Product page': 'Checking the price and Add to cart button',
  'Add to cart': 'Adding it to the cart',
  Cart: 'Opening the cart',
  Checkout: 'Reaching checkout (we stop here)',
};

const ordinal = (n: number) => (n === 1 ? 'next' : `number ${n}`);

function eta(s: ScanStatusView): string {
  if (s.queuePosition && s.queuePosition > 0) {
    return `Two checks are running right now. You're ${ordinal(s.queuePosition)} in line, about ${Math.max(1, Math.round((s.etaSeconds ?? 60) / 60))} minute${(s.etaSeconds ?? 60) >= 90 ? 's' : ''} in total.`;
  }
  const done = s.steps.filter((p) => p.status !== 'running').length;
  // Only say "almost done" near the end of the journey, however short recent scans were.
  if (done >= 5 && (s.etaSeconds ?? 45) <= 10) return 'Almost done…';
  const secs = Math.max(10, s.etaSeconds ?? 45);
  return secs < 60 ? `About ${Math.round(secs / 5) * 5} seconds left.` : `About ${Math.round(secs / 60)} minute${secs >= 90 ? 's' : ''} left.`;
}

export function LiveProgress({ initial }: { initial: ScanStatusView }) {
  const router = useRouter();
  const [s, setS] = useState(initial);

  useEffect(() => {
    let stop = false;
    let poll: ReturnType<typeof setInterval> | undefined;
    const es = new EventSource(`/api/scans/${initial.id}/events`);
    es.onmessage = (m) => setS(JSON.parse(m.data) as ScanStatusView);
    es.onerror = () => {
      // Server-Sent Events not getting through (a proxy, a flaky connection): fall back to polling.
      es.close();
      if (stop || poll) return;
      poll = setInterval(async () => {
        const res = await fetch(`/api/scans/${initial.id}`, { cache: 'no-store' }).catch(() => null);
        if (res?.ok) setS((await res.json()) as ScanStatusView);
      }, 2000);
    };
    return () => {
      stop = true;
      es.close();
      if (poll) clearInterval(poll);
    };
  }, [initial.id]);

  useEffect(() => {
    if (s.status !== 'done') return;
    const t = setTimeout(() => router.replace(`/r/${s.id}`), 900);
    return () => clearTimeout(t);
  }, [s.status, s.id, router]);

  // When the running step started (as seen by this page), and a clock that ticks while it runs.
  const running = s.status === 'running' ? s.steps.find((p) => p.status === 'running')?.step : undefined;
  const [since, setSince] = useState<{ step: string; t: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return setSince(null);
    setSince((prev) => (prev?.step === running ? prev : { step: running, t: Date.now() }));
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, [running]);

  const byName = new Map(s.steps.map((p) => [p.step, p]));
  const finished = s.steps.filter((p) => p.status !== 'running' && (JOURNEY_STEPS as readonly string[]).includes(p.step)).length;
  const remaining = Math.max(1, JOURNEY_STEPS.length - finished);
  const pct = progressPercent({
    finished,
    total: JOURNEY_STEPS.length,
    runningMs: running && since?.step === running ? now - since.t : undefined,
    expectedStepMs: ((s.etaSeconds ?? 45) * 1000) / remaining,
    done: s.status === 'done',
  });

  if (s.status === 'unsafe' || s.status === 'error') {
    return (
      <section className="progress-head">
        <h1>We couldn&apos;t check {s.host}</h1>
        <div role="alert" className={`alert ${s.status === 'unsafe' ? 'block' : 'error'}`}>
          {s.status === 'unsafe'
            ? (s.message ?? "We can't test this address.") + ' For safety, our test shopper only visits public online stores.'
            : s.message}
        </div>
        <p style={{ marginTop: 20 }}>
          <Link className="btn secondary" href="/" prefetch={false}>Check a different store</Link>
        </p>
      </section>
    );
  }

  return (
    <section>
      <div className="progress-head">
        <h1>{s.status === 'done' ? `Your report for ${s.host} is ready` : `Checking ${s.host}`}</h1>
        <p className="eta" aria-live="polite">
          {s.status === 'done' ? 'Opening your report…' : s.status === 'queued' && !s.queuePosition ? 'Starting…' : eta(s)}
        </p>
      </div>
      <div
        className="bar"
        role="progressbar"
        aria-label="Progress"
        aria-valuemin={0}
        aria-valuemax={JOURNEY_STEPS.length}
        aria-valuenow={s.status === 'done' ? JOURNEY_STEPS.length : finished}
        aria-valuetext={s.status === 'done' ? 'All steps checked' : `${finished} of ${JOURNEY_STEPS.length} steps checked`}
      >
        <span style={{ width: `${pct.toFixed(1)}%` }} />
      </div>
      <ol className="steps" aria-label="Shopping journey">
        {JOURNEY_STEPS.map((name, i) => {
          const p = byName.get(name);
          const state = p?.status ?? 'waiting';
          return (
            <li key={name}>
              <span className="num">{i + 1}</span>
              <div>
                <div className="name">{name}</div>
                <div className="detail">{p && p.status !== 'running' && p.detail ? p.detail : ABOUT[name]}</div>
              </div>
              <span className={`chip ${state}`}>
                {state === 'running' ? (
                  <>
                    <span className="dot" aria-hidden="true" />
                    Checking
                  </>
                ) : state === 'waiting' ? (
                  'Waiting'
                ) : (
                  STATUS_LABEL[state]
                )}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="hint">You can keep this page open. Your report opens by itself when the check is done.</p>
    </section>
  );
}
