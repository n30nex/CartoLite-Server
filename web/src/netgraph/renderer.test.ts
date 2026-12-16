// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { LiveStore } from '../state';
import type { StateV2 } from '../types';
import { NetgraphRenderer } from './renderer';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps two new connections in flight before the route batch and retires them on replacement', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.spyOn(performance, 'now').mockReturnValue(100);
  const frames = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
  const context = {
    setTransform: vi.fn(), clearRect: vi.fn(), save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), setLineDash: vi.fn(), drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((type: string) => type === '2d' ? context : null);
  const stage = document.createElement('section');
  const graph = document.createElement('canvas'), traffic = document.createElement('canvas');
  stage.append(graph, traffic);
  const renderer = new NetgraphRenderer(stage, graph, traffic, { onNodeSelect: vi.fn(), onNodeHover: vi.fn() });
  const at = Date.now();
  const initial: StateV2 = {
    schemaVersion: 2, bootId: 'test', seq: 0, serverTime: at, map: { center: [-75, 45], zoom: 7 },
    status: { activity: 'quiet', feed: 'connected', dropped: 0, version: 'test', gitSha: 'test' },
    nodes: ['a', 'b', 'c', 'd'].map((id, index) => ({
      id, label: id, role: 'repeater', observer: false, lng: -75 + index / 100, lat: 45.1, lastSeen: at,
    })),
    routes: [],
  };
  const store = new LiveStore(initial);
  try {
    store.subscribe((state, changes) => renderer.render(state, changes));
    expect(stage.dataset.ready).toBeUndefined();
    frames.mock.calls.at(-1)![0](100);
    expect(stage.dataset.ready).toBe('true');
    for (const [seq, fromId, toId] of [[1, 'a', 'b'], [2, 'c', 'd']] as const) {
      const packet = store.applyPacket({
        seq, id: 'synthetic-' + seq, at, mode: 'route', payloadType: 'Trace',
        segments: [{ fromId, toId, routeId: fromId + toId }],
      })!;
      expect(renderer.preparePacket(packet, store)).toBe(true);
      renderer.addPacket(packet);
    }
    expect(store.snapshot.routes).toHaveLength(0);
    expect(renderer.getRoute('ab')).toEqual(store.adjacentRoutes('a')[0]);
    expect(renderer.getRoute('cd')).toEqual(store.adjacentRoutes('c')[0]);
    expect(stage.dataset.connectedNodes).toBe('4');
    expect(stage.dataset.components).toBe('2');

    // A delayed animation frame arrives after both packet heads have expired.
    frames.mock.calls.at(-1)![0](6000);
    expect(stage.dataset.activePackets).toBe('0');
    expect(stage.dataset.residueCount).toBe('2');

    renderer.addPacket({ seq: 3, id: 'synthetic-3', mode: 'observer', observer: initial.nodes[0]!, at, payloadType: 'ACK' });
    expect(stage.dataset.lastPacketKind).toBe('ACK');
    expect(stage.dataset.lastPacketHops).toBe('0');
    expect(stage.dataset.lastRegionTraffic).toBeUndefined();
    store.replace({ ...initial, bootId: 'replacement' });
    expect(stage.dataset.residueCount).toBe('0');
    expect(stage.dataset.lastPacketKind).toBeUndefined();
    expect(stage.dataset.visibleRoutes).toBe('0');
    expect(stage.dataset.ready).toBe('true');
  } finally {
    store.destroy();
    renderer.destroy();
  }
});
