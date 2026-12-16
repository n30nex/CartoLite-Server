import type { EndpointV2, RouteSegmentView } from './types';
import { longitudeDelta, routeCoordinate } from './worldGeometry';

export interface SurfacePoint {
  x: number;
  y: number;
  scale?: number;
  /** Geographic progress, independent of adaptive sample spacing. */
  progress?: number;
  breakBefore?: boolean;
  ground?: readonly [number, number, number, number];
  visible?: boolean;
}

interface TerrainMap {
  project(coordinates: [number, number]): { x: number; y: number };
  getTerrain?(): { source: string } | null;
  getZoom?(): number;
}

const radians = Math.PI / 180;
const outsideCamera: SurfacePoint = { x: -1_000_000, y: -1_000_000, scale: 1, visible: false };

export function geographicSegmentPoint(from: EndpointV2, to: EndpointV2, progress: number): [number, number] {
  return routeCoordinate([from.lng, from.lat], [to.lng, to.lat], progress);
}

export class TerrainProjector {
  #points = new Map<string, SurfacePoint>();
  #paths = new Map<string, readonly SurfacePoint[]>();

  constructor(private readonly map: TerrainMap) {}

  enabled(): boolean { return Boolean(this.map.getTerrain?.()); }
  project(coordinates: [number, number]): SurfacePoint {
    const point = this.map.project(coordinates);
    return Number.isFinite(point.x + point.y) ? point : outsideCamera;
  }

  reset(): void {
    this.#points.clear();
    this.#paths.clear();
  }

  projectEndpoint(endpoint: EndpointV2): SurfacePoint {
    const key = `${endpoint.lng}:${endpoint.lat}`;
    const cached = this.#points.get(key);
    if (cached) return cached;
    const point: SurfacePoint = this.project([endpoint.lng, endpoint.lat]);
    if (this.#points.size >= 1024) this.#points.delete(this.#points.keys().next().value!);
    this.#points.set(key, point);
    if (!this.enabled() || point.visible === false) return point;
    const step = 360 * 8 / (512 * 2 ** (this.map.getZoom?.() ?? 0));
    const eastSign = endpoint.lng + step > 180 ? -1 : 1;
    const latitudeStep = step * Math.cos(endpoint.lat * radians);
    const northSign = endpoint.lat + latitudeStep > 85.051129 ? -1 : 1;
    const east = this.project([endpoint.lng + step * eastSign, endpoint.lat]);
    const north = this.project([endpoint.lng, endpoint.lat + latitudeStep * northSign]);
    const ground = [(east.x - point.x) / (8 * eastSign), (east.y - point.y) / (8 * eastSign), (north.x - point.x) / (8 * northSign), (north.y - point.y) / (8 * northSign)] as const;
    if (ground.every(Number.isFinite) && Math.max(...ground.map(Math.abs)) < 4) {
      point.ground = ground;
      point.scale = Math.max(0.55, Math.min(1.45, Math.hypot(ground[0], ground[1])));
    }
    return point;
  }

  projectSegment(segment: RouteSegmentView): readonly SurfacePoint[] {
    const { from, to } = segment;
    const key = `${from.lng}:${from.lat}:${to.lng}:${to.lat}`;
    const cached = this.#paths.get(key);
    if (cached) return cached;
    const delta = longitudeDelta(from.lng, to.lng);
    const endLongitude = from.lng + delta;
    if (Math.abs(endLongitude) > 180) {
      const boundary = Math.sign(endLongitude) * 180;
      const crossing = (boundary - from.lng) / delta;
      const section = (start: number, end: number, wrapped: boolean): SurfacePoint[] => {
        const sample = (local: number): SurfacePoint => {
          const t = start + (end - start) * local;
          const [lng, lat] = geographicSegmentPoint(from, to, t);
          return this.projectEndpoint({ ...from, lng: wrapped ? lng - Math.sign(boundary) * 360 : lng, lat });
        };
        const points = this.enabled() ? adaptiveSurfacePath(sample, 3) : [{ ...sample(0), progress: 0 }, { ...sample(1), progress: 1 }];
        return points.map((point) => ({ ...point, progress: start + (end - start) * point.progress! }));
      };
      const left = section(0, crossing, false);
      const right = section(crossing, 1, true);
      if (right[0]) right[0].breakBefore = true;
      const points = [...left, ...right];
      if (this.#paths.size >= 1024) this.#paths.delete(this.#paths.keys().next().value!);
      this.#paths.set(key, points);
      return points;
    }
    const first = this.projectEndpoint(from);
    const last = this.projectEndpoint({ ...to, lng: endLongitude });
    const points = this.enabled() ? adaptiveSurfacePath((t) => {
      const point = t === 0 ? first : t === 1 ? last : this.project(geographicSegmentPoint(from, to, t));
      return { ...point, progress: t, scale: (first.scale ?? 1) + ((last.scale ?? 1) - (first.scale ?? 1)) * t };
    }) : [first, last];
    if (this.#paths.size >= 1024) this.#paths.delete(this.#paths.keys().next().value!);
    this.#paths.set(key, points);
    return points;
  }
}

/** Four seed intervals catch relief away from the midpoint; subdivision is capped at 65 vertices. */
export function adaptiveSurfacePath<T extends SurfacePoint>(project: (progress: number) => T, maxDepth = 4, seeds: 2 | 4 = 4): Array<T & {progress: number}> {
  const depthLimit = Number.isFinite(maxDepth) ? Math.max(0, Math.min(4, Math.floor(maxDepth))) : 4;
  type Vertex = T & { progress: number };
  const sample = (t: number): Vertex => ({ ...project(t), progress: t });
  const points: Vertex[] = [];
  const split = (a: Vertex, b: Vertex, depth: number): void => {
    // A terminal interval cannot be subdivided. Avoid projecting a midpoint
    // which will never be emitted or used to position a packet.
    if (depth >= depthLimit) { points.push(b); return; }
    const m = sample((a.progress + b.progress) / 2);
    const error = Math.hypot(m.x - (a.x + b.x) / 2, m.y - (a.y + b.y) / 2);
    if (Number.isFinite(error) && (error > 1.5 || Math.hypot(b.x - a.x, b.y - a.y) > 160)) {
      split(a, m, depth + 1);
      split(m, b, depth + 1);
    } else points.push(b);
  };
  let a = sample(0);
  points.push(a);
  for (let index = 1; index <= seeds; index += 1) {
    const b = sample(index / seeds);
    split(a, b, 0);
    a = b;
  }
  return points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)) ? points : [];
}

function fraction(points: readonly SurfacePoint[], index: number): number {
  return points[index]!.progress ?? index / Math.max(1, points.length - 1);
}

function interpolatePoint(from: SurfacePoint, to: SurfacePoint, t: number): SurfacePoint {
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t,
    scale: (from.scale ?? 1) + ((to.scale ?? 1) - (from.scale ?? 1)) * t };
}

