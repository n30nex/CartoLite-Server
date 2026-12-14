import { describe, expect, it, vi } from 'vitest';
import { buildNodeInspectorModel, createNodeInspectorContent, observationTotal, searchNodes } from './nodeInspector';
import { replaceInspector } from './selection';
import type { NodeV2, RouteV2 } from './types';

const now = 1_700_000_000_000;
const node = (id: string, label: string, lastSeen = now): NodeV2 => ({
  id, label, lastSeen, lat: 43.5, lng: -80.2, role: 'repeater', observer: false,
});
const route = (id: string, fromId: string, toId: string, lastHeard: number, packetCount = 1): RouteV2 => ({
  id, fromId, toId, lastHeard, packetCount, intensity: 1, lastKind: 'Trace', traffic: 1,
});

describe('node inspector model', () => {
  it('filters the active window and sorts newest first with deterministic ties', () => {
    const nodes = new Map([
      ['a', node('a', 'Anchor')], ['b', node('b', 'Zulu')], ['c', node('c', 'Alpha')], ['d', node('d', 'Old')],
    ]);
    const model = buildNodeInspectorModel('a', nodes, [
      route('ab', 'a', 'b', now - 1_000),
      route('ac', 'c', 'a', now - 1_000),
      route('ad', 'a', 'd', now - 70_000),
    ], now, 60_000);
    expect(model?.neighbors.map(({ id }) => id)).toEqual(['c', 'b']);
  });

  it('updates packet totals while keeping the newest sanitized kind', () => {
    const nodes = new Map([['a', node('a', 'A')], ['b', node('b', 'B')]]);
    const old = route('ab-1', 'a', 'b', now - 2_000, 4);
    const recent = { ...route('ab-2', 'b', 'a', now - 1_000, 3), lastKind: 'ACK' as const };
    const model = buildNodeInspectorModel('a', nodes, [old, recent], now, 60_000);
    expect(model?.neighbors[0]).toMatchObject({ id: 'b', packetCount: 7, lastKind: 'ACK' });
  });

  it('preserves disclosure and profile focus across updates with duplicate neighbour labels', () => {
    const host = document.createElement('aside');
    document.body.append(host);
    const profile = vi.fn();
    const nodes = new Map([
      ['a', node('a', 'Anchor', now - 120_000)], ['b', node('b', 'Same')], ['c', node('c', 'Same')],
    ]);
    function refresh(reverse: boolean) {
      const model = buildNodeInspectorModel('a', nodes, [
        route('ab', 'a', 'b', now - (reverse ? 0 : 1_000)),
        route('ac', 'a', 'c', now - (reverse ? 1_000 : 0)),
      ], now, 60_000)!;
      replaceInspector(host, createNodeInspectorContent(document, model, {
        now, mobile: true, onSelectNeighbor: vi.fn(), onProfile: profile,
      }));
    }
    try {
      refresh(false);
      expect(host.querySelector('time')!.dateTime).toBe(new Date(now - 120_000).toISOString());
      expect(host.querySelector('time')!.textContent).toBe('2m ago');
      expect(host.querySelectorAll('[data-kind="Trace"]')).toHaveLength(2);
      const help = () => host.querySelector<HTMLDetailsElement>('details.inspector-window-note')!;
      expect(help().open).toBe(false);
      help().open = true;
      help().querySelector('summary')!.focus();
      refresh(true);
      expect(help().open).toBe(true);
      expect(document.activeElement).toBe(help().querySelector('summary'));
      const parentEscape = vi.fn();
      host.addEventListener('keydown', parentEscape);
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(help().open).toBe(false);
      expect(parentEscape).not.toHaveBeenCalled();
      const action = () => host.querySelector<HTMLButtonElement>('[data-connection-to="c"]')!;
      action().focus();
      refresh(false);
      expect(document.activeElement).toBe(action());
      expect(profile).not.toHaveBeenCalled();
      action().click();
      expect(profile).toHaveBeenCalledWith('c');
    } finally {
      host.remove();
    }
  });

  it('renders untrusted labels as text and selects neighbours', () => {
    const nodes = new Map([['a', node('a', '<img src=x>')], ['b', node('b', '<script>alert(1)</script>')]]);
    const model = buildNodeInspectorModel('a', nodes, [route('ab', 'a', 'b', now)], now, 60_000)!;
    const select = vi.fn();
    const content = createNodeInspectorContent(document, model, { now, onSelectNeighbor: select });
    expect(content.querySelector('img')).toBeNull();
    expect(content.querySelector('script')).toBeNull();
    expect(content.textContent).toContain('<img src=x>');
    (content.querySelector('.neighbor-row') as HTMLButtonElement).click();
    expect(select).toHaveBeenCalledWith('b');
  });
});

describe('node finder', () => {
  it('filters before ranking and accepts a blank search only with an active filter', () => {
    const nodes = [node('a','Alpha'), node('b','Alphabet'), node('c','Alpha north')];
    expect(searchNodes(nodes, '', 1)).toEqual([]);
    for (const query of ['', 'Alpha']) {
      expect(searchNodes(nodes, query, 1, n => n.id === 'b').map(r => r.node.id)).toEqual(['b']);
    }
  });
  it('keeps the strongest matches when exact labels arrive after the result limit', () => {
    const nodes = Array.from({ length: 500 }, (_, i) => node(String(i), 'North ' + i, now + i));
    nodes.push(node('exact', 'North', now - 5000), node('near', 'Near North', now + 900));
    expect(searchNodes(nodes, 'north', 3).map(result => result.node.id)).toEqual(['exact', '499', '498']);
  });

  it('ranks exact then prefix then contains and keeps duplicate labels distinct', () => {
    const results = searchNodes([
      node('old-exact', 'Maple', now - 10_000),
      node('new-exact', 'Maple', now - 1_000),
      node('prefix', 'Maple Ridge', now),
      node('contains', 'East Maple', now),
      node('miss', 'Birch', now),
    ], 'maple');
    expect(results.map(({ node: result }) => result.id)).toEqual(['new-exact', 'old-exact', 'prefix', 'contains']);
  });
});

it('identifies cumulative observations in both detail and route labels', () => {
  expect(observationTotal(1)).toBe('1 total observation');
  expect(observationTotal(7)).toBe('7 total observations');
  expect(observationTotal(0)).toBe('0 total observations');
});
