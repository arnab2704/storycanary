/** The pieces of /about that depend on .env: the legal small print and the Organization structured data. */
import type { SiteInfo } from './config';

/**
 * "{brand} is operated by {name}, {address}." plus the company and ICO numbers when they're set.
 * Null without OPERATOR_NAME: the page then shows nothing rather than a placeholder.
 */
export function smallPrint(site: SiteInfo): string[] | null {
  const { name, address, companyNumber, icoNumber } = site.operator;
  if (!name) return null;
  const lines = [`${site.brandName} is operated by ${name}${address ? `, ${address.replace(/[.\s]+$/, '')}` : ''}.`];
  if (companyNumber) lines.push(`Company number: ${companyNumber}.`);
  if (icoNumber) lines.push(`ICO registration number: ${icoNumber}.`);
  return lines;
}

/** schema.org Organization for /about. We check stores for structured data, so our own site has it too. */
export function organizationJsonLd(site: SiteInfo): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: site.brandName,
    url: `${site.baseUrl}/`,
    logo: `${site.baseUrl}/logo.png`,
    ...(site.contactEmail ? { contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: site.contactEmail } } : {}),
    ...(site.linkedinUrl ? { sameAs: [site.linkedinUrl] } : {}),
  };
}

/** The JSON for a <script type="application/ld+json">, safe to put inside HTML ("<" can't close the script). */
export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export const aboutTitle = (site: SiteInfo) => `About ${site.brandName} — a test shopper for small online stores`;
