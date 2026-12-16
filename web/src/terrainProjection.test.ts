import { describe, expect, it, vi } from 'vitest';
import { adaptiveSurfacePath, geographicSegmentPoint, surfaceArc, surfacePathPoint, surfaceTrail, TerrainProjector, traceSurfacePath } from './terrainProjection';
import type { EndpointV2 } from './types';

const endpoint = (lng: number, lat: number): EndpointV2 => ({ id: `${lng}:${lat}`, label: 'Synthetic', lng, lat });
const segment = { routeId: 'synthetic', from: endpoint(-116, 51), to: endpoint(-115, 51) };

describe('terrain-aware packet geometry', () => {
  it('reuses flat endpoints across packet heads and station wakes until the camera changes', () => {
    const project = vi.fn(([x, y]: [number, number]) => ({ x, y }));
    const projection = new TerrainProjector({ project });
    projection.projectSegment(segment);
    projection.projectEndpoint(segment.from);
    projection.projectEndpoint(segment.to);
    expect(project).toHaveBeenCalledTimes(2);
    projection.reset();
    projection.projectEndpoint(segment.from);
    expect(project).toHaveBeenCalledTimes(3);
  });

  it('keeps clipped intervals empty and never mutates shared samples while trimming a trail', () => {
    const path = [
      { x: 0, y: 0, progress: 0 }, { x: 20, y: 0, progress: .2 },
      { x: 80, y: 0, progress: .8, breakBefore: true }, { x: 100, y: 0, progress: 1 },
    ].map(point => Object.freeze(point));
    expect(surfacePathPoint(path, .2).x).toBe(20);
    expect(surfacePathPoint(path, .5).visible).toBe(false);
    expect(surfaceTrail(path, .5, 40)).toEqual([]);
    expect(surfaceTrail(path, .8, 40).map(p => p.x)).toEqual([80]);
    expect(surfaceTrail(path, 1, 100).map(p => p.x)).toEqual([80, 100]);
    expect(surfaceTrail(path, 1, Infinity).map(p => p.x)).toEqual([0, 20, 80, 100]);
    expect(surfacePathPoint(path.slice(2), .3).visible).toBe(false);
  });

  it('does not draw from a hidden or invalid sample to the next visible point', () => {
    const context = { beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn() };
    for (const hidden of [{ x: -100, y: -100, visible: false }, { x: NaN, y: 0 }]) {
      const path = [{ x: 0, y: 0 }, hidden, { x: 50, y: 0 }];
      traceSurfacePath(context as unknown as CanvasRenderingContext2D, path);
      expect(surfacePathPoint(path, .75).visible).toBe(false);
      expect(context.lineTo).not.toHaveBeenCalled();
    }
    expect(context.moveTo).toHaveBeenCalledTimes(4);
  });

  it('keeps the flat path to two projections and samples intervening terrain in 3D', () => {
    let terrain = false;
    const project = vi.fn(([lng, lat]: [number, number]) => ({
      x: (lng + 116) * 100,
      y: lat - (terrain ? 30 * Math.sin((lng + 116) * Math.PI) : 0),
    }));
    const projection = new TerrainProjector({ project, getTerrain: () => terrain ? { source: 'dem' } : null, getZoom: () => 10 });
    expect(projection.projectSegment(segment)).toEqual([{ x: 0, y: 51 }, { x: 100, y: 51 }]);
    expect(project).toHaveBeenCalledTimes(2);
    terrain = true;
    projection.reset();
    const path = projection.projectSegment(segment);
    expect(path.length).toBeGreaterThanOrEqual(5);
    expect(path.length).toBeLessThanOrEqual(65);
    expect(surfacePathPoint(path, 0.5)).toMatchObject({ x: 50, y: 21 });
    expect(path[0]).toMatchObject({ x: 0, y: 51 });
    expect(path.at(-1)!.y).toBeCloseTo(51);
  });
  it('never projects discarded midpoints below the subdivision limit', () => {
    const calls = vi.fn((t: number) => ({ x: t * 100_000, y: 0, position: t }));
    const path = adaptiveSurfacePath(calls);
    expect(path).toHaveLength(65);
    expect(calls).toHaveBeenCalledTimes(65);
    expect(path.every(point => point.position === point.progress)).toBe(true);
  });
  it('keeps packet timing independent of adaptive spacing and caps pathological relief', () => {
    const uneven = [{ x: 0, y: 0, progress: 0 }, { x: 10, y: 0, progress: 0.1 }, { x: 100, y: 0, progress: 1 }];
    expect(surfacePathPoint(uneven, 0.5).x).toBeCloseTo(50);
    const trail = surfaceTrail(uneven, 0.5, 20);
    expect(trail[0]!.x).toBeCloseTo(30);
    expect(trail.at(-1)!.x).toBeCloseTo(50);
    expect(trail.every((point) => point.progress === undefined)).toBe(true);
    expect(adaptiveSurfacePath((t) => ({ x: t * 100_000, y: Math.sin(t * 500) * 900 })).length).toBeLessThanOrEqual(65);
    expect(adaptiveSurfacePath(() => ({ x: NaN, y: 0 }))).toEqual([]);
  });

  it('reuses samples until the camera or DEM changes, and keys moved endpoints separately', () => {
    let offset = 0;
    const project = vi.fn(([x, y]: [number, number]) => ({ x: x + offset, y }));
    const projection = new TerrainProjector({ project, getTerrain: () => ({ source: 'dem' }), getZoom: () => 10 });
    const first = projection.projectSegment(segment);
    const calls = project.mock.calls.length;
    expect(projection.projectSegment(segment)).toBe(first);
    expect(project).toHaveBeenCalledTimes(calls);
    offset = 100;
    projection.reset();
    expect(projection.projectSegment(segment)[0]!.x).toBe(first[0]!.x + 100);
    expect(projection.projectSegment({ ...segment, to: endpoint(-114, 51) }).at(-1)!.x).toBe(-14);
  });

  it('interpolates the geographic route in Mercator space before projecting', () => {
    const [lng, lat] = geographicSegmentPoint(endpoint(-120, 40), endpoint(-100, 60), 0.5);
    expect(lng).toBe(-110);
    expect(lat).toBeCloseTo(51.0652, 3);
    expect(geographicSegmentPoint(segment.from, segment.to, -1)[0]).toBe(-116);
    expect(geographicSegmentPoint(segment.from, segment.to, 2)[0]).toBe(-115);
  });

  it('clips trail length along the terrain path, including the first frame and static traces', () => {
    const path = [{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }];
    const trail = surfaceTrail(path, 1, 15);
    expect(trail).toEqual([expect.objectContaining({ x: 0, y: 5 }), path[1], expect.objectContaining(path[2]!)]);
    const start = surfaceTrail(path, 0, 46);
    expect(start).toHaveLength(1);
    expect(surfacePathPoint(start, 0.7)).toMatchObject(path[0]!);
    expect(surfaceTrail(path, 0.75, Infinity)).toEqual([path[0], path[1], expect.objectContaining({ x: 5, y: 10 })]);
    expect(surfaceTrail(path, 2, 15)).toEqual(trail);
  });

  it('gives ground rings the local camera basis while clamping head scale', () => {
    const step = 360 * 8 / (512 * 2 ** 10);
    const projection = new TerrainProjector({
      getTerrain: () => ({ source: 'dem' }), getZoom: () => 10,
      project: ([lng, lat]) => ({ x: lng / step * 8, y: lat / step * -4 }),
    });
    const point = projection.projectEndpoint(endpoint(0, 0));
    expect(point.ground).toEqual([1, 0, 0, -0.5]);
    expect(point.scale).toBe(1);
    const context = { save: vi.fn(), transform: vi.fn(), arc: vi.fn(), restore: vi.fn() };
    surfaceArc(context as unknown as CanvasRenderingContext2D, point, 12);
    expect(context.transform).toHaveBeenCalledWith(1, 0, 0, -0.5, 0, -0);
    expect(context.arc).toHaveBeenCalledWith(0, 0, 12, 0, Math.PI * 2);
    expect(context.restore).toHaveBeenCalledOnce();
  });
});