export function visibleSample(point: SurfacePoint): boolean {
  return point.visible !== false && Number.isFinite(point.x) && Number.isFinite(point.y);
}

export function surfacePathPoint(points: readonly SurfacePoint[], progress: number): SurfacePoint {
  if (!points.length || !Number.isFinite(progress)) return outsideCamera;
  progress = Math.max(0, Math.min(1, progress));
  if (points.length === 1) {
    const only = points[0]!;
    return visibleSample(only) && (only.progress === undefined || Math.abs(progress - only.progress) < 1e-6) ? only : outsideCamera;
  }
  if (progress < fraction(points, 0) || progress > fraction(points, points.length - 1)) return outsideCamera;
  let index = 0;
  // At a date-line seam two distinct projected points share the same time.
  // Choose the departing side, but never interpolate through a clipped interval.
  while (index < points.length - 1 && fraction(points, index + 1) <= progress) index += 1;
  const from = points[index]!;
  if (!visibleSample(from)) return outsideCamera;
  if (fraction(points, index) === progress || index === points.length - 1) return from;
  const to = points[index + 1]!;
  if (to.breakBefore || !visibleSample(to)) return outsideCamera;
  const t = (progress - fraction(points, index)) / Math.max(0.000001, fraction(points, index + 1) - fraction(points, index));
  return interpolatePoint(from, to, t);
}

export function surfaceTrail(points: readonly SurfacePoint[], progress: number, maxLength: number, head = surfacePathPoint(points, progress)): SurfacePoint[] {
  progress = Math.max(0, Math.min(1, progress));
  if (!visibleSample(head)) return [];
  const trail = [head];
  let remaining = maxLength;
  let start = points.length - 1;
  while (start > 0 && fraction(points, start) > progress) start -= 1;
  for (let index = start; index >= 0 && remaining > 0; index -= 1) {
    const next = points[index]!;
    const previous = trail[trail.length - 1]!;
    if (!visibleSample(next)) break;
    if (previous === next) continue;
    if (previous.breakBefore) {
      if (Number.isFinite(maxLength)) break;
      trail.push(next);
      continue;
    }
    const distance = Math.hypot(next.x - previous.x, next.y - previous.y);
    if (distance < 0.001) {
      // Projected vertices are cached and shared by animation and sound.
      if (next.breakBefore) trail[trail.length - 1] = { ...previous, breakBefore: true };
      continue;
    }
    trail.push(distance > remaining ? interpolatePoint(previous, next, remaining / distance) : next);
    remaining -= distance;
  }
  return trail.reverse().map((point) => {
    if (point.progress === undefined) return point;
    const local = { ...point };
    delete local.progress;
    return local;
  });
}

export function traceSurfacePath(context: CanvasRenderingContext2D, points: readonly SurfacePoint[]): void {
  context.beginPath();
  let start = true;
  for (const point of points) {
    if (!visibleSample(point)) { start = true; continue; }
    if (start || point.breakBefore) context.moveTo(point.x, point.y);
    else context.lineTo(point.x, point.y);
    start = false;
  }
}

export function surfaceArc(context: CanvasRenderingContext2D, point: SurfacePoint, radius: number): void {
  if (!point.ground) { context.arc(point.x, point.y, radius, 0, Math.PI * 2); return; }
  context.save();
  context.transform(...point.ground, point.x, point.y);
  context.arc(0, 0, radius, 0, Math.PI * 2);
  context.restore();
}
