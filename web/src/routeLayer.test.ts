import { describe, expect, it, vi } from 'vitest';
import type { Feature, LineString } from 'geojson';
import { HistoricalRouteLayer, collapseCollinearPositions, historicalRouteVertices, terrainRefreshInterval, routeMayIntersectView, STROKE_VERTEX_FLOATS, terrainBatchSampler } from './routeLayer';

describe('historical route WebGL geometry', () => {
  it('does not compile or allocate strokes for a hidden history layer', () => {
    const layer = new HistoricalRouteLayer();
    const gl = { createShader: vi.fn(), createBuffer: vi.fn() };
    const map = { on: vi.fn(), off: vi.fn(), getTerrain: () => null, getContainer: () => document.createElement('div') };
    const args = [map, gl] as unknown as Parameters<HistoricalRouteLayer['onAdd']>;
    layer.onAdd(...args);
    layer.render(args[1], {} as Parameters<HistoricalRouteLayer['render']>[1]);
    layer.onRemove(...args);
    expect(gl.createShader).not.toHaveBeenCalled();
    expect(gl.createBuffer).not.toHaveBeenCalled();
  });
  it('only throttles terrain work during auto or economy motion', () => {
    expect(terrainRefreshInterval(true, 'economy')).toBeGreaterThan(terrainRefreshInterval(true, 'auto'));
    expect(terrainRefreshInterval(true, 'auto')).toBeGreaterThan(200);
    expect(terrainRefreshInterval(false, 'auto')).toBe(200);
    expect(terrainRefreshInterval(true, 'high')).toBe(200);
  });
  it('samples the currently drawn terrain at each point and after DEM arrival', () => {
    let loaded = false;
    const queries: [number, number][] = [];
    const sample = terrainBatchSampler({
      queryTerrainElevation: point => { queries.push(point); return loaded ? point[0] * 10 : null; },
    });
    expect(sample([1, 40])).toBe(0);
    loaded = true;
    expect(sample([1, 40])).toBe(10);
    expect(sample([2, 40])).toBe(20);
    expect(queries).toEqual([[1, 40], [1, 40], [2, 40]]);
  });
  it('removes redundant straight subdivisions without flattening relief or reversing a path', () => {
    expect(collapseCollinearPositions([[0, 0, 0], [0.5, 0.5, 0.5], [1, 1, 1]])).toEqual([[0, 0, 0], [1, 1, 1]]);
    expect(collapseCollinearPositions([[0, 0, 0], [0.5, 0.5, 0.6], [1, 1, 1]])).toHaveLength(3);
    expect(collapseCollinearPositions([[0, 0, 0], [1, 0, 0], [0.5, 0, 0]])).toHaveLength(3);
  });
  it('keeps both directions across the seam without drawing a chord through Greenwich', () => {
    for (const direction of [-1, 1]) {
      const a = [179 * direction, 38] as const, b = [-179 * direction, 42] as const;
      expect(routeMayIntersectView(a, b, [179.9, 39.9, -179.9, 40.1])).toBe(true);
      expect(routeMayIntersectView(a, b, [-0.1, 39.9, 0.1, 40.1])).toBe(false);
    }
  });
  it('culls distant terrain work but keeps crossing routes and date-line views', () => {
    expect(routeMayIntersectView([-123, 49], [-122, 49], [-81, 43, -79, 44])).toBe(false);
    expect(routeMayIntersectView([-82, 43.5], [-78, 43.5], [-81, 43, -79, 44])).toBe(true);
    expect(routeMayIntersectView([-179, 40], [-177, 41], [175, 39, 185, 42])).toBe(true);
    expect(routeMayIntersectView([179, 40], [180, 41], [-185, 39, -175, 42])).toBe(true);
    expect(routeMayIntersectView([0, 40], [1, 41], [175, 39, -175, 42])).toBe(false);
    expect(routeMayIntersectView([10, 40], [-169, 40], [170, 39, -160, 41])).toBe(true);
  });
  it('keeps one exact line segment for every route', () => {
    const routes: Feature<LineString>[] = [
      route('a', [[-0.13, 51.51], [18.42, -33.93]], '#54d7c6', 0),
      route('b', [[103.82, 1.35], [151.21, -33.87]], '#f0ca54', 3),
    ];

    const vertices = historicalRouteVertices(routes);

    expect(vertices).toHaveLength(routes.length * 6 * STROKE_VERTEX_FLOATS);
    expect(Array.from({length:6},(_,i)=>[vertices[i*STROKE_VERTEX_FLOATS+6],vertices[i*STROKE_VERTEX_FLOATS+7]])).toEqual([[0,-1],[1,-1],[1,1],[0,-1],[1,1],[0,1]]);
    for(let i=1;i<6;i++) {
      expect(vertices.slice(i*STROKE_VERTEX_FLOATS,i*STROKE_VERTEX_FLOATS+6)).toEqual(vertices.slice(0,6));
      expect(vertices.slice(i*STROKE_VERTEX_FLOATS+8,(i+1)*STROKE_VERTEX_FLOATS)).toEqual(vertices.slice(8,STROKE_VERTEX_FLOATS));
    }
    expect(vertices[12]).toBe(0);
    expect(vertices[6 * STROKE_VERTEX_FLOATS + 12]).toBe(3);
    expect([...vertices].every(Number.isFinite)).toBe(true);
    expect(routes[0]?.geometry.coordinates).toEqual([[-0.13, 51.51], [18.42, -33.93]]);
  });
  it('splits date-line routes into short strokes', () => {
    const vertices = historicalRouteVertices([route('seam', [[179, 40], [-179, 41]], '#4de7c4', 1)]);
    expect(vertices).toHaveLength(12 * STROKE_VERTEX_FLOATS);
    for (let i = 0; i < vertices.length; i += STROKE_VERTEX_FLOATS) expect(Math.abs(vertices[i]! - vertices[i + 3]!)).toBeLessThan(0.01);
  });
});

function route(
  id: string,
  coordinates: LineString['coordinates'],
  color: string,
  windowBand: number,
): Feature<LineString> {
  return {
    type: 'Feature',
    id,
    geometry: { type: 'LineString', coordinates },
    properties: { color, opacity: 0.7, windowBand },
  };
}
