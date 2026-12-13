import { describe, expect, it } from 'vitest';
import { elevation, STEPS, transect } from './elevation';

describe('Terrain profile', () => {
  it('retains real zero and below-sea-level heights, excluding missing pixels', () => {
    expect(elevation(128, 0, 0, 255)).toBe(0);
    expect(elevation(127, 255, 128, 255)).toBe(-.5);
    expect(elevation(130, 15, 64, 255)).toBe(527.25);
    expect(elevation(0, 0, 0, 255)).toBeNull();
    expect(elevation(128, 10, 10, 0)).toBeNull();
  });
  it('bounds fetches and wraps the short route at the date line', () => {
    const samples = transect([179.99, 35], [-179.99, 35]);
    expect(samples).toHaveLength(STEPS + 1);
    expect(samples[STEPS / 2]!.point[0]).toBeCloseTo(180);
    expect(samples.at(-1)!.key.split('/')[1]).toBe('0');
    for (const list of [samples, transect([-120, 60], [44, -18]), transect([0, 84], [1, -80])]) {
      expect(new Set(list.map(s => s.key)).size).toBeLessThanOrEqual(6);
      expect(list.every(s => Math.min(s.x, s.y) >= 0 && Math.max(s.x, s.y) < 256)).toBe(true);
    }
    expect(transect([0, 86], [0, 80])).toEqual([]);
  });
});
