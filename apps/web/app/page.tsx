import { CONSENT_MISSING, CONSENT_TEXT, FOUNDER } from '@/lib/config';
import { countView } from '@/lib/visits';
import { ScanForm } from './scan-form';

export const dynamic = 'force-dynamic'; // so each view can be counted (no cookies, no IP addresses)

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
          <ul className="ticks">
            <li>A shopper can find a product, add it to the cart and reach checkout</li>
            <li>AI assistants like ChatGPT and Gemini can read your product pages</li>
            <li>Bot protection isn&apos;t turning real shoppers or assistants away</li>
            <li>How quickly your home page shows, and whether returns and contact details are easy to find</li>
          </ul>
        </section>
        <section className="panel" aria-labelledby="what-we-never-do">
          <h2 id="what-we-never-do">What we never do</h2>
          <ul className="ticks never">
            <li>Pay for anything or enter card details</li>
            <li>Type names, addresses or emails into your store</li>
            <li>Create accounts or log in</li>
            <li>Get around CAPTCHAs or other bot protection</li>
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
            before a release, on your store. <a href={FOUNDER.linkedin} target="_blank" rel="noopener">Find me on LinkedIn</a>
          </p>
        </div>
      </section>
    </>
  );
}
