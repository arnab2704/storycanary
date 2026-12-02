import { CONSENT_MISSING, CONSENT_TEXT } from '@/lib/config';
import { ScanForm } from './scan-form';

export default function Home() {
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
    </>
  );
}
