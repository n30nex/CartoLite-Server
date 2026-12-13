import { afterEach, expect, it } from 'vitest';
import { createViewNavigation } from './viewNavigation';

afterEach(() => {
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
});

it('offers one flat list of destinations with exactly one current view', () => {
  document.body.innerHTML = '<a id="netgraph-link" href="/netgraph/">Graph</a>';
  const link = document.getElementById('netgraph-link');
  const nav = createViewNavigation('Terminal', true);
  const items = [...nav.querySelectorAll('a')];
  expect(items.map(a => a.textContent)).toEqual(['Map','Netgraph','Terminal']);
  expect(items.map(a => a.pathname)).toEqual(['/','/netgraph/','/terminal/']);
  expect(items[1]).toBe(link);
  expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  expect(items[2]?.getAttribute('aria-current')).toBe('page');
  expect(items.every(a => a.querySelector('svg[aria-hidden="true"]'))).toBe(true);
});

it('omits disabled Terminal and carries only the selected node from the initial URL', () => {
  history.replaceState(null, '', '/netgraph/?node=A%2FB&scope_hours=6');
  const nav = createViewNavigation('Netgraph', false);
  expect([...nav.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual([
    '/?node=A%2FB', '/netgraph/?node=A%2FB',
  ]);
  expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('Netgraph');
});
