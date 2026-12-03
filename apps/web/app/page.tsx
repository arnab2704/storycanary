import { Ban, Gauge, ShieldCheck, ShoppingCart, Sparkles } from 'lucide-react';
import { BRAND_NAME, CONSENT_MISSING, CONSENT_TEXT, FOUNDER } from '@/lib/config';
import { countView } from '@/lib/visits';
import { ScanForm } from './scan-form';

export const dynamic = 'force-dynamic'; // so each view can be counted (no cookies, no IP addresses)

/**
 * Neutral icons, not green ticks or red crosses: those mean real pass/fail results and appear only in reports.
 * 20px with a 1.75 stroke; decorative, so hidden from screen readers.
 */
const ICON = { size: 20, strokeWidth: 1.75, 'aria-hidden': true, className: 'icon' } as const;

const CHECKS = [
  { Icon: ShoppingCart, text: 'A shopper can find a product, add it to the cart and reach checkout' },
  { Icon: Sparkles, text: 'AI assistants like ChatGPT and Gemini can read your product pages' },
  { Icon: ShieldCheck, text: "Bot protection isn't turning real shoppers or assistants away" },
  { Icon: Gauge, text: 'How quickly your home page shows, and whether returns and contact details are easy to find' },
];

const NEVER = ['Pay for anything or enter card details', 'Type names, addresses or emails into your store', 'Create accounts or log in', 'Get around CAPTCHAs or other bot protection'];

export default async function Home() {
  await countView('landing', '/');
  return (
    <>
      <section className="hero">
        <h1>Can customers — and AI shopping assistants — buy from your store?</h1>
        <p className="lede">We shop your store like a real customer, from the home page to checkout, and tell you in plain English what is stopping sales. It takes about a minute.</p>
        <ScanForm consentText={CONSENT_TEXT} consentMissing={CONSENT_MISSING} />
      </section>

      <div className="two-col">
        <section className="panel" aria-labelledby="what-we-check">
          <h2 id="what-we-check">What we check</h2>
          <ul className="icon-list">
            {CHECKS.map(({ Icon, text }) => (
              <li key={text}>
                <Icon {...ICON} />
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="panel" aria-labelledby="what-we-never-do">
          <h2 id="what-we-never-do">What we never do</h2>
          <ul className="icon-list never">
            {NEVER.map((text) => (
              <li key={text}>
                <Ban {...ICON} />
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="panel founder" aria-labelledby="who">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={FOUNDER.photo} alt={`Photo of ${FOUNDER.name}`} width={72} height={72} />
        <div>
          <h2 id="who">Who&apos;s behind this</h2>
          <p>
            I&apos;m {FOUNDER.name}, a {FOUNDER.role.charAt(0).toLowerCase() + FOUNDER.role.slice(1)}. StoreCanary runs the checks I&apos;d run
            before a release, on your store.{' '}
            {FOUNDER.linkedin && <a href={FOUNDER.linkedin} target="_blank" rel="noopener">Find me on LinkedIn</a>}
          </p>
        </div>
      </section>
    </>
  );
}
