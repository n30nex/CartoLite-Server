import { describe, expect, it } from 'vitest';
import { buildNodeInspectorModel } from './nodeInspector';
import { buildRepeaterLinks, formatLinkDistance, selectRepeaterLinks } from './repeaterLinks';
import type { NodeV2, RouteV2 } from './types';

const now = 1_700_000_000_000;
const station = (id: string, label: string, lng: number, lat = 45): NodeV2 => ({
  id, label, lat, lng, role: 'repeater', observer: false, lastSeen: now,
});
const route = (id: string, fromId: string, toId: string, age: number, packetCount: number): RouteV2 => ({
  id, fromId, toId, lastHeard: now - age, packetCount, intensity: 1, lastKind: 'Advert', traffic: 1,
});

function sample() {
  const nodes = new Map<string, NodeV2>([
    ['a', station('a', 'Selected', -80)],
    ['b', station('b', 'Côte', -80.1)],
    ['c', station('c', 'Côte', -81)],
    ['d', { ...station('d', 'Library', -80), role: 'room_server' }],
    ['e', station('e', 'Out of window', -82)],
  ]);
  const model = buildNodeInspectorModel('a', nodes, [
    route('ab', 'a', 'b', 5_000, 20),
    { ...route('ba', 'b', 'a', 1_000, 2), lastKind: 'Trace' },
    route('ac', 'a', 'c', 60_000, 7),
    route('da', 'd', 'a', 0, 7),
    route('ae', 'a', 'e', 60_001, 300),
    route('be', 'b', 'e', 0, 300),
  ], now, 60_000)!;
  return { model, nodes };
}

describe('repeater links', () => {
  it('summarises only the selected neighbours and keeps cumulative observations separate from freshness', () => {
    const { model, nodes } = sample();
    const result = buildRepeaterLinks(model, nodes);
    expect(result).toMatchObject({ observations: 36, latest: now, repeaters: 2 });
    expect(result.farthestKm).toBeCloseTo(78.63, 1);
    expect(result.links.map(link => link.id)).toEqual(['d', 'b', 'c']);
    expect(result.links[0]).toMatchObject({ distanceKm: 0, bearing: null });
    expect(result.links[1]).toMatchObject({ lastHeard: now - 1_000, lastKind: 'Trace', packetCount: 22 });
    expect(buildRepeaterLinks({ ...model, neighbors: [] }, nodes)).toEqual({
      observations: 0, latest: null, repeaters: 0, links: [], farthestKm: null,
    });
  });

  it('searches visible text, respects duplicate names and never rewrites the inspector order', () => {
    const { model, nodes } = sample();
    const { links } = buildRepeaterLinks(model, nodes);
    const ids = (rows: typeof links) => rows.map(row => row.id);
    expect(ids(selectRepeaterLinks(links, 'distance', ' COTE '))).toEqual(['c', 'b']);
    expect(ids(selectRepeaterLinks(links, 'recent', 'trace'))).toEqual(['b']);
    expect(ids(selectRepeaterLinks(links, 'recent', 'room server'))).toEqual(['d']);
    expect(ids(selectRepeaterLinks(links, 'observations'))).toEqual(['b', 'd', 'c']);
    expect(ids(links)).toEqual(['d', 'b', 'c']);
    expect(ids(selectRepeaterLinks(links))).toEqual(['d', 'b', 'c']);
  });

  it('uses the short arc across the date line and points away from the selected station', () => {
    const from = station('a', 'West', 179.9, 0);
    const to = station('b', 'East', -179.9, 0);
    const nodes = new Map([['a', from], ['b', to]]);
    for (const selected of ['a', 'b']) {
      const model = buildNodeInspectorModel(selected, nodes, [route('ba', 'b', 'a', 0, 2)], now, 1_000)!;
      const link = buildRepeaterLinks(model, nodes).links[0]!;
      expect(link.distanceKm).toBeCloseTo(22.24, 2);
      expect(link.bearing).toBe(selected === 'a' ? 90 : 270);
    }
  });

  it('leaves missing coordinates unknown and ranks them after a co-located neighbour', () => {
    const { model, nodes } = sample();
    nodes.delete('b');
    nodes.get('c')!.lat = NaN;
    const result = buildRepeaterLinks(model, nodes);
    expect(result.farthestKm).toBe(0);
    expect(selectRepeaterLinks(result.links, 'distance').map(link => link.distanceKm)).toEqual([0, null, null]);
    expect(result.links.every(link => link.bearing === null)).toBe(true);
    expect(formatLinkDistance(null)).toBe('—');
    expect(formatLinkDistance(0.245)).toBe('245 m');
    expect(formatLinkDistance(12.545)).toBe('12.5 km');
  });
});
