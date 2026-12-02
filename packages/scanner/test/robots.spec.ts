import { expect, test } from '@playwright/test';
import { isAllowed, parseRobots } from '../src/checks/robots.js';

const ROBOTS = `
User-agent: *
Disallow: /cart
Allow: /

User-agent: ChatGPT-User
User-agent: PerplexityBot
Disallow: /

User-agent: Claude-User
Disallow: /checkouts/
Allow: /products/
`;

test('specific groups override the wildcard group', () => {
  const g = parseRobots(ROBOTS);
  expect(isAllowed(g, 'ChatGPT-User', '/products/shirt')).toBe(false);
  expect(isAllowed(g, 'PerplexityBot', '/products/shirt')).toBe(false);
  expect(isAllowed(g, 'Claude-User', '/products/shirt')).toBe(true);
  expect(isAllowed(g, 'SomeOtherBot', '/products/shirt')).toBe(true);
  expect(isAllowed(g, 'SomeOtherBot', '/cart')).toBe(false);
});

test('longest match wins and allow wins ties', () => {
  const g = parseRobots('User-agent: *\nDisallow: /products/\nAllow: /products/shirt\nDisallow: /a\nAllow: /a');
  expect(isAllowed(g, 'x', '/products/shirt')).toBe(true);
  expect(isAllowed(g, 'x', '/products/hat')).toBe(false);
  expect(isAllowed(g, 'x', '/a')).toBe(true);
});

test('wildcards and end anchors', () => {
  const g = parseRobots('User-agent: *\nDisallow: /*?q=\nDisallow: /*.json$');
  expect(isAllowed(g, 'x', '/search?q=shirt')).toBe(false);
  expect(isAllowed(g, 'x', '/products.json')).toBe(false);
  expect(isAllowed(g, 'x', '/products.json?limit=1')).toBe(true);
});

test('empty Disallow allows everything', () => {
  expect(isAllowed(parseRobots('User-agent: *\nDisallow:'), 'x', '/anything')).toBe(true);
});
