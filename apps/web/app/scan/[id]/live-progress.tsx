'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { STATUS_LABEL } from '@storecanary/scanner/view';
import { JOURNEY_STEPS } from '@storecanary/scanner/worker-protocol';
import { DEVICES } from '@storecanary/scanner/devices';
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
  if (done >= JOURNEY_STEPS.length * Math.max(1, s.devices.length) - 2 && (s.etaSeconds ?? 45) <= 10) return 'Almost done…';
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
  const runningStep = s.status === 'running' ? s.steps.find((p) => p.status === 'running') : undefined;
  const running = runningStep ? `${runningStep.device ?? ''}|${runningStep.step}` : undefined;
  const [since, setSince] = useState<{ step: string; t: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return setSince(null);
    setSince((prev) => (prev?.step === running ? prev : { step: running, t: Date.now() }));
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, [running]);

  // Progress from before device profiles has no device: it belongs to the first device.
  const devices = s.devices.length ? s.devices : [{ id: 'mobile-chrome' as const, label: DEVICES['mobile-chrome'].label }];
  const key = (device: string | undefined, step: string) => `${device ?? devices[0].id}|${step}`;
  const byKey = new Map(s.steps.map((p) => [key(p.device, p.step), p]));
  const total = JOURNEY_STEPS.length * devices.length;
  const finished = s.steps.filter((p) => p.status !== 'running' && (JOURNEY_STEPS as readonly string[]).includes(p.step)).length;
  const remaining = Math.max(1, total - finished);
  const pct = progressPercent({
    finished,
    total,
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
        aria-valuemax={total}
        aria-valuenow={s.status === 'done' ? total : finished}
        aria-valuetext={s.status === 'done' ? 'All steps checked' : `${finished} of ${total} steps checked`}
      >
        <span style={{ width: `${pct.toFixed(1)}%` }} />
      </div>
      {devices.length > 1 && <p className="hint devices-line">We check on {devices.map((d) => DEVICES[d.id].phrase).join(', then on ')}.</p>}
      <ol className="steps" aria-label="Shopping journey">
        {JOURNEY_STEPS.map((name, i) => {
          const results = devices.map((d) => ({ device: d, p: byKey.get(key(d.id, name)) }));
          // Show what went wrong if anything did, otherwise the first result, otherwise what the step is for.
          const shown = results.find((r) => r.p && r.p.status !== 'running' && r.p.status !== 'pass' && r.p.detail) ?? results.find((r) => r.p && r.p.status !== 'running' && r.p.detail);
          return (
            <li key={name}>
              <span className="num">{i + 1}</span>
              <div>
                <div className="name">{name}</div>
                <div className="detail">{shown?.p?.detail ?? ABOUT[name]}</div>
              </div>
              <span className="chips">
                {results.map(({ device, p }) => {
                  const state = p?.status ?? 'waiting';
                  return (
                    <span key={device.id} className={`chip ${state}`} data-device={device.id}>
                      {devices.length > 1 && <span className="device">{device.label}: </span>}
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
                  );
                })}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="hint">You can keep this page open. Your report opens by itself when the check is done.</p>
    </section>
  );
}
