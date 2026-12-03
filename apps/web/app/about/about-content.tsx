import { EyeOff, MessageSquareText, Scale, ShieldCheck } from 'lucide-react';
import type { SiteInfo } from '@/lib/config';
import { FOUNDER } from '@/lib/config';
import { jsonLdScript, organizationJsonLd, smallPrint } from '@/lib/about';

/** Same neutral icons as the landing page: 20px, 1.75 stroke, decorative. */
const ICON = { size: 20, strokeWidth: 1.75, 'aria-hidden': true, className: 'icon' } as const;

/** /about, from the site settings in .env (passed in, so tests can render it with any settings). */
export function AboutContent({ site }: { site: SiteInfo }) {
  const brand = site.brandName;
  const legal = smallPrint(site);
  return (
    <article className="about">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(organizationJsonLd(site)) }} />

      <section className="hero about-hero">
        <h1>We help small online stores make sure customers can buy.</h1>
        <p className="lede">
          Every day, small shops lose sales to problems they never see: a broken Add to cart button after an app update, a checkout that fails
          on phones, or security settings that turn away AI shopping assistants. Big retailers have testing teams to catch this. Small stores
          usually find out from an angry customer, or not at all. {brand} gives every store owner a test shopper that checks the path to
          purchase and explains problems in plain English.
        </p>
      </section>

      <section className="panel about-founder" aria-labelledby="why">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={FOUNDER.photo} alt="Arnab, founder" width={96} height={96} />
        <div>
          <h2 id="why">Why I built this</h2>
          <p>
            I&apos;m Arnab. I&apos;ve spent 14 years in quality assurance for retail, eCommerce and banking systems, making sure customers can
            actually complete what they came to do. I kept seeing the same thing: small stores don&apos;t have anyone checking that their
            checkout still works after every change. So I built the tool I&apos;d want if I ran a shop: honest, careful and easy to
            understand.
          </p>
          {site.linkedinUrl && (
            <a className="btn secondary linkedin" href={site.linkedinUrl} target="_blank" rel="noopener noreferrer">
              Connect on LinkedIn
            </a>
          )}
        </div>
      </section>

      <section className="panel" aria-labelledby="values">
        <h2 id="values">What we stand for</h2>
        <ul className="icon-list values">
          <li>
            <MessageSquareText {...ICON} />
            <span><strong>Plain English.</strong> No jargon, just what&apos;s wrong and what to do.</span>
          </li>
          <li>
            <ShieldCheck {...ICON} />
            <span><strong>Safe by design.</strong> We never pay, never type personal details, and stop at checkout.</span>
          </li>
          <li>
            <Scale {...ICON} />
            <span><strong>Honest results.</strong> If your security stops us, we say so. We never call your store broken when it isn&apos;t.</span>
          </li>
          <li>
            <EyeOff {...ICON} />
            <span>
              <strong>Privacy first.</strong> No tracking cookies, and we keep as little data as we can.{' '}
              <a href="/privacy">Read our privacy policy</a>
            </span>
          </li>
        </ul>
      </section>

      {site.contactEmail && (
        <section className="panel" aria-labelledby="contact">
          <h2 id="contact">Get in touch</h2>
          <p className="contact">
            <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>
          </p>
          <p className="hint">We read every message.</p>
        </section>
      )}

      {legal && (
        <p className="small-print">
          {legal.map((line) => (
            <span key={line}>{line} </span>
          ))}
        </p>
      )}
    </article>
  );
}
