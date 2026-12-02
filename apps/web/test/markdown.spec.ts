import { expect, test } from '@playwright/test';
import { parseMarkdown } from '../lib/markdown';

test('headings, paragraphs and lists', () => {
  const doc = parseMarkdown('# Privacy policy\n\nWe keep **little**.\nSecond line.\n\n## What we store\n\n- Your email\n- Your IP address\n\n1. One\n2. Two\n\n---\n\nEnd *here*.');
  expect(doc.map((b) => b.type)).toEqual(['h1', 'p', 'h2', 'ul', 'ol', 'hr', 'p']);
  expect(doc[1]).toEqual({ type: 'p', text: [{ t: 'text', v: 'We keep ' }, { t: 'strong', v: 'little' }, { t: 'text', v: '. Second line.' }] });
  expect(doc[3]).toMatchObject({ type: 'ul', items: [[{ t: 'text', v: 'Your email' }], [{ t: 'text', v: 'Your IP address' }]] });
  expect(doc[6]).toMatchObject({ text: [{ t: 'text', v: 'End ' }, { t: 'em', v: 'here' }, { t: 'text', v: '.' }] });
});

test('links: only https, http, mailto and site paths; anything else stays plain text', () => {
  const links = (md: string) => parseMarkdown(md).flatMap((b) => ('text' in b ? b.text : [])).filter((s) => s.t === 'link');
  expect(links('[Terms](/terms) [Mail](mailto:hi@storecanary.example) [Site](https://storecanary.example/x)')).toEqual([
    { t: 'link', v: 'Terms', href: '/terms' },
    { t: 'link', v: 'Mail', href: 'mailto:hi@storecanary.example' },
    { t: 'link', v: 'Site', href: 'https://storecanary.example/x' },
  ]);
  expect(links('[x](javascript:alert(1)) [y](data:text/html,hi) [z](//evil.example)')).toEqual([]);
});

test('HTML in the text is never interpreted (it is rendered as text by React)', () => {
  const doc = parseMarkdown('<script>alert(1)</script> <b>hi</b>');
  expect(doc).toEqual([{ type: 'p', text: [{ t: 'text', v: '<script>alert(1)</script> <b>hi</b>' }] }]);
});

test('empty input gives no blocks', () => {
  expect(parseMarkdown('   \n\n')).toEqual([]);
});
