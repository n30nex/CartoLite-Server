import { showLinkProgress } from './linkProfile';
import { mapEffects } from './gpuEffects';
import { drawGroundRipple, drawPacketCore, drawTrailGlints } from './liveGlints';
import { stableHash as stableVisualHash } from './trafficVisuals';
import { canvasColorWithAlpha as withAlpha, displayColor, displayPreferences, displayResidueAge, lightScene, lineDash, residueLifetime, prefersReducedMotion, effectStrength } from './displayPreferences';
import type * as maplibregl from 'maplibre-gl';
import type { EndpointV2, ObserverPacketEventV2, PacketView, RoutePacketView, RouteSegmentView } from './types';
import { TerrainProjector, surfaceArc, surfacePathPoint, surfaceTrail, traceSurfacePath, visibleSample, type SurfacePoint } from './terrainProjection';
import {
  normalizePacketKind,
  packetSignature,
  payloadColor,
  type PacketSignature,
} from './trafficVisuals';

export { payloadColor } from './trafficVisuals';

export const SINGLE_HOP_MS = 2100;
export const MIN_ROUTE_MS = 1300;
export const MAX_ROUTE_MS = 3200;
export const AFTERGLOW_MS = 1200;
export const RESIDUE_MS = 45_000;
export const RESIDUE_REDRAW_MS = 250;
export const SOURCE_IGNITION_MS = 160;
export const RELAY_SPARK_MS = 260;
export const DESTINATION_BLOOM_MS = 440;
export const OBSERVER_PING_MS = 1200;
export const RESIDUE_HOT_MS = 4_500;
export const MAX_ACTIVE_EFFECTS = 32;
export const MAX_RESIDUE = 480;
export const LOW_POWER_MAX_ACTIVE_EFFECTS = 16;
export const LOW_POWER_MAX_RESIDUE = 240;
export const NODE_WAKE_MS = 6_000;
export const MAX_NODE_WAKES = 160;
export const LOW_POWER_MAX_NODE_WAKES = 72;
export const LONG_HAUL_MIN_KM = 75;

const EARTH_RADIUS_KM = 6371.0088;
const MIN_SEGMENT_KM = 0.025;
const DISTANCE_SATURATION_KM = 300;
const EXTRA_HOP_MS = 110;

export type VisualQuality = 'full' | 'balanced' | 'low';

export interface StationPulse {
  nodeID: string;
  endpoint: EndpointV2;
  kind: 'source' | 'relay' | 'arrival';
  start: number;
  duration: number;
}

function sharesRelay(previous: RouteSegmentView | undefined, next: RouteSegmentView | undefined): boolean {
  return !!previous && !!next && previous.to.id === next.from.id
    && previous.to.lat === next.from.lat && previous.to.lng === next.from.lng;
}

/** End-to-end cues require a continuous chain of confirmed hops. */
export function continuousRoute(segments: readonly RouteSegmentView[]): boolean {
  return segments.length > 0 && segments.every((segment, i) => i === 0 || sharesRelay(segments[i - 1], segment));
}

// Schedule once on receipt against the same geographical weights as routeMotion.
// A gap between confirmed sections gets separate arrival and source cues.
export function stationPulses(segments: readonly RouteSegmentView[], weights: readonly number[], duration: number): StationPulse[] {
  const pulses: StationPulse[] = [];
  let boundary = 0;
  for (let i = 0; i < segments.length; i++) {
    const { from, to } = segments[i]!;
    if (!sharesRelay(segments[i - 1], segments[i])) {
      pulses.push({ nodeID: from.id, endpoint: from, kind: 'source', start: boundary * duration, duration: SOURCE_IGNITION_MS });
    }
    boundary += weights[i]!;
    const relay = sharesRelay(segments[i], segments[i + 1]);
    pulses.push({
      nodeID: to.id, endpoint: to, kind: relay ? 'relay' : 'arrival',
      start: i === segments.length - 1 ? duration : boundary * duration,
      duration: relay ? RELAY_SPARK_MS : DESTINATION_BLOOM_MS,
    });
  }
  return pulses;
}

interface ActiveRoute {
  packet: RoutePacketView;
  color: string;
  signature: PacketSignature;
  started: number;
  duration: number;
  weights: number[];
  pulses: StationPulse[];
  arrivals: number[];
  glintSeed: number;
  completedSegments: number;
  longHaul: boolean;
  motion: RouteMotion;
  staticOnly?: boolean;
}

interface ActiveObserver {
  packet: ObserverPacketEventV2;
  color: string;
  signature: PacketSignature;
  started: number;
}

interface Residue {
  segment: RouteSegmentView;
  color: string;
  signature: PacketSignature;
  addedAt: number;
  longHaul: boolean;
}

export interface PacketAnimationEmphasis {
  longHaul?: boolean;
}

interface NodeWake {
  endpoint: EndpointV2;
  color: string;
  signature: PacketSignature;
  addedAt: number;
}

export type ScreenPoint = SurfacePoint;

export interface PacketTrail {
  tail: ScreenPoint;
  head: ScreenPoint;
  length: number;
  points?: readonly ScreenPoint[];
}

export interface RouteMotion {
  segmentIndex: number;
  localProgress: number;
  completedSegments: number;
}

export interface ResidueStyle {
  life: number;
  bloomOpacity: number;
  coreOpacity: number;
  bloomWidth: number;
  coreWidth: number;
  hot: number;
}

export function packetDuration(hops: number, totalDistanceKm?: number): number {
  const hopCount = Math.max(1, Math.floor(hops));
  if (totalDistanceKm === undefined) {
    return Math.min(MAX_ROUTE_MS, SINGLE_HOP_MS + Math.max(0, hopCount - 1) * 360);
  }
  const distance = Math.max(0, Number.isFinite(totalDistanceKm) ? totalDistanceKm : 0);
  const distanceProgress = Math.sqrt(Math.min(1, distance / DISTANCE_SATURATION_KM));
  const distanceDuration = MIN_ROUTE_MS + (MAX_ROUTE_MS - MIN_ROUTE_MS) * distanceProgress;
  return Math.round(Math.min(MAX_ROUTE_MS, distanceDuration + Math.max(0, hopCount - 1) * EXTRA_HOP_MS));
}

