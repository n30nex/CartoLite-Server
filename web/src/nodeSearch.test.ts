// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { mountNodeSearchControl, wireNodeSearch } from './nodeSearch';
import { searchNodes } from './nodeInspector';
import type { NodeV2 } from './types';

afterEach(() => document.body.replaceChildren());
it('moves one working Find control out of the transformed dock with its label and shortcuts', () => {
  document.body.innerHTML = `<main><section class="controls">
    <div id="find-control">
      <button id="find-button" aria-controls="find-panel"><span>Find</span></button>
      <section id="find-panel" hidden>
        <header><label for="node-search">Find a node</label><button class="panel-close">×</button></header>
        <input id="node-search" value="North">
        <details><summary>Filter nodes</summary></details>
      </section>
    </div>
  </section></main>`;
  const button = document.querySelector<HTMLButtonElement>('#find-button')!;
  const input = document.querySelector<HTMLInputElement>('#node-search')!;
  const panel = document.getElementById('find-panel')!;
  button.addEventListener('click', () => { panel.hidden = !panel.hidden; });
  mountNodeSearchControl();
  mountNodeSearchControl();
  expect(document.querySelector('main > #find-control > button')).toBe(button);
  expect(document.querySelectorAll('#find-button kbd[aria-hidden=true]')).toHaveLength(1);
  expect(panel.querySelector('header input')).toBe(input);
  expect(input.value).toBe('North');
  expect(input.labels?.[0]?.textContent).toBe('Find a node');
  button.click();
  const filters = panel.querySelector('summary')!;
  filters.focus();
  const bubbled = vi.fn();
  document.querySelector('main')!.addEventListener('keydown', bubbled);
  filters.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(bubbled).not.toHaveBeenCalled();
  expect(panel.hidden).toBe(true);
  expect(document.activeElement).toBe(button);
});

it('refreshes arriving matches without losing the keyboard subject or replacing unchanged rows', () => {
  document.body.innerHTML = '<input id="query"><div id="results"></div><div id="metrics"></div>';
  const input = document.querySelector<HTMLInputElement>('#query')!, results = document.getElementById('results')!;
  let nodes: NodeV2[] = [];
  const select = vi.fn();
  const render = wireNodeSearch({ input, results, metrics: document.getElementById('metrics')!, search: query => searchNodes(nodes, query), select, dismiss: vi.fn() });
  input.value = 'Visual'; input.dispatchEvent(new Event('input'));
  expect(results.textContent).toContain('No matching');
  nodes = ['Alpha', 'Bravo'].map((label, i) => ({ id: String(i), label: `Visual ${label}`, role: 'repeater' as const, observer: false, lat: 43, lng: -80, lastSeen: 1000 }));
  render(); const original = results.firstElementChild; render();
  expect(results.firstElementChild).toBe(original);
  input.focus();
  for (const button of results.querySelectorAll('button')) button.scrollIntoView = vi.fn();
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
  nodes[1] = { ...nodes[1]!, lastSeen: 2000 }; render();
  expect(document.activeElement).toBe(input);
  expect(document.getElementById(input.getAttribute('aria-activedescendant')!)?.dataset.nodeId).toBe('1');
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); expect(select).toHaveBeenCalledWith('1');
  input.value = 'Alpha'; input.dispatchEvent(new Event('input'));
  expect(input.hasAttribute('aria-activedescendant')).toBe(false);
});

it('restores a cached selection after closing Find and skips blank queries', () => {
  document.body.innerHTML = '<input id="query"><div id="results"></div>';
  const input = document.querySelector('input')!, results = document.querySelector('div')!;
  const search = vi.fn(() => searchNodes([{ id: 'a', label: 'North <Lake>', lastSeen: 1,
    lat: 45, lng: -80, role: 'repeater', observer: false }], 'lake'));
  const render = wireNodeSearch({ input, results, metrics: results, search, select: vi.fn(), dismiss: vi.fn() });
  render();
  expect(search).not.toHaveBeenCalled();
  input.value = 'lake';
  render();
  const row = results.querySelector('button')!;
  row.scrollIntoView = vi.fn();
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
  render();
  expect(input.getAttribute('aria-expanded')).toBe('true');
  expect(input.getAttribute('aria-activedescendant')).toBe(row.id);
  expect(row.querySelector('mark')?.textContent).toBe('Lake');
  expect(row.querySelector('strong')?.textContent).toBe('North <Lake>');
});

it('honours a query typed before wiring and highlights after a case-expanded prefix', () => {
  document.body.innerHTML = '<input value="lake"><div id="results"></div>';
  const input = document.querySelector('input')!, results = document.querySelector('div')!;
  const nodes: NodeV2[] = [{ id: 'a', label: 'İzmir Lake', lastSeen: 1,
    lat: 45, lng: -80, role: 'repeater', observer: false }];
  wireNodeSearch({ input, results, metrics: results, search: q => searchNodes(nodes, q),
    select: vi.fn(), dismiss: vi.fn() });
  expect(results.querySelector('mark')?.textContent).toBe('Lake');
  expect(results.querySelector('strong')?.textContent).toBe('İzmir Lake');
});

it('disambiguates duplicate labels and announces only the result count as ages refresh', () => {
  document.body.innerHTML = '<input><div id="choices" role="listbox" aria-live="polite"></div>';
  const input = document.querySelector('input')!;
  const results = document.getElementById('choices')!;
  const nodes = ['North', 'NORTH', 'Northern'].map((label, i): NodeV2 => ({
    label, id: String(i), lat: 44 + i, lng: -82, lastSeen: 1, role: 'repeater', observer: i === 0,
  }));
  const render = wireNodeSearch({ input, results, metrics: results,
    search: query => searchNodes(nodes, query), select: vi.fn(), dismiss: vi.fn() });
  input.value = 'north';
  render();
  const feedback = document.querySelector('.search-feedback')!;
  expect(results.hasAttribute('aria-live')).toBe(false);
  expect(feedback.textContent).toBe('Results shown · 3');
  const announcement = feedback.firstChild;
  expect(results.querySelector('[data-node-id="0"]')?.textContent).toContain('observer');
  expect(results.querySelector('[data-node-id="0"]')?.textContent).toContain('44.0000, -82.0000');
  expect(results.querySelector('[data-node-id="1"]')?.textContent).toContain('45.0000, -82.0000');
  expect(results.querySelector('[data-node-id="2"] .station-position')).toBeNull();
  nodes[1]!.lat = 47;
  nodes[1]!.lastSeen = Date.now();
  render();
  expect(results.querySelector('[data-node-id="1"]')?.textContent).toContain('47.0000, -82.0000');
  expect(feedback.firstChild).toBe(announcement);
  input.value = 'no match';
  render();
  expect(feedback.textContent).toContain('No matching');
});

it('distinguishes a pending snapshot from an empty result for the same query', () => {
  document.body.innerHTML = '<input><div id="choices"></div>';
  const input = document.querySelector('input')!;
  const results = document.getElementById('choices')!;
  let ready = false;
  const search = vi.fn(() => []);
  const render = wireNodeSearch({ input, results, metrics: results, ready: () => ready, search, select: vi.fn(), dismiss: vi.fn() });
  input.value = 'Alpha';
  render();
  expect(search).not.toHaveBeenCalled();
  expect(results.textContent).toContain('Loading nodes');
  ready = true;
  render();
  expect(results.textContent).toContain('No matching');
});
