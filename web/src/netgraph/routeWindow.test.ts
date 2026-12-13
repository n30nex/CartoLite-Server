import { expect, it, vi } from 'vitest';
import type { RouteV2 } from '../types';
import { RouteWindowIndex } from './routeWindow';

const link = (i: number, at: number): RouteV2 => ({
  id: String(i), fromId: 'a', toId: 'b' + i, lastHeard: at,
  packetCount: 1, traffic: 1, intensity: 1, lastKind: 'Text',
});

it('patches only the changed link without reordering 7,000 routes', () => {
  const routes = Array.from({ length: 7000 }, (_, i) => link(i, 100 + i));
  const index = new RouteWindowIndex();
  const accept = vi.fn(() => true);
  expect(index.rebuild(routes, 100, accept)).toBe(true);
  const original = index.items;
  const next = { ...link(4500, 9000), packetCount: 4 };
  accept.mockClear();
  expect(index.patch([next], 100, accept)).toBe(true);
  expect(accept).toHaveBeenCalledTimes(1);
  expect(index.items).toBe(original);
  expect(index.items[4500]).toBe(next);
  expect(index.items[4499]).toBe(routes[4499]);
  expect(index.items.length).toBe(7000);
  expect(index.patch([next], 101, accept)).toBe(false);
  expect(index.rebuild(routes, 101, accept)).toBe(true);
  expect(index.has('0')).toBe(false);
  expect(index.has('1')).toBe(true);
});

it('rechecks expired, returning and region-filtered links and backwards time', () => {
  const index = new RouteWindowIndex();
  const visible = (route: RouteV2) => route.toId !== 'b1';
  const routes = [link(0, 40), link(1, 90), link(2, 80)];
  index.rebuild(routes, 50, visible);
  expect(index.patch([link(1, 95)], 51, visible)).toBe(true);
  expect(index.items).toEqual([routes[2]]);
  expect(index.patch([link(0, 60)], 52, visible)).toBe(false);
  expect(index.patch([link(2, 49)], 52, visible)).toBe(false);
  expect(index.patch([], 39, visible)).toBe(false);
  expect(index.rebuild(routes, 39, () => true)).toBe(true);
  expect(index.items).toEqual(routes);
});
