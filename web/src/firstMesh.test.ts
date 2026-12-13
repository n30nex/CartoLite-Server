import { expect, it, vi } from 'vitest';
import { drawFirstMesh } from './firstMesh';
import type { NodeV2, RouteV2, StateV2 } from './types';

const node = (id: string, lng: number): NodeV2 => ({
  id, lng, lat: 0, role: 'repeater', label: id, observer: false, lastSeen: 5,
});
const route = (fromId: string, toId: string, lastHeard = 5): RouteV2 => ({
  id: fromId + toId, fromId, toId, lastHeard, intensity: 1, lastKind: 'Advert', packetCount: 1, traffic: 1,
});

it('previews only confirmed, in-window links, clipping at the date line', () => {
  const ctx = { beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
    arc: vi.fn(), fill: vi.fn() };
  const snapshot = {
    nodes: [node('a', 179), node('b', -179), node('c', 0), node('bad', NaN)],
    routes: [route('a', 'b'), route('b', 'c', 3), route('a', 'missing'), route('a', 'bad')],
  } as StateV2;
  const paint = (opacity: number) => drawFirstMesh(ctx as unknown as CanvasRenderingContext2D,
    360, 180, snapshot, { project: (x, y) => ({ x: x + 180, y: 90 - y }),
      valid: p => Number.isFinite(p.lng), cutoff: 5, light: false, opacity, nodeColor: () => '#45c27f' });
  expect(paint(.7)).toEqual({ points: 3, links: 2 });
  expect(ctx.lineTo.mock.calls).toEqual([[360, 90], [1, 90]]);
  ctx.lineTo.mockClear();
  expect(paint(0)).toEqual({ points: 3, links: 0 });
  expect(ctx.lineTo).not.toHaveBeenCalled();
});