export function geographicDistanceKm(from: EndpointV2, to: EndpointV2): number {
  const latitudeA = degreesToRadians(from.lat);
  const latitudeB = degreesToRadians(to.lat);
  const latitudeDelta = latitudeB - latitudeA;
  const longitudeDelta = degreesToRadians(to.lng - from.lng);
  const sinLatitude = Math.sin(latitudeDelta / 2);
  const sinLongitude = Math.sin(longitudeDelta / 2);
  const haversine = sinLatitude * sinLatitude + Math.cos(latitudeA) * Math.cos(latitudeB) * sinLongitude * sinLongitude;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(Math.max(0, 1 - haversine)));
}

export function packetEndpointDistanceKm(packet: PacketView): number {
  if (packet.mode !== 'route' || !continuousRoute(packet.segments)) return 0;
  const first = packet.segments[0]!;
  const last = packet.segments[packet.segments.length - 1]!;
  return geographicDistanceKm(first.from, last.to);
}

export function potentialLongHaulPacket(packet: PacketView): boolean {
  return packetEndpointDistanceKm(packet) >= LONG_HAUL_MIN_KM;
}

export function segmentTravelWeights(segments: readonly RouteSegmentView[]): number[] {
  return routeTiming(segments).weights;
}

/** Measure each hop once. The spacing floor applies only to relative travel time. */
export function routeTiming(segments: readonly RouteSegmentView[]): { weights: number[]; duration: number } {
  const weights: number[] = [];
  let totalKm = 0;
  let totalWeight = 0;
  for (const segment of segments) {
    const distance = geographicDistanceKm(segment.from, segment.to);
    const weight = Number.isFinite(distance) ? Math.max(MIN_SEGMENT_KM, distance) : MIN_SEGMENT_KM;
    totalKm += distance;
    totalWeight += weight;
    weights.push(weight);
  }
  for (let i = 0; i < weights.length; i++) weights[i] = weights[i]! / totalWeight;
  return { weights, duration: segments.length ? packetDuration(segments.length, totalKm) : 0 };
}

export function routeDistanceKm(segments: readonly RouteSegmentView[]): number {
  return segments.reduce((total, segment) => total + geographicDistanceKm(segment.from, segment.to), 0);
}

export function routeDuration(segments: readonly RouteSegmentView[]): number {
  if (segments.length === 0) return 0;
  return packetDuration(segments.length, routeDistanceKm(segments));
}

export function interpolateScreenPoint(from: ScreenPoint, to: ScreenPoint, progress: number): ScreenPoint {
  const amount = clamp(progress);
  return {
    x: from.x + (to.x - from.x) * amount,
    y: from.y + (to.y - from.y) * amount,
  };
}

export function packetTrail(from: ScreenPoint, head: ScreenPoint, maxLength = 42): PacketTrail {
  const deltaX = head.x - from.x;
  const deltaY = head.y - from.y;
  const distance = Math.hypot(deltaX, deltaY);
  const length = Math.min(Math.max(0, maxLength), distance);
  if (distance <= 0.01) return { tail: { ...head }, head: { ...head }, length: 0 };
  return {
    tail: {
      x: head.x - deltaX / distance * length,
      y: head.y - deltaY / distance * length,
    },
    head: { ...head },
    length,
  };
}

export function visualQuality(lowPower: boolean, activeRoutes: number, activeObservers = 0): VisualQuality {
  const active = Math.max(0, activeRoutes) + Math.max(0, activeObservers);
  if (lowPower || active > 24) return 'low';
  if (active > 10) return 'balanced';
  return 'full';
}

export function segmentNearViewport(
  from: ScreenPoint,
  to: ScreenPoint,
  width: number,
  height: number,
  margin = Math.max(width, height) * 0.25
): boolean {
  return visibleSample(from) && visibleSample(to)
    && Math.max(from.x, to.x) >= -margin
    && Math.min(from.x, to.x) <= width + margin
    && Math.max(from.y, to.y) >= -margin
    && Math.min(from.y, to.y) <= height + margin;
}

export function shouldRefreshResidueCache(
  lastUpdatedAt: number,
  now: number,
  projectionDirty: boolean,
  contentDirty: boolean,
  interval = RESIDUE_REDRAW_MS,
): boolean {
  return projectionDirty || contentDirty || now - lastUpdatedAt >= interval;
}

export function routeMotion(weights: readonly number[], elapsed: number, duration: number): RouteMotion {
  if (weights.length === 0) return { segmentIndex: -1, localProgress: 0, completedSegments: 0 };
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  const progress = duration <= 0 ? 1 : clamp(elapsed / duration);
  let boundary = 0;
  let completedSegments = 0;
  for (const rawWeight of weights) {
    const weight = total > 0 ? Math.max(0, rawWeight) / total : 1 / weights.length;
    boundary += weight;
    if (boundary <= progress + Number.EPSILON * 8) completedSegments += 1;
    else break;
  }
  if (completedSegments >= weights.length) {
    return { segmentIndex: weights.length - 1, localProgress: 1, completedSegments: weights.length };
  }
  const segmentIndex = completedSegments;
  const segmentWeight = total > 0 ? Math.max(0, weights[segmentIndex] ?? 0) / total : 1 / weights.length;
  const segmentStart = boundary - segmentWeight;
  const localProgress = segmentWeight > 0 ? clamp((progress - segmentStart) / segmentWeight) : 1;
  return { segmentIndex, localProgress, completedSegments };
}

export function pulseTiming(age: number, duration: number): { progress: number; opacity: number } {
  if (age < 0 || age > duration || duration <= 0) return { progress: clamp(age / Math.max(1, duration)), opacity: 0 };
  const progress = clamp(age / duration);
  return { progress, opacity: Math.sin(Math.PI * progress) };
}

export function observerRadius(age: number): number {
  return 8 + clamp(Math.max(0, age) / OBSERVER_PING_MS) * 24;
}

export function nodeWakeLife(age: number): number {
  return Math.pow(1 - clamp(Math.max(0, age) / NODE_WAKE_MS), 2.4);
}

export function nodeWakeRadius(age: number, signature: PacketSignature, reducedMotion = false): number {
  if (reducedMotion) return 10;
  const life = nodeWakeLife(age);
  return 7 + (1 - life) * (signature === 'ripple' ? 24 : 15);
}

export function residueLife(age: number): number {
  const progress = clamp(Math.max(0, age) / RESIDUE_MS);
  return Math.pow(1 - progress, 2.15);
}

export function residueStyle(age: number): ResidueStyle {
  const life = residueLife(age);
  const hot = 1 - clamp(Math.max(0, age) / RESIDUE_HOT_MS);
  const widthLife = Math.sqrt(life);
  return {
    life,
    bloomOpacity: life * (0.12 + hot * 0.12),
    coreOpacity: life * (0.34 + hot * 0.48),
    bloomWidth: 1.4 + widthLife * 5.2,
    coreWidth: 0.65 + widthLife * 1.75,
    hot,
  };
}

