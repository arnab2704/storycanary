import { expect, test } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AboutContent } from '../app/about/about-content';
import { aboutTitle, organizationJsonLd, smallPrint } from '../lib/about';
import { siteConfigWarnings, siteInfo, type SiteInfo } from '../lib/config';

const FULL = siteInfo({
  BRAND_NAME: 'ShopCheck',
  PUBLIC_BASE_URL: 'https://shopcheck.example/',
  LINKEDIN_URL: 'https://www.linkedin.com/in/someone',
  CONTACT_EMAIL: 'hello@shopcheck.example',
  OPERATOR_NAME: 'Example Trading Ltd',
  OPERATOR_ADDRESS: '1 High Street, London, AB1 2CD',
  OPERATOR_COMPANY_NUMBER: '01234567',
  OPERATOR_ICO_NUMBER: 'ZA123456',
});
const EMPTY = siteInfo({});

const render = (site: SiteInfo) => renderToStaticMarkup(createElement(AboutContent, { site }));
const textOf = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, ' ');
function jsonLd(html: string) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  expect(blocks).toHaveLength(1);
  return JSON.parse(blocks[0][1]);
}

test('settings come from .env, with the brand defaulting to StoreCanary and unsafe values ignored', () => {
  expect(EMPTY.brandName).toBe('StoreCanary');
  expect(EMPTY.operator).toEqual({ name: undefined, address: undefined, companyNumber: undefined, icoNumber: undefined });
  expect(FULL.baseUrl).toBe('https://shopcheck.example');
  expect(siteInfo({ LINKEDIN_URL: 'javascript:alert(1)', CONTACT_EMAIL: 'not an email' })).toMatchObject({ linkedinUrl: undefined, contactEmail: undefined });
  expect(siteInfo({ OPERATOR_NAME: '   ' }).operator.name).toBeUndefined();
});

test('the page renders every section, with the brand name from the settings', () => {
  const text = textOf(render(FULL));
  expect(text).toContain('We help small online stores make sure customers can buy.');
  expect(text).toContain('ShopCheck gives every store owner a test shopper that checks the path to purchase and explains problems in plain English.');
  expect(text).toContain("I'm Arnab. I've spent 14 years in quality assurance for retail, eCommerce and banking systems");
  for (const point of ['Plain English.', 'Safe by design.', 'Honest results.', 'Privacy first.']) expect(text).toContain(point);
  expect(text).toContain('We read every message.');
  expect(text).toContain('ShopCheck is operated by Example Trading Ltd, 1 High Street, London, AB1 2CD.');
  expect(text).toContain('Company number: 01234567.');
  expect(text).toContain('ICO registration number: ZA123456.');
  expect(text).not.toContain('StoreCanary');

  const html = render(FULL);
  expect(html).toContain('alt="Arnab, founder"');
  expect(html).toContain('src="/founder.jpg"');
  expect(html).toContain('href="https://www.linkedin.com/in/someone"');
  expect(html).toContain('href="mailto:hello@shopcheck.example"');
  expect(html).toContain('href="/privacy"');
  expect(html.match(/<svg[^>]*aria-hidden="true"/g)).toHaveLength(4); // one neutral icon per point
  expect(aboutTitle(FULL)).toBe('About ShopCheck — a test shopper for small online stores');
});

test('missing settings hide their parts: never a placeholder, no LinkedIn button, no contact section', () => {
  const html = render(EMPTY);
  const text = textOf(html);
  expect(smallPrint(EMPTY)).toBeNull();
  expect(text).not.toContain('operated by');
  expect(text).not.toContain('[Operator]');
  expect(html).not.toContain('small-print');
  expect(html).not.toContain('linkedin.com');
  expect(text).not.toContain('Get in touch');
  expect(text).toContain('StoreCanary gives every store owner');

  // Company and ICO numbers only when set; the address is optional too.
  expect(smallPrint(siteInfo({ OPERATOR_NAME: 'Jo Bloggs' }))).toEqual(['StoreCanary is operated by Jo Bloggs.']);
  expect(smallPrint(siteInfo({ OPERATOR_NAME: 'Jo Bloggs', OPERATOR_ADDRESS: 'Leeds.', OPERATOR_ICO_NUMBER: 'ZB1' }))).toEqual([
    'StoreCanary is operated by Jo Bloggs, Leeds.',
    'ICO registration number: ZB1.',
  ]);
});

test('production start-up warns about the missing operator name (and other missing settings)', () => {
  expect(siteConfigWarnings(EMPTY).join('\n')).toContain('OPERATOR_NAME is not set');
  expect(siteConfigWarnings(FULL)).toEqual([]);
});

test('Organization structured data is valid JSON with name, url, logo, contact email and LinkedIn', () => {
  const ld = jsonLd(render(FULL));
  expect(ld).toEqual({
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'ShopCheck',
    url: 'https://shopcheck.example/',
    logo: 'https://shopcheck.example/logo.png',
    contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: 'hello@shopcheck.example' },
    sameAs: ['https://www.linkedin.com/in/someone'],
  });
  // Without a contact email or LinkedIn, those keys are left out rather than empty.
  expect(jsonLd(render(EMPTY))).toEqual({ '@context': 'https://schema.org', '@type': 'Organization', name: 'StoreCanary', url: 'http://localhost:3000/', logo: 'http://localhost:3000/logo.png' });
  // A brand name with "<" can't break out of the script tag.
  const html = render(siteInfo({ BRAND_NAME: '</script><b>x' }));
  expect(jsonLd(html).name).toBe('</script><b>x');
  expect(organizationJsonLd(EMPTY)).not.toHaveProperty('sameAs');
});

test('no employer or client names anywhere in apps/web', () => {
  // Spelled in pieces so this file doesn't contain them either.
  const banned = [['Cogni', 'zant'], ['TK ', 'Maxx'], ['T', 'JX']].map((p) => p.join(''));
  const pattern = new RegExp(banned.map((b) => b.replace(/ /g, '\\s*')).join('|'), 'i');
  const root = path.resolve(import.meta.dirname, '..');
  const skipDirs = new Set(['node_modules', '.next', '.next-e2e', 'test-results', 'playwright-report']);
  const binary = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf)$/i;
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) {
        if (!skipDirs.has(name)) walk(full);
      } else if (!binary.test(name) && pattern.test(readFileSync(full, 'utf8'))) {
        hits.push(path.relative(root, full));
      }
    }
  };
  walk(root);
  expect(hits).toEqual([]);
});