export function residueSparkleProgress(seed: string, age: number, index: number): number {
  const phase = (stableVisualHash(`${seed}|${index}`) % 1000) / 1000;
  const speed = 0.000055 + Math.max(0, index) * 0.000009;
  return (phase + Math.max(0, age) * speed) % 1;
}

export function capNewest<T>(items: readonly T[], limit: number): T[] {
  const kept = Math.max(0, Math.floor(limit));
  return kept === 0 ? [] : items.slice(-kept);
}

/** Hops can land out of order. Compact only once an item actually expires. */
export function expireDecorations<T extends { addedAt: number }>(items: T[], now: number, lifetime: number): boolean {
  let kept = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (now - item.addedAt >= lifetime) continue;
    if (kept !== i) items[kept] = item;
    kept++;
  }
  if (kept === items.length) return false;
  items.length = kept;
  return true;
}

// Native private members keep renderer internals minifiable without renaming public/browser APIs.
export class PacketAnimator {
  readonly projection: TerrainProjector;
  readonly #gpu: ReturnType<typeof mapEffects>;
  readonly #context: CanvasRenderingContext2D;
  readonly #residueCanvas: HTMLCanvasElement;
  readonly #residueContext: CanvasRenderingContext2D;
  readonly #reducedMotionQuery: MediaQueryList;
  readonly #lowPowerQuery: MediaQueryList;
  private activeRoutes: ActiveRoute[] = [];
  #activeObservers: ActiveObserver[] = [];
  private residue: Residue[] = [];
  #nodeWakes: NodeWake[] = [];
  #frameId = 0;
  #residueTimer?: number;
  #paused = false;
  #reducedMotion: boolean;
  #lowPower: boolean;
  #reducedModeStartedAt = Number.NEGATIVE_INFINITY;
  #residueProjectionDirty = true;
  #residueContentDirty = true;
  #residueCacheUpdatedAt = Number.NEGATIVE_INFINITY;
  #dpr = 1;
  #scheduledWakeCount = 0;
  #presentationGlow = 1;
  #frameSink?: (canvas?: HTMLCanvasElement) => void;
  #appliedQuality?: VisualQuality;

  constructor(private readonly map: maplibregl.Map, private readonly canvas: HTMLCanvasElement) {
    this.projection = new TerrainProjector(map);
    this.#gpu = mapEffects(map);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas2D is unavailable');
    this.#context = context;
    this.#residueCanvas = canvas.ownerDocument.createElement('canvas');
    const residueContext = this.#residueCanvas.getContext('2d');
    if (!residueContext) throw new Error('Canvas2D residue cache is unavailable');
    this.#residueContext = residueContext;
    this.#reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.#lowPowerQuery = window.matchMedia('(max-width: 620px), (pointer: coarse)');
    this.#reducedMotion = prefersReducedMotion();
    this.#lowPower = this.#lowPowerQuery.matches;
    if (this.#reducedMotion) this.#reducedModeStartedAt = performance.now();
    this.#updateMotionMode();
    this.draw = this.draw.bind(this);
    this.resize = this.resize.bind(this);
    this.#reducedMotionQuery.addEventListener('change', this.#handleReducedMotionChange);
    this.#lowPowerQuery.addEventListener('change', this.#handleLowPowerChange);
    this.map.on('resize', this.resize);
    this.map.on('move', this.#handleMapMove);
    this.map.on('moveend', this.#handleMapMove);
    this.map.on('terrain', this.#handleMapMove);
    this.map.on('sourcedata', this.#handleTerrainData);
    this.resize();
  }

  add(packet: PacketView, emphasis: PacketAnimationEmphasis = {}): void {
    if (this.#paused || !this.#packetNearViewport(packet)) return;
    const longHaul = !!emphasis.longHaul && packet.mode === 'route' && continuousRoute(packet.segments);
    const color = payloadColor(packet.payloadType);
    const kind = normalizePacketKind(packet.payloadType);
    const signature = packetSignature(packet.payloadType);
    const started = performance.now();
    this.canvas.dataset.lastPacketKind = kind;
    this.canvas.dataset.lastSignature = signature;
    this.canvas.dataset.lastPacketRange = longHaul ? 'long-haul' : 'standard';
    if (packet.mode === 'route') {
      if (packet.segments.length === 0) return;
      const { weights, duration } = routeTiming(packet.segments);
      const pulses = stationPulses(packet.segments, weights, duration);
      const route: ActiveRoute = {
        packet,
        color,
        signature,
        started,
        duration, weights, pulses,
        arrivals: pulses.filter(pulse => pulse.kind !== 'source').map(pulse => pulse.start),
        glintSeed: stableVisualHash(packet.id),
        completedSegments: 0,
        motion: { segmentIndex: 0, localProgress: 0, completedSegments: 0 },
        longHaul,
      };
      if (this.#reducedMotion) {
        route.staticOnly = true;
        route.completedSegments = packet.segments.length;
        for (const segment of packet.segments) {
          this.residue.push({ segment, color, signature, addedAt: started, longHaul });
        }
        for (const pulse of pulses) this.#addNodeWake(pulse.endpoint, color, signature, started);
        this.#residueContentDirty = true;
      } else {
        // Animated wakes are drawn separately. A departure changes no completed trail.
        this.#addNodeWake(packet.segments[0]!.from, color, signature, started);
      }
      this.activeRoutes.push(route);
    } else {
      this.#activeObservers.push({ packet, color, signature, started });
    }
    this.#trimDecorations();
    this.#updateMotionMode();
    this.#requestFrame();
  }

  /** Presentation only; never changes packet progression or audio. */
  setPresentationGlow(scale: number): void { this.#presentationGlow = Math.max(0, Math.min(2, Number.isFinite(scale) ? scale : 1)); this.#residueContentDirty = true; this.#requestFrame(); }
  #glow(): number { return Math.min(1,displayPreferences().glow * this.#presentationGlow); }

  setFrameSink(sink?: (canvas?: HTMLCanvasElement) => void): void { this.#frameSink = sink; }

  setPaused(paused: boolean): void {
    this.#paused = paused;
    if (paused) {
      this.activeRoutes = [];
      this.#activeObservers = [];
      this.residue = [];
      this.#nodeWakes = [];
      this.projection.reset();
      this.#residueContentDirty = true;
      window.cancelAnimationFrame(this.#frameId);
      if (this.#residueTimer !== undefined) window.clearTimeout(this.#residueTimer);
      this.#frameId = 0;
      this.#residueTimer = undefined;
      this.#updateMotionMode();
      this.canvas.dataset.activeCount = '0';
      this.canvas.dataset.residueCount = '0';
      this.#clearCanvas();
      this.#frameSink?.();
      this.#gpu.batch.clear(); this.#gpu.flush();
      this.#clearResidueCanvas();
    } else {
      this.#requestFrame();
    }
  }

  refreshAppearance(): void {
    this.#handleReducedMotionChange({ matches: prefersReducedMotion() } as MediaQueryListEvent);
    this.#updateMotionMode();
    this.#residueContentDirty = true;
    this.#residueProjectionDirty = true;
    this.canvas.dataset.routePreset = displayPreferences().preset;
    this.#requestFrame();
  }

  destroy(): void {
    this.setPaused(true);
    this.#reducedMotionQuery.removeEventListener('change', this.#handleReducedMotionChange);
    this.#lowPowerQuery.removeEventListener('change', this.#handleLowPowerChange);
    this.map.off('resize', this.resize);
    this.map.off('move', this.#handleMapMove);
    this.map.off('moveend', this.#handleMapMove);
    this.map.off('terrain', this.#handleMapMove);
    this.map.off('sourcedata', this.#handleTerrainData);
    this.projection.reset();
    this.#gpu.destroy();
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(this.#qualityMode() === 'low' ? 1.25 : 1.5, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.floor(rect.width * dpr));
    const height = Math.max(1, Math.floor(rect.height * dpr));
    this.canvas.dataset.pixelRatio = String(dpr);
    if (this.#dpr === dpr && this.canvas.width === width && this.canvas.height === height) return;
    this.projection.reset();
    this.#dpr = dpr;
    this.canvas.width = width;
    this.canvas.height = height;
    this.#residueCanvas.width = width;
    this.#residueCanvas.height = height;
    this.#context.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);
    this.#residueContext.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);
    this.#residueProjectionDirty = true;
    this.#residueContentDirty = true;
    this.#requestFrame();
  }

  #handleReducedMotionChange = (event: MediaQueryListEvent): void => {
    const reduced = displayPreferences().motion === 'system' ? event.matches : prefersReducedMotion();
    if (this.#reducedMotion === reduced) return;
    const now = performance.now();
    this.#reducedMotion = reduced;
    if (this.#reducedMotion) {
      this.#reducedModeStartedAt = now;
      for (const route of this.activeRoutes) this.#completeRoute(route, now);
      this.#trimDecorations();
    } else {
      this.activeRoutes = this.activeRoutes.filter((route) => !route.staticOnly);
    }
    this.#updateMotionMode();
    this.#residueContentDirty = true;
    this.#requestFrame();
  };

  #handleLowPowerChange = (event: MediaQueryListEvent): void => {
    if (this.#lowPower === event.matches) return;
    this.#lowPower = event.matches;
    this.#trimDecorations();
    this.#updateMotionMode();
  };

  #handleMapMove = (): void => {
    this.projection.reset();
    this.#residueProjectionDirty = true;
    this.#requestFrame();
  };

  #handleTerrainData = (event: { sourceId?: string; sourceDataType?: string }): void => {
    const source = this.map.getTerrain?.()?.source;
    if (source && event.sourceId === source && (!event.sourceDataType || event.sourceDataType === 'content')) this.#handleMapMove();
  };

  #requestFrame = (): void => {
    if (this.#paused || this.#frameId !== 0 || !this.#hasVisibleEffects()) return;
    if (this.#residueTimer !== undefined) window.clearTimeout(this.#residueTimer);
    this.#residueTimer = undefined;
    this.#frameId = window.requestAnimationFrame(this.draw);
  };

  #requestTimedFrame(now: number, movingTerrain = false): void {
    if (this.#paused || this.#residueTimer !== undefined || this.#frameId !== 0) return;
    let delay = Number.POSITIVE_INFINITY;
    if (this.residue.length > 0) {
      const redraw = this.#qualityMode() === 'low' ? RESIDUE_REDRAW_MS * 2 : RESIDUE_REDRAW_MS;
      // A suspended terrain cache cannot advance its timestamp until moveend.
      if (!movingTerrain) delay = Math.max(0, this.#residueCacheUpdatedAt + redraw - now);
      const lifetime = residueLifetime();
      for (const item of this.residue) delay = Math.min(delay, Math.max(0, item.addedAt + lifetime - now));
    }
    if (this.#nodeWakes.length > 0) {
      const redraw = this.#qualityMode() === 'low' ? RESIDUE_REDRAW_MS * 2 : RESIDUE_REDRAW_MS;
      // Once the last packet lands, the slow fading wake needs no full-rate loop.
      // Any new packet or camera change cancels this timer immediately.
      const wakeDelay = this.#reducedMotion ? Math.max(0, this.#residueCacheUpdatedAt + redraw - now)
        : this.#qualityMode() === 'low' ? 90 : 42;
      delay = Math.min(delay, wakeDelay);
      for (const item of this.#nodeWakes) delay = Math.min(delay, Math.max(0, item.addedAt + NODE_WAKE_MS - now));
    }
    if (this.#reducedMotion) {
      for (const item of this.activeRoutes) {
        const staticStarted = Math.max(item.started, this.#reducedModeStartedAt);
        const staticEnds = staticStarted + AFTERGLOW_MS;
        if (staticEnds > now) delay = Math.min(delay, staticEnds - now);
        delay = Math.min(delay, Math.max(0, item.started + item.duration + DESTINATION_BLOOM_MS - now));
      }
      for (const item of this.#activeObservers) {
        const staticStarted = Math.max(item.started, this.#reducedModeStartedAt);
        const staticEnds = staticStarted + AFTERGLOW_MS;
        if (staticEnds > now) delay = Math.min(delay, staticEnds - now);
        delay = Math.min(delay, Math.max(0, item.started + OBSERVER_PING_MS - now));
      }
    }
    if (!Number.isFinite(delay)) return;
    this.#residueTimer = window.setTimeout(() => {
      this.#residueTimer = undefined;
      this.#requestFrame();
    }, delay);
  }

  private draw(now: number): void {
    this.#frameId = 0;
    if (this.#paused) return;
    if (!this.#reducedMotion) {
      for (const route of this.activeRoutes) this.#completeRoute(route, now);
      this.#trimDecorations();
    }
    if (expireDecorations(this.residue, now, residueLifetime())) this.#residueContentDirty = true;
    if (expireDecorations(this.#nodeWakes, now, NODE_WAKE_MS) && this.#reducedMotion) this.#residueContentDirty = true;
    this.activeRoutes = this.activeRoutes.filter(
      (item) => now - item.started < item.duration + DESTINATION_BLOOM_MS,
    );
    this.#activeObservers = this.#activeObservers.filter(
      (item) => now - item.started < OBSERVER_PING_MS,
    );
    // A quality change can resize (and clear) both canvases. Apply it before painting.
    this.#updateMotionMode();
    this.#clearCanvas();
    if (!this.#reducedMotion && this.activeRoutes.length) this.#gpu.prepare();
    this.#gpu.batch.begin(this.canvas.width / this.#dpr, this.canvas.height / this.#dpr);
    this.canvas.dataset.effectsRenderer = this.#gpu.batch.ready ? 'webgl2' : 'canvas2d';
    // Camera motion invalidates every trail projection. Keep live cores,
    // arrivals and sound on their own timeline. Rebuild afterglow at rest.
    const movingTerrain = !this.#reducedMotion && displayPreferences().quality !== 'high'
      && this.projection.enabled() && this.map.isMoving?.();
    if (!movingTerrain && (this.residue.length || (this.#reducedMotion && this.#nodeWakes.length))) {
      this.#renderResidueCache(now);
      this.#drawResidueCache();
    }
    this.#context.save();
    // Source-over preserves packet hue during bursts; additive blending made
    // overlapping cyan and amber effects wash out to white.
    this.#context.globalCompositeOperation = 'source-over';
    this.#context.lineCap = 'round';
    if (!this.#reducedMotion) {
      for (const item of this.#nodeWakes) this.#drawNodeWake(this.#context, item, now);
    }
    this.canvas.dataset.residueCount = String(this.residue.length);
    this.canvas.dataset.activeCount = String(this.activeRoutes.length + this.#activeObservers.length);
    for (const route of this.activeRoutes) this.#drawRoute(route, now);
    for (const observer of this.#activeObservers) this.#drawObserver(observer, now);
    this.#context.restore();
    this.#gpu.flush();
    this.#frameSink?.(this.canvas);
    if (!this.#reducedMotion && (this.activeRoutes.length || this.#activeObservers.length)) this.#requestFrame();
    else this.#requestTimedFrame(now, movingTerrain);
  }

  #completeRoute(item: ActiveRoute, now: number): void {
    item.motion = routeMotion(item.weights, now - item.started, item.duration);
    while (item.completedSegments < item.motion.completedSegments) {
      const index = item.completedSegments;
      const segment = item.packet.segments[index];
      if (!segment) break;
      const addedAt = item.started + item.arrivals[index]!;
      this.residue.push({ segment, color: item.color, signature: item.signature, addedAt, longHaul: item.longHaul });
      this.#addNodeWake(segment.to, item.color, item.signature, addedAt);
      const next = item.packet.segments[index + 1];
      if (next && !sharesRelay(segment, next)) this.#addNodeWake(next.from, item.color, item.signature, addedAt);
      item.completedSegments += 1;
      this.#residueContentDirty = true;
    }
  }

  #drawResidue(context: CanvasRenderingContext2D, item: Residue, now: number): void {
    const style = residueStyle(displayResidueAge(now - item.addedAt));
    const rangeBoost = item.longHaul ? 1.28 : 1;
    const detail = Math.max(0.3, Math.min(1, (this.map.getZoom() - 3) / 7));
    const crowd = displayPreferences().detail === 'auto' ? Math.min(1, 24 / Math.max(1, this.residue.length)) : 1;
    const bloomOpacity = this.#reducedMotion ? style.life * 0.12 : style.bloomOpacity * crowd;
    const coreOpacity = this.#reducedMotion ? style.life * 0.34 : style.coreOpacity;
    const bloomWidth = this.#reducedMotion ? 5.2 : style.bloomWidth;
    const coreWidth = this.#reducedMotion ? 1.8 : style.coreWidth;
    const coreColor = this.#reducedMotion || lightScene() ? item.color : blendWithWhite(item.color, style.hot * 0.16);
    traceSurfacePath(context, this.projection.projectSegment(item.segment));
    context.strokeStyle = withAlpha(item.color, Math.min(0.7, bloomOpacity * rangeBoost * detail) * this.#glow());
    context.lineWidth = bloomWidth * rangeBoost * detail;
    context.stroke();
    context.setLineDash(lineDash());
    context.strokeStyle = withAlpha(coreColor, Math.min(0.96, coreOpacity * rangeBoost));
    context.lineWidth = Math.max(1, coreWidth * detail) * (displayPreferences().width / 1.6) * (item.longHaul ? 1.18 : 1);
    context.stroke();
    context.setLineDash([]);
  }

  #drawNodeWake(context: CanvasRenderingContext2D, item: NodeWake, now: number): void {
    const life = nodeWakeLife(now - item.addedAt);
    if (life <= 0) return;
    const point = this.#point(item.endpoint);
    if (!visibleSample(point)) return;
    const radius = nodeWakeRadius(now - item.addedAt, item.signature, this.#reducedMotion);
    context.strokeStyle = withAlpha(item.color, life * (item.signature === 'double' ? 0.6 : 0.38));
    context.lineWidth = item.signature === 'double' ? 1.5 : 1;
    context.beginPath();
    surfaceArc(context, point, radius);
    context.stroke();
    if (item.signature === 'double' && life > 0.12) {
      context.beginPath();
      surfaceArc(context, point, Math.max(3, radius - 5));
      context.stroke();
    }
  }

  #renderResidueCache(now: number): void {
    if (!shouldRefreshResidueCache(
      this.#residueCacheUpdatedAt,
      now,
      this.#residueProjectionDirty,
      this.#residueContentDirty,
      this.#qualityMode() === 'low' ? RESIDUE_REDRAW_MS * 2 : RESIDUE_REDRAW_MS,
    )) return;

    this.#clearResidueCanvas();
    this.#residueContext.save();
    this.#residueContext.globalCompositeOperation = 'source-over';
    this.#residueContext.lineCap = 'round';
    for (const item of this.residue) {
      this.#drawResidue(this.#residueContext, item, now);
    }
    if (this.#reducedMotion) {
      for (const item of this.#nodeWakes) this.#drawNodeWake(this.#residueContext, item, now);
    }
    this.#residueContext.restore();
    this.#residueProjectionDirty = false;
    this.#residueContentDirty = false;
    this.#residueCacheUpdatedAt = now;
  }

  #drawResidueCache(): void {
    this.#context.save();
    this.#context.setTransform(1, 0, 0, 1, 0, 0);
    this.#context.globalCompositeOperation = 'source-over';
    this.#context.drawImage(this.#residueCanvas, 0, 0);
    this.#context.restore();
  }

  #drawRoute(item: ActiveRoute, now: number): void {
    const elapsed = Math.max(0, now - item.started);
    const quality = this.#qualityMode();
    if (this.#reducedMotion) {
      const staticAge = Math.max(0, now - Math.max(item.started, this.#reducedModeStartedAt));
      const opacity = Math.max(0, 1 - staticAge / AFTERGLOW_MS);
      if (opacity === 0) return;
      if (item.staticOnly) this.#drawStaticEndpoints(item, opacity);
      else this.#drawStaticRoute(item, opacity, item.motion);
      return;
    }
    const motion = item.motion;
    const segment = item.packet.segments[motion.segmentIndex];
    if (segment && elapsed <= item.duration) {
      showLinkProgress(segment, motion.localProgress, item.color);
      const path = this.projection.projectSegment(segment);
      const head = surfacePathPoint(path, motion.localProgress);
      if (head.visible !== false) this.#drawTravel(item, path, head, motion.localProgress, elapsed, quality);
    }
    const simple = quality === 'low';
    for (const pulse of item.pulses) {
      const age = elapsed - pulse.start;
      if (age < 0) break;
      if (age >= pulse.duration) continue;
      const point = this.#point(pulse.endpoint);
      if (!visibleSample(point)) continue;
      const timing = pulseTiming(age, pulse.duration);
      if (pulse.kind === 'source') {
        this.#drawBloom(point, item.color, timing, item.longHaul ? 13 : 10, item.longHaul ? 29 : 21, simple);
      } else if (pulse.kind === 'arrival') {
        this.#drawDestinationShimmer(point, item.color, timing, simple, item.longHaul);
      } else {
        const radius = 4 + easeOutCubic(timing.progress) * (simple ? 5 : 10);
        drawGroundRipple(this.#context, this.#gpu.batch, point, item.color, timing.progress, timing.opacity, radius, !simple);
      }
    }
  }

  #drawTravel(
    item: ActiveRoute, path: readonly SurfacePoint[], head: ScreenPoint,
    progress: number, elapsed: number, quality: VisualQuality,
  ): void {
    const length = (quality === 'full' ? 46 : quality === 'balanced' ? 38 : 28) * (head.scale ?? 1) * displayPreferences().trailLength;
    const points = surfaceTrail(path, progress, length, head);
    const samples = String(path.length);
    if (this.canvas.dataset.projectionSamples !== samples) this.canvas.dataset.projectionSamples = samples;
    if (!this.#gpu.batch.packet(points, head, item.color, item.signature, item.longHaul ? 1.15 : 1)) {
      if (points.length > 1) this.#drawProgressiveTrail(points, head, item.color, quality, item.longHaul);
      this.#drawPacketCore(head, item.color, item.signature, quality, item.longHaul);
      if (quality !== 'low') {
        const previous = points.at(-2);
        // A truncated trail follows the final projected slope. Never sample
        // ahead of a wrap break to infer a direction across the entire map.
        const tangent = previous ? { x: head.x - previous.x, y: head.y - previous.y } : { x: 0, y: 0 };
        drawPacketSignature(this.#context, head, tangent, item.color, item.signature, elapsed);
        if (item.longHaul && previous) this.#drawLongHaulMarker(head, tangent, item.color, elapsed);
      }
    }
    drawTrailGlints(this.#context, this.#gpu.batch, points, item.color, elapsed, quality, item.glintSeed);
  }

  #drawProgressiveTrail(
    points: readonly SurfacePoint[],
    head: ScreenPoint,
    color: string,
    quality: VisualQuality,
    longHaul = false,
  ): void {
    const tail = points[0]!;
    const glow = this.#context.createLinearGradient(tail.x, tail.y, head.x, head.y);
    glow.addColorStop(0, withAlpha(color, 0));
    glow.addColorStop(0.42, withAlpha(color, quality === 'low' ? 0.08 : longHaul ? 0.18 : 0.12));
    glow.addColorStop(1, withAlpha(color, quality === 'low' ? (longHaul ? 0.56 : 0.42) : longHaul ? 0.72 : 0.56));
    this.#context.strokeStyle = glow;
    const width = quality === 'full' ? 7.2 : quality === 'balanced' ? 5.8 : 3.8;
    this.#context.lineWidth = width * (longHaul ? 1.42 : 1) * (head.scale ?? 1);
    traceSurfacePath(this.#context, points);
    this.#context.globalAlpha = this.#glow() * effectStrength();
    this.#context.stroke();
    this.#context.globalAlpha = 1;
    const core = this.#context.createLinearGradient(tail.x, tail.y, head.x, head.y);
    core.addColorStop(0, withAlpha(color, 0));
    core.addColorStop(0.58, withAlpha(color, longHaul ? 0.5 : 0.36));
    core.addColorStop(1, withAlpha(color, 0.98));
    this.#context.strokeStyle = core;
    this.#context.lineWidth = (quality === 'low' ? 1.3 : 1.65) * (longHaul ? 1.2 : 1) * (head.scale ?? 1) * displayPreferences().packetSize;
    this.#context.stroke();
  }

  #drawStaticRoute(item: ActiveRoute, opacity: number, motion?: RouteMotion): void {
    const completedSegments = motion?.completedSegments ?? item.packet.segments.length;
    let visibleEndpoint: ScreenPoint | undefined;
    for (let index = 0; index < completedSegments; index += 1) {
      const segment = item.packet.segments[index];
      if (!segment) continue;
      const path = this.projection.projectSegment(segment);
      this.#drawStaticSegment(path, item.color, opacity, item.signature);
      visibleEndpoint = path[path.length - 1];
    }
    if (motion && completedSegments < item.packet.segments.length) {
      const segment = item.packet.segments[motion.segmentIndex];
      if (segment) {
        const path = surfaceTrail(this.projection.projectSegment(segment), motion.localProgress, Infinity);
        this.#drawStaticSegment(path, item.color, opacity, item.signature);
        visibleEndpoint = path[path.length - 1];
      }
    }
    const first = item.packet.segments[0];
    if (first) this.#endpointGlow(this.#point(first.from), item.color, opacity);
    if (visibleEndpoint) this.#endpointGlow(visibleEndpoint, item.color, opacity);
  }

  #drawStaticEndpoints(item: ActiveRoute, opacity: number): void {
    for (const pulse of item.pulses) {
      if (pulse.kind !== 'relay') this.#endpointGlow(this.#point(pulse.endpoint), item.color, opacity);
    }
  }

  #drawStaticSegment(points: readonly ScreenPoint[], color: string, opacity: number, _signature: PacketSignature): void {
    this.#context.strokeStyle = withAlpha(color, opacity * 0.2 * this.#glow());
    this.#context.lineWidth = 7;
    traceSurfacePath(this.#context, points);
    this.#context.stroke();
    this.#context.strokeStyle = withAlpha(color, opacity * 0.75);
    this.#context.lineWidth = displayPreferences().width;
    this.#context.setLineDash(lineDash());
    this.#context.stroke();
    this.#context.setLineDash([]);
  }

  #drawObserver(item: ActiveObserver, now: number): void {
    const age = Math.max(0, now - item.started);
    const visibleAge = this.#reducedMotion ? Math.max(0, now - Math.max(item.started, this.#reducedModeStartedAt)) : age;
    const life = Math.pow(Math.max(0, 1 - visibleAge / OBSERVER_PING_MS), 1.5);
    const point = this.#point(item.packet.observer);
    if (!visibleSample(point)) return;
    if (this.#reducedMotion) {
      this.#endpointGlow(point, item.color, life);
      return;
    }
    this.#context.strokeStyle = withAlpha(item.color, life * 0.95);
    this.#context.lineWidth = 1.35;
    this.#context.beginPath();
    surfaceArc(this.#context, point, observerRadius(age));
    this.#context.stroke();
    this.#context.fillStyle = withAlpha('#ffffff', life * 0.9);
    this.#context.beginPath();
    this.#context.arc(point.x, point.y, 1.25, 0, Math.PI * 2);
    this.#context.fill();
  }

  #drawPacketCore(point: ScreenPoint, color: string, signature: PacketSignature, quality: VisualQuality, longHaul: boolean): void {
    const scale = Math.max(.65, Math.min(1.35, point.scale ?? 1)) * displayPreferences().packetSize;
    const gain = this.#glow() * effectStrength();
    if (gain > 0) {
      const radius = (quality === 'low' ? 4 : 6.5) * (longHaul ? 1.38 : 1) * scale;
      const glow = this.#context.createRadialGradient(point.x, point.y, 0, point.x, point.y, radius);
      glow.addColorStop(0, withAlpha(color, .86 * gain));
      glow.addColorStop(.35, withAlpha(color, .42 * gain));
      glow.addColorStop(1, withAlpha(color, 0));
      this.#context.fillStyle = glow;
      this.#context.beginPath();
      this.#context.arc(point.x, point.y, radius, 0, Math.PI * 2);
      this.#context.fill();
    }
    drawPacketCore(this.#context, point, 3.45 * scale * (longHaul ? 1.15 : 1), color, signature);
  }

  #drawLongHaulMarker(
    point: ScreenPoint,
    tangent: ScreenPoint,
    color: string,
    elapsed: number,
  ): void {
    const distance = Math.hypot(tangent.x, tangent.y) || 1;
    const normalX = -tangent.y / distance;
    const normalY = tangent.x / distance;
    const x = point.x + normalX * 13;
    const y = point.y + normalY * 13;
    const breath = 0.72 + Math.sin(elapsed / 260) * 0.12;
    this.#context.save();
    this.#context.font = '600 8px ui-monospace, SFMono-Regular, Consolas, monospace';
    this.#context.textAlign = 'center';
    this.#context.textBaseline = 'middle';
    this.#context.fillStyle = withAlpha('#031015', 0.82);
    this.#context.fillRect(x - 8, y - 5, 16, 10);
    this.#context.strokeStyle = withAlpha(color, breath);
    this.#context.lineWidth = 0.9;
    this.#context.strokeRect(x - 8, y - 5, 16, 10);
    this.#context.fillStyle = withAlpha(color, Math.min(1, breath + 0.16));
    this.#context.fillText('DX', x, y + 0.5);
    this.#context.restore();
  }


  #drawBloom(
    point: { x: number; y: number },
    color: string,
    timing: { progress: number; opacity: number },
    startRadius: number,
    endRadius: number,
    simple: boolean,
  ): void {
    if (timing.opacity <= 0) return;
    const radius = startRadius + (endRadius - startRadius) * easeOutCubic(timing.progress);
    if (this.#gpu.batch.disc(point, radius * .75, color, timing.opacity * .8, 2, true)) {
      if (!simple && effectStrength() > .75) this.#gpu.batch.disc(point, 3.5 + 3 * timing.opacity, color, timing.opacity * .88);
      return;
    }
    if (simple) {
      this.#context.strokeStyle = withAlpha(color, timing.opacity * 0.58);
      this.#context.lineWidth = 1.4;
      this.#context.beginPath();
      surfaceArc(this.#context, point, radius * 0.62);
      this.#context.stroke();
      return;
    }
    const gradient = this.#context.createRadialGradient(point.x, point.y, 0, point.x, point.y, radius);
    gradient.addColorStop(0, withAlpha(blendWithWhite(color, 0.3), timing.opacity * 0.62 * this.#glow()));
    gradient.addColorStop(0.2, withAlpha(color, timing.opacity * 0.5 * this.#glow()));
    gradient.addColorStop(1, withAlpha(color, 0));
    this.#context.fillStyle = gradient;
    this.#context.beginPath();
    surfaceArc(this.#context, point, radius);
    this.#context.fill();
  }

  #drawDestinationShimmer(
    point: ScreenPoint,
    color: string,
    timing: { progress: number; opacity: number },
    simple: boolean,
    longHaul = false,
  ): void {
    if (timing.opacity <= 0) return;
    const radius = 5 + easeOutCubic(timing.progress) * (simple ? (longHaul ? 12 : 8) : longHaul ? 22 : 14);
    drawGroundRipple(this.#context, this.#gpu.batch, point, color, timing.progress, timing.opacity, radius, !simple);
  }

  #endpointGlow(point: ScreenPoint, color: string, opacity: number): void {
    if (!visibleSample(point)) return;
    const gradient = this.#context.createRadialGradient(point.x, point.y, 0, point.x, point.y, 14);
    gradient.addColorStop(0, withAlpha(blendWithWhite(color, 0.28), opacity * 0.72));
    gradient.addColorStop(0.22, withAlpha(color, opacity * 0.58));
    gradient.addColorStop(1, withAlpha(color, 0));
    this.#context.fillStyle = gradient;
    this.#context.beginPath();
    surfaceArc(this.#context, point, 14);
    this.#context.fill();
  }

  #trimDecorations(): void {
    const low = this.#qualityMode() === 'low';
    const observerLimit = low ? LOW_POWER_MAX_ACTIVE_EFFECTS : MAX_ACTIVE_EFFECTS;
    const residueLimit = low ? LOW_POWER_MAX_RESIDUE : MAX_RESIDUE;
    const wakeLimit = low ? LOW_POWER_MAX_NODE_WAKES : MAX_NODE_WAKES;
    // Route travel is never capped: every visible live hop keeps its directional
    // cue. Only observer rings and lingering decoration are bounded during bursts.
    if (this.#activeObservers.length > observerLimit) this.#activeObservers = capNewest(this.#activeObservers, observerLimit);
    if (this.residue.length > residueLimit) {
      this.residue = capNewest(this.residue, residueLimit);
      this.#residueContentDirty = true;
    }
    if (this.#nodeWakes.length > wakeLimit) {
      this.#nodeWakes = capNewest(this.#nodeWakes, wakeLimit);
      if (this.#reducedMotion) this.#residueContentDirty = true;
    }
  }

  #addNodeWake(endpoint: EndpointV2, color: string, signature: PacketSignature, addedAt: number): void {
    this.#nodeWakes.push({ endpoint, color, signature, addedAt });
    this.#scheduledWakeCount += 1;
    this.canvas.dataset.wakesScheduled = String(this.#scheduledWakeCount);
  }

  #hasVisibleEffects(): boolean {
    return this.activeRoutes.length > 0
      || this.#activeObservers.length > 0
      || this.residue.length > 0
      || this.#nodeWakes.length > 0;
  }

  #updateMotionMode(): void {
    const quality = this.#qualityMode();
    const qualityChanged = this.#appliedQuality !== undefined && this.#appliedQuality !== quality;
    this.#appliedQuality = quality;
    this.canvas.dataset.motionMode = this.#reducedMotion ? 'static' : 'animated';
    this.canvas.dataset.powerMode = this.#lowPower ? 'low' : 'full';
    this.canvas.dataset.qualityMode = quality;
    this.canvas.dataset.projectionMode = this.projection.enabled() ? 'terrain' : 'flat';
    this.canvas.dataset.activeRoutes = String(this.activeRoutes.length);
    this.canvas.dataset.nodeWakes = String(this.#nodeWakes.length);
    if (qualityChanged) this.resize();
  }

  #qualityMode(): VisualQuality {
    if (displayPreferences().quality === 'economy' || displayPreferences().effects === 'minimal') return 'low';
    return visualQuality(displayPreferences().quality === 'high' ? false : this.#lowPower, this.activeRoutes.length, this.#activeObservers.length);
  }

  #packetNearViewport(packet: PacketView): boolean {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width <= 0 || height <= 0) return true;
    if (packet.mode === 'observer') {
      const point = this.#point(packet.observer);
      return segmentNearViewport(point, point, width, height);
    }
    return packet.segments.some((segment) => {
      const path = this.projection.projectSegment(segment);
      return path.some((point, index) => index > 0 && !point.breakBefore && segmentNearViewport(path[index - 1]!, point, width, height));
    });
  }

  #clearCanvas(): void {
    const width = this.canvas.width / this.#dpr;
    const height = this.canvas.height / this.#dpr;
    this.#context.clearRect(0, 0, width, height);
  }

  #clearResidueCanvas(): void {
    const width = this.#residueCanvas.width / this.#dpr;
    const height = this.#residueCanvas.height / this.#dpr;
    this.#residueContext.clearRect(0, 0, width, height);
  }

  #point(endpoint: EndpointV2): ScreenPoint {
    return this.projection.projectEndpoint(endpoint);
  }
}

function degreesToRadians(value: number): number {
  return (value * Math.PI) / 180;
}


function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function easeOutCubic(value: number): number {
  return 1 - Math.pow(1 - clamp(value), 3);
}

function blendWithWhite(color: string, amount: number): string {
  color = displayColor(color);
  const value = color.startsWith('#') ? color.slice(1) : 'ffffff';
  const blend = clamp(amount);
  const channels = [0, 2, 4].map((start) => {
    const channel = Number.parseInt(value.slice(start, start + 2), 16);
    return Math.round(channel + ((lightScene() ? 0 : 255) - channel) * blend)
      .toString(16)
      .padStart(2, '0');
  });
  return `#${channels.join('')}`;
}

/** Shared category marks for the Map and Netgraph Canvas fallback. */
export function drawPacketSignature(
context: CanvasRenderingContext2D,
  point: ScreenPoint,
  tangent: ScreenPoint,
  color: string,
  signature: PacketSignature,
  elapsed: number,
): void {
  const distance = Math.hypot(tangent.x, tangent.y) || 1;
  const directionX = tangent.x / distance;
  const directionY = tangent.y / distance;
  const phase = (elapsed % 520) / 520;
  context.save();
  context.strokeStyle = withAlpha(color, 0.72);
  context.fillStyle = withAlpha(color, 0.72);
  context.lineWidth = 1.05;
  if (signature === 'ripple') {
    context.beginPath();
    context.arc(point.x, point.y, 3 + phase * 6, 0, Math.PI * 2);
    context.stroke();
  } else if (signature === 'echo') {
    for (const offset of [6, 12]) {
      context.beginPath();
      context.moveTo(point.x - directionX * offset - directionY * 2.5, point.y - directionY * offset + directionX * 2.5);
      context.lineTo(point.x - directionX * offset + directionY * 2.5, point.y - directionY * offset - directionX * 2.5);
      context.stroke();
    }
  } else if (signature === 'orbit') {
    const angle = phase * Math.PI * 2;
    context.beginPath();
    context.arc(point.x + Math.cos(angle) * 5, point.y + Math.sin(angle) * 5, 1.35, 0, Math.PI * 2);
    context.fill();
  } else if (signature === 'double') {
    for (const radius of [3.5, 6.5]) {
      context.beginPath();
      context.arc(point.x, point.y, radius, 0, Math.PI * 2);
      context.stroke();
    }
  } else {
    const perpendicularX = -directionY;
    const perpendicularY = directionX;
    context.beginPath();
    context.moveTo(point.x - perpendicularX * 4, point.y - perpendicularY * 4);
    context.lineTo(point.x + perpendicularX * 4, point.y + perpendicularY * 4);
    context.stroke();
  }
  context.restore();
}
