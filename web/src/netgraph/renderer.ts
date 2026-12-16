import { revealScene } from '../sceneMotion';
import { RouteWindowIndex } from './routeWindow';
import { showLinkProgress } from '../linkProfile';
import { trafficNow } from '../clock';
import { arrangeRegions, loadRegionLayout, type RegionLayoutPreferences, regionComponents, regionOffsetLimit, saveRegionLayout } from './regionLayout';
import { followViewport } from '../cinematicChrome';
import { surfaceArc, surfaceTrail, traceSurfacePath, type SurfacePoint } from '../terrainProjection';
import { GraphProjection, GRAPH_TILT, MAX_GRAPH_TILT, fitGraphCamera, graphArcPoint, graphPathPoint, distanceToGraphPath, projectGraphPath, type GraphCamera, type GraphPoint } from './camera';
import { canvasEffects } from '../gpuEffects';
import { drawGroundRipple, drawPacketCore, drawTrailGlints } from '../liveGlints';
import { graphAccentQuality, graphArrivalTimes, graphPacketScale, graphPulses, nextGraphWake, type GraphPulse } from './graphMotion';
import { canvasColorWithAlpha as colorWithAlpha, DISPLAY_EVENT, scenePalette, displayColor, displayPreferences, lightScene, lineDash, residueLifetime, prefersReducedMotion, effectStrength } from '../displayPreferences';
import type { ViewportProjector } from '../audio';
import {
  DESTINATION_BLOOM_MS,
  NODE_WAKE_MS,
  RESIDUE_MS,
  type VisualQuality,
  drawPacketSignature,
  expireDecorations,
  nodeWakeRadius,
  residueStyle,
  routeTiming,
  routeMotion,
  segmentNearViewport,
  shouldRefreshResidueCache,
  type ScreenPoint,
} from '../packetAnimator';
import {
  activeRegionFrames,
  capRegionActivity,
  planRegionTraffic,
  type RegionActivityCue,
  type RegionPulseFrame,
  type RegionTrafficPlan,
} from '../regionActivity';
import type { LiveStore, MapChanges } from '../state';
import {
  PACKET_KIND_COLORS,
  normalizePacketKind,
  packetSignature,
  payloadColor,
  type PacketKind,
  type PacketSignature,
} from '../trafficVisuals';
import type { EndpointV2, NodeRole, NodeV2, PacketView, RoutePacketView, RouteV2, StateV2 } from '../types';
import { nearestNetgraphArea, type NetgraphAreaAnchor } from './areas';
import { NetgraphQuality } from './quality';
import {
  buildNetgraphLayout,
  extendNetgraphLayout,
  focusedNodeIDs,
  graphTopologyChanged,
  netgraphWindowMS,
  routeTopology,
  type NetgraphLayout,
  type NetgraphWindow,
} from './layout';

const ROLE_COLORS: Readonly<Record<NodeRole, string>> = {
  repeater: '#67ead2',
  companion: '#78cfff',
  room_server: '#d694ff',
  sensor: '#ffd06c',
  unknown: '#a6b4bf',
};

const MAX_RESIDUE = 480;
const LOW_POWER_MAX_RESIDUE = 240;
const VIEW_ANIMATION_MS = 360;

interface ActiveRoute {
  packet: RoutePacketView;
  color: string;
  signature: PacketSignature;
  started: number;
  duration: number;
  weights: number[];
  pulses: GraphPulse[];
  arrivals: number[];
  completedSegments: number;
  crossRegion: boolean;
  longHaul: boolean;
}

interface ObserverWake {
  endpoint: EndpointV2;
  color: string;
  signature: PacketSignature;
  started: number;
}

interface Residue {
  routeId: string;
  fromId: string;
  toId: string;
  color: string;
  signature: PacketSignature;
  addedAt: number;
}

interface ScreenNode {
  node: NodeV2;
  point: ScreenPoint;
  radius: number;
  degree: number;
}

interface LabelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NetgraphRendererCallbacks {
  onNodeSelect(nodeID: string | null): void;
  onNodeHover(node: NodeV2 | null, point?: ScreenPoint): void;
  onRouteSelect?(routeIDs: string[]): void;
  onViewChange?(): void;
  onCameraChange?(): void;
}

// Native private members keep renderer internals minifiable without renaming public/browser APIs.
export class NetgraphRenderer implements ViewportProjector {
  readonly #gpu: ReturnType<typeof canvasEffects>;
  readonly #graphContext: CanvasRenderingContext2D;
  readonly #packetContext: CanvasRenderingContext2D;
  readonly #residueCanvas: HTMLCanvasElement;
  readonly #residueContext: CanvasRenderingContext2D;
  readonly #nodesCanvas: HTMLCanvasElement;
  readonly #nodesContext: CanvasRenderingContext2D;
  #nodesDirty = true;
  #residueCacheAt = -Infinity;
  #residueDirty = true;
  #residueProjectionDirty = true;
  readonly #quality = new NetgraphQuality();
  #lastMotionAt = 0;
  readonly #glowSprites = new Map<string, HTMLCanvasElement>();
  readonly #regionLabelSprites = new Map<string, { canvas: HTMLCanvasElement; width: number }>();
  readonly #screenPoints = new Map<string, SurfacePoint>();
  readonly #screenPaths = new Map<string, readonly SurfacePoint[]>();
  #projection = new GraphProjection({ x: 0, y: 0, zoom: 1, yaw: 0, tilt: 0, distance: 1000 }, 1, 1);
  readonly #textWidths = new Map<string, number>();
  readonly #reducedMotionQuery: MediaQueryList;
  readonly #lowPowerQuery: MediaQueryList;
  readonly #resizeObserver?: ResizeObserver;
  #nodesByID = new Map<string, NodeV2>();
  #routesByID = new Map<string, RouteV2>();
  #adjacentRouteIDs = new Map<string, Set<string>>();
  #coordinateNodeIDs = new Map<string, string>();
  #assignedAreas = new Map<string, NetgraphAreaAnchor>();
  #regionAreasByTag = new Map<string, NetgraphAreaAnchor>();
  #regionActivityCues: RegionActivityCue[] = [];
  #topology = new Map<string, string>();
  #baseLayout: NetgraphLayout = buildNetgraphLayout([], []);
  #layout = this.#baseLayout;
  #regionLayout = loadRegionLayout();
  #regionMask = this.#regionLayout.regions === null ? null : new Set(this.#regionLayout.regions);
  #regionLabels: Array<LabelRect & { code: string }> = [];
  #regionDrag?: { code: string; origin: ScreenPoint; projection: GraphProjection; anchor: ScreenPoint };
  #visible = new RouteWindowIndex();
  #screenNodes: ScreenNode[] = [];
  #routeWindow: NetgraphWindow = '15m';
  #selectedNodeID: string | null = null;
  #selectedRouteID: string | null = null;
  #focusIDs: Set<string> | undefined;
  #focusMode: 'all' | 'area' | 'component' = 'all';
  #focusAnchorID: string | null = null;
  #hoveredNodeID: string | null = null;
  #activeRoutes: ActiveRoute[] = [];
  #observerWakes: ObserverWake[] = [];
  #residue: Residue[] = [];
  #staticFrame = 0;
  #staticPending = false;
  #firstPaintPending = false;
  #motionFrame = 0;
  #viewFrame = 0;
  #residueCleanupTimer = 0;
  #width = 1;
  #height = 1;
  #dpr = 1;
  #centerX = 0;
  #centerY = 0;
  #scale = 1;
  #yaw = 0;
  #tilt = 0;
  #mode3D = false;
  #rotationGesture = false;
  #gestureYaw = 0;
  #gestureTilt = 0;
  #paintedView?: { x: number; y: number; scale: number };
  #initializedView = false;
  #paused = false;
  #dragMoved = false;
  readonly #pointers = new Map<number, ScreenPoint>();
  #pointerStart = { x: 0, y: 0 };
  #viewStart = { x: 0, y: 0 };
  #pinchStart?: { distance: number; scale: number; angle: number; yaw: number; anchor: ScreenPoint; offset: ScreenPoint };

  readonly #stage: HTMLElement;
  readonly #graphCanvas: HTMLCanvasElement;
  readonly #packetCanvas: HTMLCanvasElement;
  readonly #callbacks: NetgraphRendererCallbacks;

  constructor(
    stage: HTMLElement,
    graphCanvas: HTMLCanvasElement,
    packetCanvas: HTMLCanvasElement,
    callbacks: NetgraphRendererCallbacks,
  ) {
    this.#stage = stage;
    this.#graphCanvas = graphCanvas;
    this.#packetCanvas = packetCanvas;
    this.#callbacks = callbacks;
    const graphContext = graphCanvas.getContext('2d');
    const packetContext = packetCanvas.getContext('2d');
    if (!graphContext || !packetContext) throw new Error('Canvas2D is unavailable');
    this.#graphContext = graphContext;
    this.#packetContext = packetContext;
    this.#residueCanvas = document.createElement('canvas');
    this.#residueCanvas.id = 'netgraph-residue-canvas';
    this.#residueCanvas.setAttribute('aria-hidden', 'true');
    this.#residueContext = this.#residueCanvas.getContext('2d')!;
    this.#stage.insertBefore(this.#residueCanvas, packetCanvas);
    // Both moving layers must sit above the retained residue at the same z-index.
    this.#gpu = canvasEffects(stage, packetCanvas);
    this.#nodesCanvas = document.createElement('canvas');
    this.#nodesContext = this.#nodesCanvas.getContext('2d')!;
    this.#reducedMotionQuery = matchMedia('(prefers-reduced-motion: reduce)');
    this.#lowPowerQuery = matchMedia('(max-width: 700px), (pointer: coarse)');
    this.#stage.dataset.motionMode = prefersReducedMotion() ? 'static' : 'animated';
    this.#stage.dataset.qualityMode = this.#qualityMode();
    this.#stage.addEventListener('pointerdown', this.#handlePointerDown);
    this.#stage.addEventListener('pointermove', this.#handlePointerMove);
    this.#stage.addEventListener('pointerleave', this.#clearHover);
    this.#stage.addEventListener('pointerup', this.#handlePointerUp);
    this.#stage.addEventListener('pointercancel', this.#handlePointerCancel);
    this.#stage.addEventListener('lostpointercapture', this.#handlePointerCancel);
    this.#stage.addEventListener('wheel', this.#handleWheel, { passive: false });
    this.#stage.addEventListener('dblclick', this.#handleDoubleClick);
    this.#stage.addEventListener('contextmenu', this.#handleContextMenu);
    this.#reducedMotionQuery.addEventListener('change', this.#handleMotionPreference);
    if (typeof ResizeObserver === 'function') {
      this.#resizeObserver = new ResizeObserver(this.#handleResize);
      this.#resizeObserver.observe(stage);
    } else {
      window.addEventListener('resize', this.#handleResize);
    }
    this.#handleResize();
    window.addEventListener(DISPLAY_EVENT, this.#refreshAppearance);
  }

  #qualityMode() {
    const quality = displayPreferences().quality;
    return quality === 'high' ? 'full' : quality === 'economy' ? 'low' : this.#quality.mode;
  }

  #refreshAppearance = (): void => {
    this.#quality.resetSamples();
    this.#lastMotionAt = 0;
    this.#stage.dataset.qualityMode = this.#qualityMode();
    this.#glowSprites.clear();
    this.#regionLabelSprites.clear();
    this.#nodesDirty = true;
    this.#residueDirty = true;
    this.#residueProjectionDirty = true;
    this.#stage.dataset.routePreset = displayPreferences().preset;
    this.#requestStaticDraw();
    this.#handleMotionPreference();
  };

  render(state: Readonly<StateV2>, changes: MapChanges | null): void {
    if (!changes) return;
    const started = performance.now();
    const firstLayout = this.#layout.positions.size === 0;
    let visualChange = Boolean(changes.reset);
    let movedArea = false;
    if (changes.reset) this.#assignedAreas.clear();
    for (const node of changes.reset ? state.nodes : changes.nodes ?? []) {
      const prior = !changes.reset && this.#nodesByID.get(node.id);
      if (prior && prior.lat === node.lat && prior.lng === node.lng) continue;
      const area = nearestNetgraphArea(node.lat, node.lng);
      const previous = this.#assignedAreas.get(node.id);
      movedArea ||= Boolean(previous && previous.code !== area.code);
      this.#assignedAreas.set(node.id, area);
    }
    this.#stage.dataset.regionAssignments = String(this.#assignedAreas.size);
    if (changes.reset) {
      // Never project in-flight traffic from an old snapshot onto a new mesh.
      if (this.#firstPaintPending || this.#stage.dataset.ready) this.#clearMotion();
      this.#firstPaintPending = !this.#stage.dataset.ready;
      this.#nodesByID = new Map(state.nodes.map((node) => [node.id, node]));
      this.#coordinateNodeIDs = new Map(state.nodes.map((node) => [coordinateKey(node.lng, node.lat), node.id]));
      this.#routesByID = new Map(state.routes.map((route) => [route.id, route]));
    } else {
      // Last-heard updates do not change the fixed graph geometry or its ink.
      for (const node of changes.nodes ?? []) {
        const previous = this.#nodesByID.get(node.id);
        const nodeInkChanged = !previous || previous.label !== node.label || previous.role !== node.role || previous.observer !== node.observer;
        visualChange ||= nodeInkChanged;
        this.#nodesDirty ||= nodeInkChanged;
        if (!previous || previous.observer !== node.observer) { this.#screenPoints.delete(node.id); this.#screenPaths.clear(); }
        if (previous && (previous.lng !== node.lng || previous.lat !== node.lat)) {
          const key = coordinateKey(previous.lng, previous.lat);
          if (this.#coordinateNodeIDs.get(key) === node.id) this.#coordinateNodeIDs.delete(key);
        }
        this.#nodesByID.set(node.id, node);
        if (!previous || previous.lng !== node.lng || previous.lat !== node.lat) {
          this.#coordinateNodeIDs.set(coordinateKey(node.lng, node.lat), node.id);
        }
      }
      const now = trafficNow();
      const cutoff = now - netgraphWindowMS(this.#routeWindow);
      for (const route of changes.routes ?? []) {
        const previous = this.#routesByID.get(route.id);
        // Counts and precise last-heard times update inspection immediately,
        // but only a changed visible style needs thousands of links repainted.
        visualChange ||= !previous
          || previous.lastKind !== route.lastKind
          || previous.intensity !== route.intensity
          || Math.min(4, Math.floor((now - previous.lastHeard) / 900_000)) !== Math.min(4, Math.floor((now - route.lastHeard) / 900_000))
          || (previous.lastHeard >= cutoff) !== (route.lastHeard >= cutoff);
        this.#routesByID.set(route.id, route);
      }
    }

    if (changes.reset || movedArea || graphTopologyChanged(this.#topology, changes.routes ?? [], state.routes.length)) {
      // A node move may arrive before the batched routes that connected it.
      const links = this.#routesByID.size === state.routes.length ? state.routes : [...this.#routesByID.values()];
      if (firstLayout) {
        this.#baseLayout = buildNetgraphLayout(state.nodes, links, this.#assignedAreas);
      } else {
        this.#baseLayout = extendNetgraphLayout(this.#baseLayout, state.nodes, links, this.#assignedAreas);
      }
      this.#topology = routeTopology(state.routes);
      this.#refreshFocus();
      this.#rebuildAdjacency(links);
      this.#resetProjection();
      this.#residueProjectionDirty = true;
      this.#residueDirty = true;
      this.#nodesDirty = true;
      visualChange = true;
    } else if (changes.routes?.length && !this.#visible.patch(changes.routes,
      trafficNow() - netgraphWindowMS(this.#routeWindow), this.#inRegions)) {
      visualChange = this.refreshRouteWindow() || visualChange;
    }
    this.#stage.dataset.totalNodes = String(state.nodes.length);
    this.#stage.dataset.totalRoutes = String(state.routes.length);
    this.#stage.dataset.visibleRoutes = String(this.#visible.items.length);
    this.#stage.dataset.renderApplyMs = (performance.now() - started).toFixed(1);
    if (!this.#initializedView && this.#layout.positions.size > 0) this.home(false);
    if (visualChange) {
      if (this.#selectedNodeID) this.#nodesDirty = true;
      this.#requestStaticDraw();
    }
  }

  setRouteWindow(window: NetgraphWindow): void {
    const started = performance.now();
    this.#routeWindow = window;
    this.#stage.dataset.routeWindow = window;
    this.refreshRouteWindow();
    this.#stage.dataset.routeWindowApplyMs = (performance.now() - started).toFixed(1);
  }

  refreshRouteWindow(now = trafficNow()): boolean {
    const changed = this.#visible.rebuild(this.#routesByID.values(),
      now - netgraphWindowMS(this.#routeWindow), this.#inRegions);
    const nextRoutes = this.#visible.items;
    this.#stage.dataset.visibleRoutes = String(nextRoutes.length);
    if (changed || nextRoutes.length > 0) {
      if (this.#selectedNodeID) this.#nodesDirty = true;
      this.#requestStaticDraw();
    }
    return changed;
  }

  // The window still retains every route; focus only changes what can be seen.
  hasFocusedConnections(): boolean {
    const focus = this.#focusIDs;
    return focus ? this.#visible.items.some(route => focus.has(route.fromId) && focus.has(route.toId)) : this.#visible.items.length > 0;
  }

  getRouteWindowMS(): number {
    return netgraphWindowMS(this.#routeWindow);
  }

  getNodes(): ReadonlyMap<string, NodeV2> {
    return this.#nodesByID;
  }

  getRoute(id: string): RouteV2 | undefined { return this.#visible.has(id) ? this.#routesByID.get(id) : undefined; }

  regionForNode(id: string): string {
    const code = this.#layout.positions.get(id)?.areaCode;
    const area = this.#layout.areas.find(area => area.code === code);
    return area ? `${area.code} · ${area.name}` : 'Unassigned';
  }

  setSelectedRoute(id: string | null): void {
    const next = id && this.getRoute(id) ? id : null;
    if (this.#selectedRouteID === next) return;
    this.#selectedRouteID = next;
    this.#stage.dataset.selectedRouteId = this.#selectedRouteID ?? '';
    this.#nodesDirty = true; this.#requestStaticDraw();
  }

  regionLayout() { return this.#regionLayout; }
  regions() { return this.#baseLayout.areas; }
  regionPreview() {
    return { layout: this.#layout, routes: this.#visible.items, focus: this.#focusIDs, selected: this.#selectedNodeID };
  }

  // Arrangement and visibility are shared, but each tab owns its active focus
  // and region filter. Do not echo storage changes or navigate the camera.
  syncRegionAppearance(next: RegionLayoutPreferences): void {
    const current = this.#regionLayout;
    const geometry = current.spacing !== next.spacing || JSON.stringify(current.centres) !== JSON.stringify(next.centres);
    if (!geometry && current.routes === next.routes) return;
    current.routes = next.routes;
    if (geometry && !this.#regionDrag) {
      current.spacing = next.spacing;
      current.centres = next.centres;
      this.#arrangementChanged();
    } else this.#viewChanged();
    this.#callbacks.onViewChange?.();
  }
  nodeInRegions(id: string): boolean {
    return !this.#regionMask || this.#regionMask.has(this.#layout.positions.get(id)?.areaCode ?? this.#assignedAreas.get(id)?.code ?? '');
  }
  #inRegions = (route: RouteV2): boolean =>
    !this.#regionMask || (this.nodeInRegions(route.fromId) && this.nodeInRegions(route.toId));

  #saveRegions(filterChanged = false): void {
    // Do not overwrite a newer filter from another tab when saving a layout.
    this.#stage.dataset.layoutSaved = String(saveRegionLayout(this.#regionLayout, filterChanged));
    this.#callbacks.onViewChange?.();
  }
  setRegionSpacing(value: number): void {
    if (!Number.isFinite(value)) return;
    this.#clearPointers(); this.#cancelViewAnimation();
    const spacing = clamp(value, 1, 4), ratio = spacing / this.#regionLayout.spacing;
    this.#centerX *= ratio; this.#centerY *= ratio;
    this.#regionLayout.spacing = spacing; this.#arrangementChanged(); this.#saveRegions();
  }
  resetRegionLayout(): void {
    this.#regionLayout.centres = Object.create(null); this.setRegionSpacing(1);
  }
  setRegions(regions: string[] | null): void {
    this.#clearPointers(); this.#cancelViewAnimation();
    this.#regionLayout.regions = regions === null ? null : [...new Set(regions)];
    this.#regionMask = regions === null ? null : new Set(regions);
    this.#refreshFocus();
    if (this.#selectedNodeID && !this.nodeInRegions(this.#selectedNodeID)) this.#callbacks.onNodeSelect(null);
    if (this.#selectedRouteID && !this.getRoute(this.#selectedRouteID)) this.#callbacks.onRouteSelect?.([]);
    this.#viewChanged(); this.#saveRegions(true); this.home();
    this.#stage.dispatchEvent(new Event('graphfilter'));
  }
  setRoutesVisible(visible: boolean): void {
    this.#regionLayout.routes = visible; this.#residueDirty = true;
    this.#viewChanged(); this.#saveRegions();
  }
  moveRegion(code: string, dx: number, dy: number): void {
    const area = this.#layout.areas.find(a => a.code === code);
    if (!area) return;
    this.#cancelViewAnimation();
    const at = this.#projection.project(area), from = this.#projection.ground(at.x, at.y);
    const to = this.#projection.ground(at.x + dx, at.y + dy);
    this.#offsetRegion(code, (area.x + to.x - from.x) / this.#regionLayout.spacing, (area.y + to.y - from.y) / this.#regionLayout.spacing);
    this.#saveRegions();
  }
  #offsetRegion(code: string, x: number, y: number): void {
    const area = this.#baseLayout.areas.find(a => a.code === code);
    if (!area) return;
    const limit = regionOffsetLimit(this.#baseLayout);
    this.#regionLayout.centres[code] = { x: clamp(x, area.x - limit, area.x + limit), y: clamp(y, area.y - limit, area.y + limit) };
    this.#arrangementChanged();
  }
  #arrangementChanged(): void {
    this.#layout = arrangeRegions(this.#baseLayout, this.#regionLayout);
    this.#paintedView = undefined; this.#graphCanvas.style.transform = '';
    this.#viewChanged();
  }
  #residueMS(): number { return this.#regionLayout.routes ? residueLifetime() : 1800; }

  inView(id: string): boolean { return this.#pointVisible(this.#screenPoint(id), 0); }

  *connectedNodes(): IterableIterator<NodeV2> {
    for (const id of this.#layout.connectedNodeIDs) {
      const node = this.#nodesByID.get(id);
      if (node && this.nodeInRegions(id)) yield node;
    }
  }

  adjacentRoutes(nodeID: string): RouteV2[] {
    return [...(this.#adjacentRouteIDs.get(nodeID) ?? [])]
      .map((routeID) => this.#routesByID.get(routeID))
      .filter((route): route is RouteV2 => Boolean(route) && this.nodeInRegions(route!.fromId) && this.nodeInRegions(route!.toId));
  }

  setSelectedNode(nodeID: string | null): void {
    this.#selectedNodeID = nodeID && this.#nodesByID.has(nodeID) ? nodeID : null;
    this.#nodesDirty = true;
    this.#stage.dataset.selectedNodeId = this.#selectedNodeID ?? '';
    this.#stage.dataset.focusedPacketEmphasis = '1';
    this.#requestStaticDraw();
  }

  followPacket(packet: PacketView): void {
    const ids = packet.mode === 'observer' ? [packet.observer.id] : packet.segments.flatMap(hop => [hop.from.id,hop.to.id]);
    const points = ids.map(id => this.#layout.positions.get(id)).filter((p): p is NonNullable<typeof p> => !!p);
    if (!points.length) return;
    if (this.#focusIDs && points.some(point => !this.#focusIDs!.has(point.id))) this.setFocus('all');
    const view=this.#availableViewport();
    if (points.every(p => { const q=this.#screenPoint(p.id); return q.x>=view.left&&q.x<=view.right&&q.y>=view.top&&q.y<=view.bottom; })) return;
    const targets = points.map(p => this.#nodePoint(p.id)!);
    if (packet.mode === 'route') for (const hop of packet.segments) {
      const a = this.#nodePoint(hop.from.id), b = this.#nodePoint(hop.to.id);
      if (a && b) targets.push(graphArcPoint(a, b, 0.5, this.#crossArea(hop.from.id, hop.to.id)));
    }
    this.#framePoints(targets, this.#scale);
  }

  captureFollowArea(): (id: string) => boolean {
    const projection = this.#projection, width = this.#width, height = this.#height;
    return id => { const point = this.#nodePoint(id); if (!point) return false;
      const p = projection.project(point); return p.visible && p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height; };
  }

  holdView(): void { this.#cancelViewAnimation(); }

  selectedNode(): string | null { return this.#selectedNodeID; }

  setFocus(mode: 'all' | 'area' | 'component'): boolean {
    const anchor = this.#selectedNodeID ? this.#layout.positions.get(this.#selectedNodeID) : undefined;
    if (mode !== 'all' && !anchor) return false;
    this.#clearHover();
    this.#focusMode = mode; this.#focusAnchorID = this.#selectedNodeID;
    this.#refreshFocus();
    this.#screenPoints.clear(); this.#screenPaths.clear(); this.#nodesDirty = true; this.#residueProjectionDirty = true;
    this.#requestStaticDraw(); this.#requestMotionFrame();
    return true;
  }

  #refreshFocus(): void {
    this.#layout = arrangeRegions(this.#baseLayout, this.#regionLayout);
    if (this.#focusAnchorID && !this.nodeInRegions(this.#focusAnchorID)) { this.#focusMode = 'all'; this.#focusAnchorID = null; }
    let focus = focusedNodeIDs(this.#layout, this.#focusMode, this.#focusAnchorID);
    if (!focus) this.#focusMode = 'all';
    const components = this.#regionMask ? regionComponents(this.#layout, this.#routesByID.values(), this.#regionMask) : null;
    if (components && this.#focusMode === 'component') {
      const component = components.get(this.#focusAnchorID!);
      focus = new Set([...components].filter(([, group]) => group === component).map(([id]) => id));
    }
    this.#focusIDs = components ? new Set([...components.keys()].filter(id => !focus || focus.has(id))) : focus;
    this.#stage.dataset.connectedNodes = String(components?.size ?? this.#layout.connectedNodeIDs.size);
    this.#stage.dataset.components = String(components ? new Set(components.values()).size : this.#layout.componentCount);
    this.#stage.dataset.areas = String(this.#layout.areas.filter(a => !this.#regionMask || this.#regionMask.has(a.code)).length);
    this.refreshRouteWindow();
    this.#stage.dataset.focusMode = this.#focusMode;
    this.#callbacks.onViewChange?.();
  }

  focusNode(nodeID: string): void {
    const anchor = this.#nodePoint(nodeID);
    if (!anchor) return;
    if (!this.nodeInRegions(nodeID)) this.setRegions([...(this.#regionLayout.regions ?? []), this.#layout.positions.get(nodeID)!.areaCode]);
    if (this.#focusIDs && !this.#focusIDs.has(nodeID)) this.setFocus('all');
    const points = [anchor];
    for (const route of this.adjacentRoutes(nodeID)) {
      if (!this.#visible.has(route.id)) continue;
      const a = this.#nodePoint(route.fromId), b = this.#nodePoint(route.toId);
      if (!a || !b) continue;
      if (this.#focusIDs && (!this.#focusIDs.has(route.fromId) || !this.#focusIDs.has(route.toId))) this.setFocus('all');
      points.push(a, b, graphArcPoint(a, b, 0.5, this.#isInterAreaRoute(route)));
    }
    this.#framePoints(points, 2.5);
  }

  focusRoute(id: string): void {
    const route = this.getRoute(id);
    const a = route && this.#nodePoint(route.fromId), b = route && this.#nodePoint(route.toId);
    if (route && a && b) {
      if (this.#focusIDs && (!this.#focusIDs.has(route.fromId) || !this.#focusIDs.has(route.toId))) this.setFocus('all');
      this.#framePoints([a, b, graphArcPoint(a, b, 0.5, this.#isInterAreaRoute(route))], 2.5);
    }
  }

  is3D(): boolean { return this.#mode3D; }
  tiltDegrees(): number { return Math.round(this.#tilt * 180 / Math.PI); }

  set3D(enabled: boolean): void {
    this.#clearPointers(); this.#cancelViewAnimation(); this.#mode3D = enabled;
    this.#animateView(this.#centerX, this.#centerY, this.#scale, enabled ? this.#yaw : 0, enabled ? GRAPH_TILT : 0);
    this.#stage.dataset.viewMode = enabled ? '3d' : 'top-down';
    this.#callbacks.onViewChange?.();
  }

  rotateBy(radians: number, tiltDelta = 0): void {
    if (!this.#mode3D) return;
    this.#cancelViewAnimation(); this.#yaw += radians;
    this.#tilt = clamp(this.#tilt + tiltDelta, 0.12, MAX_GRAPH_TILT); this.#viewChanged();
  }

  setTilt(degrees: number): void {
    if (!this.#mode3D || !Number.isFinite(degrees)) return;
    this.#cancelViewAnimation(); this.#tilt = clamp(degrees * Math.PI / 180, 0.12, MAX_GRAPH_TILT); this.#viewChanged();
  }

  home(animate = true): void {
    const areas = this.#layout.areas.filter(a => !this.#regionMask || this.#regionMask.has(a.code));
    if (!areas.length) return;
    const bounds = this.#regionMask ? {
      minX: Math.min(...areas.map(a => a.x - a.radius - 42)), maxX: Math.max(...areas.map(a => a.x + a.radius + 42)),
      minY: Math.min(...areas.map(a => a.y - a.radius - 72)), maxY: Math.max(...areas.map(a => a.y + a.radius + 42)),
    } : this.#layout.bounds;
    const points = [{ x: bounds.minX, y: bounds.minY }, { x: bounds.minX, y: bounds.maxY },
      { x: bounds.maxX, y: bounds.minY }, { x: bounds.maxX, y: bounds.maxY },
      { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2, z: 650 }];
    const next = fitGraphCamera(this.#camera(), points, this.#width, this.#height, this.#availableViewport());
    this.#initializedView = true;
    if (animate && !prefersReducedMotion()) this.#animateView(next.x, next.y, next.zoom);
    else {
      this.#cancelViewAnimation();
      this.#centerX = next.x;
      this.#centerY = next.y;
      this.#scale = next.zoom;
      this.#viewChanged();
    }
  }

  addPacket(packet: PacketView): void {
    if (this.#paused) return;
    const now = performance.now();
    const color = payloadColor(packet.payloadType);
    const signature = packetSignature(packet.payloadType);
    const regionTraffic = planRegionTraffic(packet, this.#assignedAreas, now);
    if (regionTraffic) this.#addRegionTrafficPlan(regionTraffic);
    else this.#clearRegionSummary();
    this.#stage.dataset.lastPacketKind = normalizePacketKind(packet.payloadType);
    if (packet.mode === 'observer') {
      this.#stage.dataset.lastPacketHops = '0';
      this.#stage.dataset.lastPacketRange = 'observer';
      if (this.#layout.positions.has(packet.observer.id)) {
        this.#observerWakes.push({ endpoint: packet.observer, color, signature, started: now });
      }
    } else if (packet.segments.length > 0) {
      if (prefersReducedMotion()) {
        for (const segment of packet.segments) this.#addResidue(segment.routeId, segment.from.id, segment.to.id, color, signature, now);
      } else {
        const { duration, weights } = routeTiming(packet.segments);
        const pulses = graphPulses(packet.segments, weights, duration);
        this.#activeRoutes.push({
          packet, color, signature, started: now, duration, weights, pulses,
          arrivals: graphArrivalTimes(pulses, now),
          completedSegments: 0,
          crossRegion: regionTraffic?.crossRegion ?? false,
          longHaul: regionTraffic?.longHaul ?? false,
        });
      }
      this.#stage.dataset.lastPacketHops = String(packet.segments.length);
      this.#stage.dataset.lastPacketRange = !regionTraffic ? 'unknown'
        : regionTraffic.longHaul ? 'long-haul' : regionTraffic.crossRegion ? 'cross-region' : 'local';
    }
    this.#requestMotionFrame();
  }

  preparePacket(packet: PacketView, store: Pick<LiveStore, 'adjacentRoutes'>): boolean {
    if (packet.mode !== 'route' || packet.segments.every((segment) => (
      this.#layout.positions.has(segment.from.id) && this.#layout.positions.has(segment.to.id)
    ))) return false;

    // LiveStore indexes confirmed links immediately, ahead of its route batch.
    // Retain previous arrivals too, so a second new connection cannot displace
    // the first while it is still in flight.
    for (const id of new Set(packet.segments.map(segment => segment.from.id))) {
      for (const route of store.adjacentRoutes(id)) {
        if (this.#routesByID.has(route.id)) continue;
        this.#routesByID.set(route.id, route);
        this.#addAdjacentRoute(route.fromId, route.id);
        this.#addAdjacentRoute(route.toId, route.id);
      }
    }
    this.#baseLayout = extendNetgraphLayout(
      this.#baseLayout,
      [...this.#nodesByID.values()],
      [...this.#routesByID.values()],
      this.#assignedAreas,
    );
    this.#refreshFocus();
    this.#resetProjection();
    this.#residueProjectionDirty = true;
    this.#residueDirty = true;
    this.#nodesDirty = true;
    if (!this.#initializedView) this.home(false);
    this.#requestStaticDraw();
    return true;
  }

  setPaused(paused: boolean): void {
    this.#paused = paused;
    if (!paused && this.#staticPending) this.#requestStaticDraw();
    if (paused) {
      this.#clearHover();
      if (this.#staticFrame) cancelAnimationFrame(this.#staticFrame);
      this.#staticFrame = 0;
      this.#clearPointers();
      this.#cancelViewAnimation();
      this.#clearMotion();
    }
  }

  #clearMotion(): void {
    this.#gpu.batch.clear(); this.#gpu.flush(this.#width, this.#height, this.#dpr);
    this.#lastMotionAt = 0;
    this.#quality.resetSamples();
    this.#activeRoutes = [];
    this.#observerWakes = [];
    this.#residue = [];
    this.#residueCacheAt = -Infinity;
    this.#residueDirty = true;
    this.#regionActivityCues = [];
    this.#regionAreasByTag.clear();
    this.#clearRegionSummary();
    delete this.#stage.dataset.lastPacketKind;
    delete this.#stage.dataset.lastPacketHops;
    delete this.#stage.dataset.lastPacketRange;
    this.#stage.dataset.activeRegionLabels = '0';
    this.#stage.dataset.activeRegionRoles = '';
    this.#stage.dataset.activePackets = '0';
    this.#stage.dataset.residueCount = '0';
    this.#stage.dataset.focusedPacketEmphasis = '1';
    this.#clearResidueCleanup();
    if (this.#motionFrame) cancelAnimationFrame(this.#motionFrame);
    this.#motionFrame = 0;
    this.#packetContext.clearRect(0, 0, this.#width, this.#height);
    this.#residueContext.clearRect(0, 0, this.#width, this.#height);
  }

  project(coordinates: [number, number]): ScreenPoint {
    const nodeID = this.#coordinateNodeIDs.get(coordinateKey(coordinates[0], coordinates[1]));
    return nodeID ? this.#screenPoint(nodeID) : { x: -1_000_000, y: -1_000_000 };
  }

  projectEndpoint(endpoint: EndpointV2): ScreenPoint {
    return this.#screenPoint(endpoint.id);
  }

  projectSegment(segment: { from: EndpointV2; to: EndpointV2; routeId: string }): readonly SurfacePoint[] {
    return this.#routePath(segment.from.id, segment.to.id);
  }

  destroy(): void {
    this.#gpu.destroy();
    window.removeEventListener(DISPLAY_EVENT, this.#refreshAppearance);
    this.#clearPointers();
    this.#stage.removeEventListener('pointerdown', this.#handlePointerDown);
    this.#stage.removeEventListener('pointermove', this.#handlePointerMove);
    this.#stage.removeEventListener('pointerleave', this.#clearHover);
    this.#stage.removeEventListener('pointerup', this.#handlePointerUp);
    this.#stage.removeEventListener('pointercancel', this.#handlePointerCancel);
    this.#stage.removeEventListener('lostpointercapture', this.#handlePointerCancel);
    this.#stage.removeEventListener('wheel', this.#handleWheel);
    this.#stage.removeEventListener('dblclick', this.#handleDoubleClick);
    this.#stage.removeEventListener('contextmenu', this.#handleContextMenu);
    this.#reducedMotionQuery.removeEventListener('change', this.#handleMotionPreference);
    this.#resizeObserver?.disconnect();
    if (!this.#resizeObserver) window.removeEventListener('resize', this.#handleResize);
    if (this.#staticFrame) cancelAnimationFrame(this.#staticFrame);
    if (this.#motionFrame) cancelAnimationFrame(this.#motionFrame);
    this.#clearResidueCleanup();
    this.#cancelViewAnimation();
    this.#residueCanvas.remove();
  }

  #handleResize = (): void => {
    const rect = this.#stage.getBoundingClientRect();
    this.#width = Math.max(1, Math.round(rect.width));
    this.#height = Math.max(1, Math.round(rect.height));
    this.#paintedView = undefined;
    this.#graphCanvas.style.transform = '';
    // Match the map's mobile animation budget instead of painting four pixels
    // per CSS pixel on every frame in an Android WebView.
    this.#dpr = Math.min(this.#lowPowerQuery.matches ? 1.25 : 1.5, Math.max(1, devicePixelRatio || 1));
    this.#regionLabelSprites.clear();
    this.#sizeCanvas(this.#graphCanvas, this.#graphContext);
    this.#sizeCanvas(this.#packetCanvas, this.#packetContext, this.#qualityMode() === 'low' ? 1 : this.#dpr);
    this.#sizeCanvas(this.#residueCanvas, this.#residueContext, this.#qualityMode() === 'low' ? 1 : this.#dpr);
    this.#residueProjectionDirty = true;
    this.#sizeCanvas(this.#nodesCanvas, this.#nodesContext);
    if (!this.#initializedView && this.#layout.positions.size > 0) this.home(false);
    this.#rebaseGesture();
    this.#viewChanged();
  };

  #sizeCanvas(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, dpr = this.#dpr): void {
    const width = Math.round(this.#width * dpr);
    const height = Math.round(this.#height * dpr);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    canvas.style.width = `${this.#width}px`;
    canvas.style.height = `${this.#height}px`;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  #requestStaticDraw(): void {
    // A camera gesture or hidden tab can defer real changes even when the
    // camera itself stays put. Flush the last pending frame on release/resume.
    this.#staticPending = true;
    if (this.#paused) return;
    if (this.#tilt === 0 && !this.#regionDrag && this.#qualityMode() === 'low' && this.#pointers.size && this.#paintedView) {
      this.#stage.dataset.renderState = 'composited';
      return;
    }
    if (this.#staticFrame) return;
    this.#stage.dataset.renderState = 'scheduled';
    this.#staticFrame = requestAnimationFrame(() => {
      this.#staticFrame = 0;
      if (this.#tilt === 0 && !this.#regionDrag && this.#qualityMode() === 'low' && this.#pointers.size && this.#paintedView) return;
      this.#staticPending = false;
      this.#drawStatic();
    });
  }

  #drawStatic(): void {
    const started = performance.now();
    const context = this.#graphContext;
    context.clearRect(0, 0, this.#width, this.#height);
    this.#drawGrid(context);
    this.#drawAreaHalos(context);
    if (this.#regionLayout.routes) this.#drawRoutes(context);
    if (this.#nodesDirty) {
      this.#nodesContext.clearRect(0, 0, this.#width, this.#height);
      this.#drawNodes(this.#nodesContext);
      this.#nodesDirty = false;
    }
    context.drawImage(this.#nodesCanvas, 0, 0, this.#width, this.#height);
    this.#drawAreaLabels(context);
    this.#paintedView = { x: this.#centerX, y: this.#centerY, scale: this.#scale };
    this.#graphCanvas.style.transform = '';
    this.#stage.dataset.staticDrawMs = (performance.now() - started).toFixed(1);
    this.#stage.dataset.renderState = 'idle';
    if (this.#firstPaintPending) {
      this.#firstPaintPending = false;
      this.#stage.dataset.ready = 'true';
      revealScene(this.#graphCanvas);
    }
  }

  #drawGrid(context: CanvasRenderingContext2D): void {
    if (this.#tilt > 0) {
      const step = 10 ** Math.ceil(Math.log10(60 / this.#scale));
      const cx = Math.round(this.#centerX / step) * step, cy = Math.round(this.#centerY / step) * step;
      context.save(); context.beginPath();
      for (let i = -12; i <= 12; i++) {
        for (const [a, b] of [[{ x: cx + i * step, y: cy - 12 * step }, { x: cx + i * step, y: cy + 12 * step }],
          [{ x: cx - 12 * step, y: cy + i * step }, { x: cx + 12 * step, y: cy + i * step }]]) {
          const from = this.#projection.project(a!), to = this.#projection.project(b!);
          if (from.visible && to.visible) { context.moveTo(from.x, from.y); context.lineTo(to.x, to.y); }
        }
      }
      context.strokeStyle = lightScene() ? 'rgba(35,82,88,0.08)' : 'rgba(93,176,183,0.07)';
      context.lineWidth = 0.7; context.stroke(); context.restore(); return;
    }
    const spacing = Math.max(42, Math.min(96, 64 * this.#scale));
    const offsetX = modulo(this.#width / 2 - this.#centerX * this.#scale, spacing);
    const offsetY = modulo(this.#height / 2 - this.#centerY * this.#scale, spacing);
    context.save();
    context.strokeStyle = lightScene() ? 'rgba(35, 82, 88, 0.1)' : 'rgba(93, 176, 183, 0.075)';
    context.lineWidth = 1;
    context.beginPath();
    for (let x = offsetX; x <= this.#width; x += spacing) {
      context.moveTo(Math.round(x) + 0.5, 0);
      context.lineTo(Math.round(x) + 0.5, this.#height);
    }
    for (let y = offsetY; y <= this.#height; y += spacing) {
      context.moveTo(0, Math.round(y) + 0.5);
      context.lineTo(this.#width, Math.round(y) + 0.5);
    }
    context.stroke();
    context.restore();
  }

  #visibleAreas(): Array<{ area: NetgraphLayout['areas'][number]; point: ScreenPoint; radius: number }> {
    return this.#layout.areas
      .filter(a => !this.#regionMask || this.#regionMask.has(a.code))
      .map((area) => { const point = this.#worldToScreen(area.x, area.y); return { area, point, radius: area.radius * this.#scale * (point.scale ?? 1) }; })
      .filter(({ point, radius }) => (
        point.x + radius >= -80 && point.x - radius <= this.#width + 80
        && point.y + radius >= -80 && point.y - radius <= this.#height + 80
      ));
  }

  #drawAreaHalos(context: CanvasRenderingContext2D): void {
    context.save();
    context.setLineDash([4, 7]);
    for (const { area, point, radius } of this.#visibleAreas()) {
      if (radius < 5) continue;
      if (this.#tilt > 0) {
        context.setLineDash([]); context.beginPath();
        for (let index = 0; index <= 32; index++) {
          const angle = index * Math.PI / 16;
          const p = this.#worldToScreen(area.x + Math.cos(angle) * area.radius, area.y + Math.sin(angle) * area.radius, -8);
          if (index === 0) context.moveTo(p.x, p.y); else context.lineTo(p.x, p.y);
        }
        context.closePath(); context.fillStyle = lightScene() ? 'rgba(212,226,216,0.48)' : 'rgba(15,48,56,0.48)'; context.fill();
        context.strokeStyle = lightScene() ? 'rgba(40,91,94,0.38)' : 'rgba(108,219,212,0.33)';
        context.lineWidth = 1; context.stroke(); continue;
      }
      const edge = Math.max(8, radius);
      const glow = context.createRadialGradient(point.x, point.y, 0, point.x, point.y, edge);
      glow.addColorStop(0, lightScene() ? 'rgba(0, 105, 87, 0.055)' : 'rgba(69, 220, 202, 0.055)');
      glow.addColorStop(0.72, lightScene() ? 'rgba(0, 105, 87, 0.022)' : 'rgba(39, 139, 150, 0.022)');
      glow.addColorStop(1, 'rgba(39, 139, 150, 0)');
      context.beginPath();
      context.arc(point.x, point.y, edge, 0, Math.PI * 2);
      context.fillStyle = glow;
      context.fill();
      context.strokeStyle = lightScene() ? 'rgba(35, 85, 90, 0.36)' : 'rgba(110, 220, 217, 0.25)';
      context.lineWidth = 0.8;
      context.stroke();
    }

    context.restore();
  }

  #drawAreaLabels(context: CanvasRenderingContext2D): void {
    this.#regionLabels = [];
    context.save();
    const occupied: LabelRect[] = [];
    const labels = this.#visibleAreas().sort((left, right) => right.area.nodeCount - left.area.nodeCount || left.area.code.localeCompare(right.area.code));
    for (const { area, point, radius } of labels) {
      const title = `${area.code} · ${area.name}`;
      const detail = `${area.nodeCount.toLocaleString()} ${area.nodeCount === 1 ? 'node' : 'nodes'} · ↔`;
      context.font = '750 11px Inter, ui-sans-serif, system-ui, sans-serif';
      const titleWidth = this.#textWidth(context, title);
      context.font = '600 8px Inter, ui-sans-serif, system-ui, sans-serif';
      const detailWidth = this.#textWidth(context, detail);
      const width = Math.max(titleWidth, detailWidth) + 16;
      const height = 31;
      const x = clamp(point.x - width / 2, 6, Math.max(6, this.#width - width - 6));
      const verticalRadius = radius * Math.cos(this.#tilt);
      let y = point.y - Math.max(22, verticalRadius) - height - 9;
      if (y < 64) y = point.y + Math.max(22, verticalRadius) + 9;
      const labelCenterX = x + width / 2;
      const rect = { x, y, width, height };
      if (x + width < 5 || x > this.#width - 5 || y + height < 5 || y > this.#height - 5) continue;
      if (occupied.some((other) => rectanglesOverlap(rect, other, 5))) continue;
      occupied.push(rect);
      this.#regionLabels.push({ code: area.code, x: x - 6, y: y - 7, width: width + 12, height: 45 });

      const connectorY = y < point.y ? y + height : y;
      context.beginPath();
      context.moveTo(labelCenterX, connectorY);
      context.lineTo(point.x, y < point.y ? point.y - Math.max(8, verticalRadius) : point.y + Math.max(8, verticalRadius));
      context.strokeStyle = lightScene() ? 'rgba(35,85,90,0.3)' : 'rgba(111,219,215,0.18)';
      context.lineWidth = 0.8;
      context.stroke();
      roundRect(context, x, y, width, height, 7);
      context.fillStyle = lightScene() ? 'rgba(247, 249, 241, 0.95)' : 'rgba(4, 17, 22, 0.88)';
      context.fill();
      context.strokeStyle = 'rgba(119, 225, 219, 0.2)';
      context.stroke();
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.font = '750 11px Inter, ui-sans-serif, system-ui, sans-serif';
      context.fillStyle = lightScene() ? '#24474d' : 'rgba(220, 250, 247, 0.92)';
      context.fillText(title, labelCenterX, y + 11);
      context.font = '600 8px Inter, ui-sans-serif, system-ui, sans-serif';
      context.fillStyle = lightScene() ? '#3e5c61' : 'rgba(116, 158, 166, 0.92)';
      context.fillText(detail, labelCenterX, y + 23);
    }
    context.restore();
  }

  #drawRoutes(context: CanvasRenderingContext2D): void {
    const now = trafficNow();
    const detail = this.#qualityMode() !== 'low' && (displayPreferences().detail === 'complete' || this.#visible.items.length < 2000);
    const selected = this.#selectedNodeID;
    const selectedRoutes = new Set(selected ? this.#adjacentRouteIDs.get(selected) : []);
    if (this.#selectedRouteID) selectedRoutes.add(this.#selectedRouteID);
    const inspecting = Boolean(selected || this.#selectedRouteID);
    const groups = new Map<string, { kind: PacketKind; interArea: boolean; paths: (readonly SurfacePoint[])[] }>();
    const recentGroups = new Map<string, { kind: PacketKind; ageBucket: number; intensity: number; interArea: boolean; paths: (readonly SurfacePoint[])[] }>();
    for (const route of this.#visible.items) {
      if (selectedRoutes.has(route.id)) continue;
      const path = this.#routePath(route.fromId, route.toId);
      if (!this.#pathVisible(path, 8)) continue;
      const kind = normalizePacketKind(route.lastKind);
      const interArea = this.#isInterAreaRoute(route);
      const scope = interArea ? 'inter' : 'local';
      const groupKey = `${kind}:${scope}`;
      const group = groups.get(groupKey) ?? { kind, interArea, paths: [] };
      group.paths.push(path);
      groups.set(groupKey, group);
      const age = Math.max(0, now - route.lastHeard);
      if (detail && age <= 60 * 60_000) {
        const ageBucket = Math.min(3, Math.floor(age / (15 * 60_000)));
        const intensity = clamp(Math.round(route.intensity), 0, 4);
        const key = `${kind}:${ageBucket}:${intensity}:${scope}`;
        const recent = recentGroups.get(key) ?? { kind, ageBucket, intensity, interArea, paths: [] };
        recent.paths.push(path);
        recentGroups.set(key, recent);
      }
    }

    context.save();
    context.lineCap = 'round';
    for (const group of groups.values()) {
      context.setLineDash(lineDash());
      context.beginPath();
      for (const path of group.paths) this.#appendPath(context, path);
      context.strokeStyle = lightScene() ? 'rgba(249, 252, 245, 0.85)' : 'rgba(3, 14, 19, 0.8)';
      context.lineWidth = displayPreferences().width + 1.5;
      context.globalAlpha = inspecting ? 0.1 : displayPreferences().opacity;
      context.stroke();
      context.globalAlpha = 1;
      context.strokeStyle = colorWithAlpha(PACKET_KIND_COLORS[group.kind], (inspecting ? 0.1 : lightScene() ? 0.95 : 0.5) * displayPreferences().opacity);
      context.lineWidth = displayPreferences().width;
      context.stroke();
    }

    for (const group of recentGroups.values()) {
      context.setLineDash(lineDash());
      context.beginPath();
      for (const path of group.paths) this.#appendPath(context, path);
      const ageStrength = 1 - (group.ageBucket + 0.5) / 4;
      context.strokeStyle = colorWithAlpha(PACKET_KIND_COLORS[group.kind], ageStrength * (inspecting ? 0.08 : group.interArea ? 0.19 : 0.3));
      context.lineWidth = displayPreferences().width + group.intensity * 0.12;
      context.stroke();
    }

    if (inspecting) {
      context.setLineDash([]);
      for (const routeID of selectedRoutes) {
        const route = this.#routesByID.get(routeID);
        if (!route || !this.#visible.has(route.id)) continue;
        const color = PACKET_KIND_COLORS[normalizePacketKind(route.lastKind)];
        context.beginPath();
        this.#appendRoute(context, route);
        context.strokeStyle = colorWithAlpha(color, 0.18 * displayPreferences().glow);
        context.lineWidth = 7;
        context.stroke();
        context.beginPath();
        this.#appendRoute(context, route);
        context.strokeStyle = colorWithAlpha(color, 0.86);
        context.lineWidth = displayPreferences().width + 0.5;
        context.stroke();
      }
    }
    context.restore();
  }

  #isInterAreaRoute(route: RouteV2): boolean {
    const from = this.#layout.positions.get(route.fromId);
    const to = this.#layout.positions.get(route.toId);
    return Boolean(from && to && from.areaCode !== to.areaCode);
  }

  #appendRoute(context: CanvasRenderingContext2D, route: RouteV2): void {
    const path = this.#routePath(route.fromId, route.toId);
    if (this.#pathVisible(path, 8)) this.#appendPath(context, path);
  }

  #drawNodes(context: CanvasRenderingContext2D): void {
    const selectedRoutes = new Set(this.#selectedNodeID ? this.#adjacentRouteIDs.get(this.#selectedNodeID) : []);
    if (this.#selectedRouteID) selectedRoutes.add(this.#selectedRouteID);
    const selectedNeighbors = new Set<string>();
    for (const routeID of selectedRoutes) {
      const route = this.#routesByID.get(routeID);
      if (!route || !this.#visible.has(route.id)) continue;
      selectedNeighbors.add(route.fromId); selectedNeighbors.add(route.toId);
    }
    const nodeRecords: ScreenNode[] = [];
    for (const position of this.#layout.positions.values()) {
      const node = this.#nodesByID.get(position.id);
      if (!node) continue;
      const point = this.#screenPoint(position.id);
      if (point.x < -24 || point.x > this.#width + 24 || point.y < -24 || point.y > this.#height + 24) continue;
      // At overview zoom, oversized discs overlap hundreds of neighbours and
      // overwhelm both the picture and the rasterizer. Keep every node, with
      // smaller marks until detail zoom (touch hit targets stay unchanged).
      const detail = Math.min(1, Math.sqrt(this.#scale / 0.7));
      const perspective = this.#tilt > 0 ? Math.sqrt(clamp(point.scale ?? 1, 0.5, 1.8)) : 1;
      const radius = clamp(((2.5 + Math.log2(1 + position.degree) * 0.7) * detail + Math.sqrt(this.#scale) * 0.55) * perspective, node.id === this.#selectedNodeID ? 3.5 : 0.9, 8);
      nodeRecords.push({ node, point, radius, degree: position.degree });
    }
    this.#screenNodes = nodeRecords;

    context.save();
    if (this.#tilt > 0 && this.#scale > 0.15) {
      context.beginPath();
      for (const { node, point } of nodeRecords) {
        const position = this.#layout.positions.get(node.id)!;
        const ground = this.#worldToScreen(position.x, position.y);
        context.moveTo(ground.x, ground.y); context.lineTo(point.x, point.y);
      }
      context.strokeStyle = lightScene() ? 'rgba(34,86,91,0.25)' : 'rgba(111,220,213,0.2)'; context.lineWidth = 0.7; context.stroke();
    }
    const groups = new Map<string, { records: ScreenNode[]; selected: boolean; neighbor: boolean; muted: boolean }>();
    for (const record of nodeRecords) {
      const { node } = record;
      const selected = node.id === this.#selectedNodeID;
      const neighbor = selectedNeighbors.has(node.id);
      const muted = Boolean(this.#selectedNodeID || this.#selectedRouteID) && !selected && !neighbor;
      const key = `${node.role}:${selected}:${neighbor}:${muted}`;
      const group = groups.get(key) ?? { records: [], selected, neighbor, muted };
      group.records.push(record);
      groups.set(key, group);
    }
    const palette = scenePalette();
    const detailed = this.#qualityMode() !== 'low' && this.#scale >= .24;
    context.lineJoin = 'round';
    for (const { records, selected, neighbor, muted } of [...groups.values()].sort((a, b) =>
      Number(a.selected) - Number(b.selected) || Number(a.neighbor) - Number(b.neighbor))) {
      const color = ROLE_COLORS[records[0]!.node.role];
      // Small batches avoid both per-node draw overhead and giant overlapping
      // paths that are expensive to tessellate when fully zoomed out.
      for (let offset = 0; offset < records.length; offset += 64) {
        const batch = records.slice(offset, offset + 64);
        if (selected || neighbor) {
          context.beginPath();
          for (const { point, radius } of batch) {
            const glowRadius = radius + (selected ? 11 : 6);
            context.moveTo(point.x + glowRadius, point.y);
            context.arc(point.x, point.y, glowRadius, 0, Math.PI * 2);
          }
          context.fillStyle = colorWithAlpha(color, selected ? 0.16 : 0.09);
          context.fill();
        }
        context.beginPath();
        for (const { node, point, radius } of batch) this.#nodeShape(context, node.role, point, radius);
        // A thin contrasting edge separates shapes where links converge.
        // Leave the smallest overview marks solid so they never shrink to pinholes.
        if (!muted && (detailed || neighbor || selected)) {
          context.strokeStyle = palette.outline;
          context.lineWidth = selected ? 3 : neighbor ? 2.5 : 1.8;
          context.stroke();
        }
        context.fillStyle = colorWithAlpha(color, muted ? .25 : selected || neighbor ? 1 : .88);
        context.fill();
        if (this.#tilt > 0 && detailed && !muted) {
          context.beginPath();
          for (const { point, radius } of batch) {
            if (radius < 3) continue;
            context.moveTo(point.x + radius * .06, point.y - radius * .29);
            context.arc(point.x - radius * .17, point.y - radius * .29, radius * .23, 0, Math.PI * 2);
          }
          context.fillStyle = lightScene() ? 'rgba(255,255,255,0.6)' : 'rgba(229,255,250,0.55)'; context.fill();
        }
        context.beginPath();
        for (const { node, point, radius } of batch) {
          if (!node.observer) continue;
          context.moveTo(point.x + radius + 3.3, point.y);
          context.arc(point.x, point.y, radius + 3.3, 0, Math.PI * 2);
        }
        context.strokeStyle = colorWithAlpha(color, muted ? .16 : .78);
        context.lineWidth = detailed ? 1.2 : .8;
        context.stroke();
        if (selected) {
          // Split reticle remains distinct from an observer's full ring.
          const { point, radius } = batch[0]!;
          context.beginPath();
          for (let i = 0; i < 4; i++) {
            const angle = i * Math.PI / 2;
            context.moveTo(point.x + (radius + 7) * Math.cos(angle - .38), point.y + (radius + 7) * Math.sin(angle - .38));
            context.arc(point.x, point.y, radius + 7, angle - .38, angle + .38);
          }
          context.strokeStyle = palette.outline;
          context.lineWidth = 4;
          context.stroke();
          context.strokeStyle = palette.core;
          context.lineWidth = 1.7;
          context.stroke();
        }
      }
    }

    const labelCandidates = nodeRecords
      .filter(({ node, degree }) => (
        node.id === this.#selectedNodeID
        || this.#selectedRouteID !== null && selectedNeighbors.has(node.id)
        || displayPreferences().detail === 'complete'
        || this.#scale >= 0.42 && degree >= (this.#scale < 0.7 ? 18 : this.#scale < 1.3 ? 8 : 3)
      ))
      .sort((left, right) => Number(right.node.id === this.#selectedNodeID) - Number(left.node.id === this.#selectedNodeID) || right.degree - left.degree)
      .slice(0, displayPreferences().detail === 'complete' ? 500 : this.#scale < 0.7 ? 22 : this.#scale < 1.3 ? 54 : 120);
    const labelBoxes: LabelRect[] = [];
    context.font = `600 ${displayPreferences().textSize === 'large' ? 13 : 11}px Inter, ui-sans-serif, system-ui, sans-serif`;
    context.textBaseline = 'middle';
    for (const { node, point, radius } of labelCandidates) {
      const label = truncateLabel(node.label, 28);
      const width = this.#textWidth(context, label);
      const x = point.x + radius + (node.id === this.#selectedNodeID ? 14 : node.observer ? 9 : 6);
      const y = point.y;
      const box = {x:x-3,y:y-9,width:width+6,height:18};
      if (node.id !== this.#selectedNodeID && labelBoxes.some(other => rectanglesOverlap(box,other,3))) continue;
      labelBoxes.push(box);
      context.fillStyle = lightScene() ? 'rgba(247, 249, 241, 0.9)' : 'rgba(4, 14, 19, 0.78)';
      roundRect(context, x - 3, y - 8, width + 6, 16, 5);
      context.fill();
      context.fillStyle = lightScene() ? '#24474d' : node.id === this.#selectedNodeID ? '#f2ffff' : 'rgba(205, 229, 234, 0.9)';
      context.fillText(label, x, y + 0.5);
    }
    context.restore();
  }

  #nodeShape(context: CanvasRenderingContext2D, role: NodeRole, point: ScreenPoint, radius: number): void {
    if (role === 'room_server') {
      context.moveTo(point.x, point.y - radius * 1.2);
      context.lineTo(point.x + radius * 1.2, point.y);
      context.lineTo(point.x, point.y + radius * 1.2);
      context.lineTo(point.x - radius * 1.2, point.y);
      context.closePath();
    } else if (role === 'sensor') {
      context.rect(point.x - radius, point.y - radius, radius * 2, radius * 2);
    } else if (role === 'companion') {
      // A companion's upright triangle now has comparable area to a repeater.
      context.moveTo(point.x, point.y - radius * 1.4);
      context.lineTo(point.x + radius * 1.25, point.y + radius * .9);
      context.lineTo(point.x - radius * 1.25, point.y + radius * .9);
      context.closePath();
    } else {
      context.moveTo(point.x + radius, point.y);
      context.arc(point.x, point.y, radius, 0, Math.PI * 2);
    }
  }

  #requestMotionFrame(): void {
    if (this.#paused || this.#motionFrame) return;
    // Incoming traffic or a camera change can bring the next cue forward.
    this.#clearResidueCleanup();
    this.#motionFrame = requestAnimationFrame(this.#drawMotion);
  }

  #drawMotion = (now: number): void => {
    const started = performance.now();
    this.#motionFrame = 0;
    const context = this.#packetContext;
    const ratio = this.#qualityMode() === 'low' ? 1 : this.#dpr;
    if (this.#packetCanvas.width !== Math.round(this.#width * ratio)) {
      this.#sizeCanvas(this.#packetCanvas, context, ratio);
      this.#sizeCanvas(this.#residueCanvas, this.#residueContext, ratio);
      this.#residueProjectionDirty = true;
    }
    context.clearRect(0, 0, this.#width, this.#height);
    this.#gpu.batch.begin(this.#width, this.#height);
    this.#stage.dataset.effectsRenderer = this.#gpu.batch.ready ? 'webgl2' : 'canvas2d';
    const lifetime = this.#residueMS();
    // A delayed frame can cross several handoffs or the entire flight. Record
    // each confirmed arrival at its scheduled time before retiring the head.
    for (const route of this.#activeRoutes) this.#recordArrivals(route, now, lifetime);
    this.#activeRoutes = this.#activeRoutes.filter((route) => now - route.started < route.duration + DESTINATION_BLOOM_MS);
    this.#observerWakes = this.#observerWakes.filter((wake) => now - wake.started < NODE_WAKE_MS);
    if (expireDecorations(this.#residue, now, lifetime)) this.#residueProjectionDirty = true;
    this.#regionActivityCues = this.#regionActivityCues.filter((cue) => now < cue.startedAt + cue.duration);
    const reduced = prefersReducedMotion();
    this.#drawResidue(now, reduced);
    this.#stage.dataset.focusedPacketEmphasis = '1';
    const accents = graphAccentQuality(this.#qualityMode(), this.#lowPowerQuery.matches, this.#activeRoutes.length);
    for (const route of this.#activeRoutes) this.#drawActiveRoute(context, route, now, accents);
    for (const wake of this.#observerWakes) this.#drawObserverWake(context, wake, now, reduced);
    this.#gpu.flush(this.#width, this.#height, ratio);
    const regionFrames = activeRegionFrames(this.#regionActivityCues, now, reduced);
    const drawnRegionRoles = this.#drawRegionActivity(context, regionFrames);
    this.#stage.dataset.activePackets = String(this.#activeRoutes.length + this.#observerWakes.length);
    this.#stage.dataset.residueCount = String(this.#residue.length);
    this.#stage.dataset.activeRegionLabels = String(drawnRegionRoles.length);
    this.#stage.dataset.activeRegionRoles = drawnRegionRoles.join(',');
    const visibleMotion = drawnRegionRoles.length > 0
      || this.#activeRoutes.some(({ packet }) => packet.segments.some((segment) => this.#pathVisible(this.#routePath(segment.from.id, segment.to.id), 28)))
      || this.#observerWakes.some((wake) => this.#pointVisible(this.#screenPoint(wake.endpoint.id), 48));
    if (!reduced && visibleMotion) {
      if (displayPreferences().quality === 'auto' && this.#lastMotionAt && this.#quality.sample(now - this.#lastMotionAt, performance.now() - started)) {
        this.#stage.dataset.qualityMode = this.#qualityMode();
      }
      this.#lastMotionAt = now;
      this.#requestMotionFrame();
    } else {
      this.#lastMotionAt = 0;
      this.#quality.resetSamples();
      this.#scheduleMotionCleanup(now);
    }
  };

  #clearRegionSummary(): void {
    const data = this.#stage.dataset;
    if (!data.lastRegionTraffic) return;
    delete data.lastRegionFrom;
    delete data.lastRegionTo;
    delete data.lastRegionTraffic;
    delete data.lastRegionDistanceKm;
  }

  #addRegionTrafficPlan(plan: RegionTrafficPlan): void {
    this.#regionActivityCues = capRegionActivity([...this.#regionActivityCues, ...plan.cues]);
    this.#regionAreasByTag.set(plan.source.code.toLowerCase(), plan.source);
    this.#regionAreasByTag.set(plan.destination.code.toLowerCase(), plan.destination);
    this.#stage.dataset.lastRegionFrom = plan.source.code;
    this.#stage.dataset.lastRegionTo = plan.destination.code;
    this.#stage.dataset.lastRegionTraffic = plan.longHaul ? 'long-haul' : plan.crossRegion ? 'cross-region' : 'local';
    this.#stage.dataset.lastRegionDistanceKm = plan.distanceKm.toFixed(1);
  }

  #drawRegionActivity(
    context: CanvasRenderingContext2D,
    frames: ReadonlyMap<string, RegionPulseFrame>,
  ): string[] {
    if (frames.size === 0) return [];
    const drawnRoles: string[] = [];
    context.save();
    context.textBaseline = 'middle';
    for (const [regionTag, frame] of frames) {
      const area = this.#layout.areas.find((candidate) => candidate.code.toLowerCase() === regionTag);
      const identity = this.#regionAreasByTag.get(regionTag);
      if (!area || !identity || (this.#regionMask && !this.#regionMask.has(area.code))) continue;
      const point = this.#projection.endpoint({ x: area.x, y: area.y });
      const radius = Math.max(18, area.radius * this.#scale);
      if (
        point.x + radius < -120 || point.x - radius > this.#width + 120
        || point.y + radius < -120 || point.y - radius > this.#height + 120
      ) continue;

      const color = PACKET_KIND_COLORS[frame.kind];
      if (displayPreferences().detail === 'auto') {
        const direction = frame.role === 'send' ? 'OUT' : frame.role === 'receive' ? 'IN' : 'LOCAL';
        context.beginPath(); context.arc(point.x,point.y-radius*Math.cos(this.#tilt)-7,3.5,0,Math.PI*2);
        context.fillStyle = colorWithAlpha(color, .55 + frame.intensity*.4); context.fill();
        drawnRoles.push(`${regionTag.toUpperCase()}:${direction}`);
        continue;
      }
      const intensity = clamp(frame.intensity, 0, 1);
      const ringRadius = radius + 8 + frame.spread * (frame.longHaul ? 28 : 18);
      context.beginPath();
      surfaceArc(context, point, ringRadius);
      if (this.#qualityMode() !== 'low') {
        context.strokeStyle = colorWithAlpha(color, intensity * 0.09);
        context.lineWidth = frame.longHaul ? 7 : 4;
        context.stroke();
      }
      context.strokeStyle = colorWithAlpha(color, intensity * (frame.longHaul ? 0.92 : 0.68));
      context.lineWidth = frame.longHaul ? 2.2 : 1.5;
      context.stroke();

      const direction = frame.role === 'send' ? 'OUT' : frame.role === 'receive' ? 'IN' : 'LOCAL';
      const title = `${frame.longHaul ? 'DX · ' : ''}${identity.code} · ${truncateLabel(identity.name, 30)}`;
      const label = this.#regionLabelSprite(title, direction, color);
      const labelWidth = label.width;
      const labelHeight = 30;
      const x = clamp(point.x - labelWidth / 2, 6, Math.max(6, this.#width - labelWidth - 6));
      let y = point.y - radius - labelHeight - 12;
      if (y < 60) y = point.y + radius + 12;
      y = clamp(y, 6, Math.max(6, this.#height - labelHeight - 6));

      context.beginPath();
      context.moveTo(point.x, y < point.y ? y + labelHeight : y);
      context.lineTo(point.x, y < point.y ? point.y - radius : point.y + radius);
      context.strokeStyle = colorWithAlpha(color, intensity * 0.72);
      context.lineWidth = 1;
      context.stroke();

      context.globalAlpha = 0.7 + intensity * 0.3;
      context.drawImage(label.canvas, x, y, labelWidth, labelHeight);
      context.globalAlpha = 1;
      drawnRoles.push(`${regionTag.toUpperCase()}:${direction}`);
    }
    context.restore();
    return drawnRoles;
  }

  #recordArrivals(active: ActiveRoute, now: number, lifetime: number, finish = false): void {
    while (active.completedSegments < active.arrivals.length) {
      const arrival = active.arrivals[active.completedSegments]!;
      if (!finish && arrival > now) break;
      const segment = active.packet.segments[active.completedSegments++]!;
      if (now - arrival < lifetime) {
        this.#addResidue(segment.routeId, segment.from.id, segment.to.id, active.color, active.signature, Math.min(now, arrival));
      }
    }
  }

  #drawResidue(now: number, reduced: boolean): void {
    if (!this.#residue.length && !this.#residueProjectionDirty && !this.#residueDirty) return;
    const interval = this.#qualityMode() === 'low' ? 500 : this.#qualityMode() === 'balanced' ? 250 : 125;
    if (shouldRefreshResidueCache(this.#residueCacheAt, now, this.#residueProjectionDirty, reduced && this.#residueDirty, interval)) {
      this.#residueContext.clearRect(0, 0, this.#width, this.#height);
      this.#drawResidueLines(this.#residueContext, now);
      this.#residueCacheAt = this.#residue.length ? now : -Infinity;
      this.#residueDirty = false;
      this.#residueProjectionDirty = false;
    }
  }

  #drawResidueLines(context: CanvasRenderingContext2D, now: number): void {
    context.save();
    context.lineCap = 'round';
    const { detail, glow } = displayPreferences();
    const crowd = detail === 'auto' ? Math.min(1, 24 / Math.max(1, this.#residue.length)) : 1;
    const ageScale = RESIDUE_MS / Math.max(1, this.#residueMS());
    for (const residue of this.#residue) {
      const path = this.#routePath(residue.fromId, residue.toId);
      if (!this.#pathVisible(path, 12)) continue;
      const age = now - residue.addedAt;
      const style = residueStyle(age * ageScale);
      context.beginPath();
      this.#appendPath(context, path);
      context.strokeStyle = colorWithAlpha(residue.color, style.bloomOpacity * glow * crowd);
      context.lineWidth = style.bloomWidth;
      context.stroke();
      context.strokeStyle = colorWithAlpha(residue.color, style.coreOpacity);
      context.lineWidth = style.coreWidth;
      context.stroke();
    }
    context.restore();
  }

  #drawActiveRoute(context: CanvasRenderingContext2D, active: ActiveRoute, now: number, accents: VisualQuality): void {
    const age = Math.max(0, now - active.started);
    for (const pulse of active.pulses) {
      if (pulse.start > age) break;
      if (age < pulse.start + pulse.duration) this.#drawStationPulse(context, pulse, active.color, age, accents);
    }
    if (age >= active.duration) return;

    const motion = routeMotion(active.weights, age, active.duration);
    const segment = active.packet.segments[motion.segmentIndex];
    if (!segment) return;
    const path = this.#routePath(segment.from.id, segment.to.id);
    if (!this.#pathVisible(path, 24)) return;
    const progress = easeInOut(motion.localProgress);
    showLinkProgress(segment, progress, active.color);
    const head = graphPathPoint(path, progress);
    if (!this.#pointVisible(head, 100)) return;
    const emphasis = active.packet.segments.some((hop) => hop.from.id === this.#selectedNodeID || hop.to.id === this.#selectedNodeID || hop.routeId === this.#selectedRouteID) ? 1.3 : 1;
    if (emphasis > 1) this.#stage.dataset.focusedPacketEmphasis = String(emphasis);
    const settings = displayPreferences();
    const trail = surfaceTrail(path, progress, 68 * settings.trailLength, head);
    const glints = accents !== 'low' && effectStrength() > 0;
    if (this.#gpu.batch.packet(trail, head, active.color, active.signature, emphasis)) {
      if (glints) drawTrailGlints(context, this.#gpu.batch, trail, active.color, age, accents, active.packet.seq);
      return;
    }
    const radius = 3.45 * settings.packetSize * emphasis * graphPacketScale(head.scale);
    if (this.#qualityMode() === 'low' || effectStrength() === 0) {
      traceSurfacePath(context, trail);
      context.strokeStyle = colorWithAlpha(active.color, 0.65);
      context.lineWidth = (active.longHaul ? 3.2 : 2.2) * emphasis;
      context.stroke();
      drawPacketCore(context, head, radius, active.color, active.signature);
      return;
    }
    const tail = trail[0] ?? head;
    const gradient = context.createLinearGradient(tail.x, tail.y, head.x, head.y);
    gradient.addColorStop(0, colorWithAlpha(active.color, 0));
    gradient.addColorStop(0.46, colorWithAlpha(active.color, 0.32));
    gradient.addColorStop(1, colorWithAlpha(active.color, 0.96));
    context.save();
    context.lineCap = 'round';
    // Short, tapered strokes follow the same sampled curve as the packet core.
    for (let index = 1; index < trail.length; index++) {
      const a = trail[index - 1]!, b = trail[index]!;
      if (b.breakBefore) continue;
      context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y);
      context.strokeStyle = gradient;
      context.lineWidth = (1 + 2.7 * index / Math.max(1, trail.length - 1)) * emphasis;
      context.stroke();
    }
    if (glints) drawTrailGlints(context, this.#gpu.batch, trail, active.color, age, accents, active.packet.seq);
    const glowRadius = (active.longHaul ? 15 : active.crossRegion ? 12 : 10) * emphasis;
    if (glints && settings.glow > 0) {
      context.globalAlpha = settings.glow * effectStrength();
      context.drawImage(this.#glowSprite(active.color), head.x - glowRadius, head.y - glowRadius, glowRadius * 2, glowRadius * 2);
      context.globalAlpha = 1;
    }
    drawPacketCore(context, head, radius, active.color, active.signature);
    if (accents === 'full') {
      const previous = trail.at(-2) ?? tail;
      drawPacketSignature(context, head, { x: head.x - previous.x, y: head.y - previous.y }, active.color, active.signature, age);
    }
    context.restore();
  }

  #drawStationPulse(context: CanvasRenderingContext2D, pulse: GraphPulse, color: string, age: number, quality: VisualQuality): void {
    const point = this.#screenPoint(pulse.nodeID);
    if (!this.#pointVisible(point, 42)) return;
    const progress = (age - pulse.start) / pulse.duration;
    const peak = Math.sin(progress * Math.PI);
    const depth = Math.sqrt(graphPacketScale(point.scale));
    const arrival = pulse.kind === 'arrival';
    const radius = depth * (arrival ? 7 + progress * 14 : 5 + progress * 10);
    const opacity = arrival ? peak : 1 - progress;
    const echo = quality !== 'low' && pulse.kind !== 'source' && effectStrength() > .75;
    drawGroundRipple(context, this.#gpu.batch, point, color, progress, opacity * .8, radius, echo);
    if (quality === 'low' || effectStrength() === 0) return;
    const size = depth * (arrival ? 3.5 : 3 + peak * 2);
    const light = peak * .92 * effectStrength();
    if (this.#gpu.batch.disc(point, size, color, light)) return;
    context.beginPath();
    context.arc(point.x, point.y, size, 0, Math.PI * 2);
    context.fillStyle = colorWithAlpha(color, light);
    context.fill();
  }

  #drawObserverWake(context: CanvasRenderingContext2D, wake: ObserverWake, now: number, reduced: boolean): void {
    const age = now - wake.started;
    const point = this.#screenPoint(wake.endpoint.id);
    if (!this.#pointVisible(point, 48)) return;
    const radius = nodeWakeRadius(age, wake.signature, reduced);
    const life = Math.pow(1 - clamp(age / NODE_WAKE_MS, 0, 1), 2);
    context.beginPath();
    surfaceArc(context, point, radius);
    context.strokeStyle = colorWithAlpha(wake.color, life * 0.72);
    context.lineWidth = 1.4;
    context.stroke();
  }

  #addResidue(routeId: string, fromId: string, toId: string, color: string, signature: PacketSignature, addedAt: number): void {
    // Refresh an existing decorative trail without stacking it to white.
    // Active packet heads and their audio articulations are never coalesced.
    const previous = this.#residue.findIndex((item) => item.routeId === routeId && item.fromId === fromId && item.toId === toId && item.color === color);
    if (previous >= 0) {
      if (this.#residue[previous]!.addedAt >= addedAt) return;
      this.#residue.splice(previous, 1);
    }
    this.#residue.push({ routeId, fromId, toId, color, signature, addedAt });
    const limit = this.#lowPowerQuery.matches ? LOW_POWER_MAX_RESIDUE : MAX_RESIDUE;
    if (this.#residue.length > limit) this.#residue.splice(0, this.#residue.length - limit);
    this.#residueDirty = true;
  }

  #rebuildAdjacency(routes: readonly RouteV2[]): void {
    this.#adjacentRouteIDs.clear();
    for (const route of routes) {
      this.#addAdjacentRoute(route.fromId, route.id);
      this.#addAdjacentRoute(route.toId, route.id);
    }
  }

  #addAdjacentRoute(nodeID: string, routeID: string): void {
    const routes = this.#adjacentRouteIDs.get(nodeID) ?? new Set<string>();
    routes.add(routeID);
    this.#adjacentRouteIDs.set(nodeID, routes);
  }

  #scheduleMotionCleanup(now: number): void {
    const nextExpiry = nextGraphWake(now, this.#activeRoutes, this.#observerWakes, this.#regionActivityCues, this.#residue, this.#residueMS());
    if (!Number.isFinite(nextExpiry)) return;
    this.#residueCleanupTimer = window.setTimeout(() => {
      this.#residueCleanupTimer = 0;
      this.#requestMotionFrame();
    }, Math.max(0, nextExpiry - performance.now()));
  }

  #clearResidueCleanup(): void {
    if (!this.#residueCleanupTimer) return;
    window.clearTimeout(this.#residueCleanupTimer);
    this.#residueCleanupTimer = 0;
  }

  #screenPoint(nodeID: string): SurfacePoint {
    if (this.#focusIDs && !this.#focusIDs.has(nodeID)) return {x:-1_000_000,y:-1_000_000};
    const cached = this.#screenPoints.get(nodeID);
    if (cached) return cached;
    const position = this.#nodePoint(nodeID);
    const point = position ? this.#projection.endpoint(position) : { x: -1_000_000, y: -1_000_000 };
    this.#screenPoints.set(nodeID, point);
    return point;
  }

  #pointVisible(point: ScreenPoint, margin: number): boolean {
    return point.x >= -margin && point.y >= -margin && point.x <= this.#width + margin && point.y <= this.#height + margin;
  }

  #textWidth(context: CanvasRenderingContext2D, text: string): number {
    const key = `${context.font}:${text}`;
    let width = this.#textWidths.get(key);
    if (width === undefined) {
      width = context.measureText(text).width;
      if (this.#textWidths.size >= 2048) this.#textWidths.delete(this.#textWidths.keys().next().value!);
      this.#textWidths.set(key, width);
    }
    return width;
  }

  #glowSprite(color: string): HTMLCanvasElement {
    let sprite = this.#glowSprites.get(color);
    if (!sprite) {
      sprite = document.createElement('canvas');
      sprite.width = sprite.height = 64;
      const context = sprite.getContext('2d')!;
      const glow = context.createRadialGradient(32, 32, 0, 32, 32, 32);
      glow.addColorStop(0, colorWithAlpha(color, 0.65));
      glow.addColorStop(0.25, colorWithAlpha(color, 0.3));
      glow.addColorStop(1, colorWithAlpha(color, 0));
      context.fillStyle = glow;
      context.fillRect(0, 0, 64, 64);
      this.#glowSprites.set(color, sprite);
    }
    return sprite;
  }

  #regionLabelSprite(title: string, direction: string, color: string): { canvas: HTMLCanvasElement; width: number } {
    const key = `${title}:${direction}:${color}`;
    const cached = this.#regionLabelSprites.get(key);
    if (cached) return cached;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    context.font = '800 11px Inter, ui-sans-serif, system-ui, sans-serif';
    const titleWidth = context.measureText(title).width;
    context.font = '850 9px Inter, ui-sans-serif, system-ui, sans-serif';
    const directionWidth = context.measureText(direction).width + 12;
    const width = Math.min(Math.max(110, titleWidth + directionWidth + 24), Math.max(110, this.#width - 12));
    canvas.width = Math.ceil(width * this.#dpr);
    canvas.height = Math.ceil(30 * this.#dpr);
    context.scale(this.#dpr, this.#dpr);
    roundRect(context, 1, 1, width - 2, 28, 8);
    context.fillStyle = lightScene() ? 'rgba(247, 249, 241, 0.96)' : 'rgba(3, 13, 18, 0.96)';
    context.fill();
    context.strokeStyle = colorWithAlpha(color, 0.92);
    context.lineWidth = 1.5;
    context.stroke();
    const badgeX = width - directionWidth - 6;
    roundRect(context, badgeX, 6, directionWidth, 18, 6);
    context.fillStyle = colorWithAlpha(color, 0.34);
    context.fill();
    context.strokeStyle = colorWithAlpha(color, 0.8);
    context.stroke();
    context.textBaseline = 'middle';
    context.font = '800 11px Inter, ui-sans-serif, system-ui, sans-serif';
    context.fillStyle = displayColor(color);
    context.fillText(title, 9, 15);
    context.textAlign = 'center';
    context.font = '850 9px Inter, ui-sans-serif, system-ui, sans-serif';
    context.fillText(direction, badgeX + directionWidth / 2, 15.5);
    const sprite = { canvas, width };
    if (this.#regionLabelSprites.size >= 64) this.#regionLabelSprites.delete(this.#regionLabelSprites.keys().next().value!);
    this.#regionLabelSprites.set(key, sprite);
    return sprite;
  }

  #nodePoint(id: string): GraphPoint | undefined {
    const point = this.#layout.positions.get(id);
    return point && { x: point.x, y: point.y, z: this.#nodesByID.get(id)?.observer ? 28 : 18 };
  }

  #camera(): GraphCamera {
    const b = this.#baseLayout.bounds;
    return { x: this.#centerX, y: this.#centerY, zoom: this.#scale, yaw: this.#yaw, tilt: this.#tilt,
      distance: this.#regionDrag?.projection.camera.distance ?? Math.max(1200, Math.hypot(b.maxX - b.minX, b.maxY - b.minY) * 2) * this.#regionLayout.spacing };
  }

  #resetProjection(): void {
    this.#clearHover();
    this.#projection = new GraphProjection(this.#camera(), this.#width, this.#height);
    this.#screenPoints.clear(); this.#screenPaths.clear();
  }

  #worldToScreen(x: number, y: number, z = 0): SurfacePoint { return this.#projection.project({ x, y, z }); }

  #screenToWorld(x: number, y: number): ScreenPoint { return this.#projection.ground(x, y); }

  #crossArea(from: string, to: string): boolean {
    return this.#layout.positions.get(from)?.areaCode !== this.#layout.positions.get(to)?.areaCode;
  }

  #routePath(fromID: string, toID: string): readonly SurfacePoint[] {
    if (this.#focusIDs && (!this.#focusIDs.has(fromID) || !this.#focusIDs.has(toID))) return [];
    const key = `${fromID}>${toID}`;
    const cached = this.#screenPaths.get(key);
    if (cached) return cached;
    const a = this.#nodePoint(fromID), b = this.#nodePoint(toID);
    if (!a || !b) return [];
    const path = projectGraphPath(this.#projection, a, b, this.#crossArea(fromID, toID));
    if (this.#screenPaths.size >= 40_000) this.#screenPaths.delete(this.#screenPaths.keys().next().value!);
    this.#screenPaths.set(key, path);
    return path;
  }

  #pathVisible(path: readonly SurfacePoint[], margin = 8): boolean {
    return path.some((point, i) => i > 0 && !point.breakBefore && segmentNearViewport(path[i - 1]!, point, this.#width, this.#height, margin));
  }

  #appendPath(context: CanvasRenderingContext2D, path: readonly SurfacePoint[]): void {
    for (let i = 0; i < path.length; i++) {
      const p = path[i]!;
      if (i === 0 || p.breakBefore) context.moveTo(p.x, p.y); else context.lineTo(p.x, p.y);
    }
  }

  #availableViewport() {
    const view = followViewport(this.#stage);
    const inspector = document.getElementById('node-inspector-sheet');
    if (inspector && !inspector.hidden) {
      const stage = this.#stage.getBoundingClientRect(), box = inspector.getBoundingClientRect();
      if (box.width > this.#width * 0.65) view.bottom = Math.min(view.bottom, box.top - stage.top - 16);
      else view.right = Math.min(view.right, box.left - stage.left - 16);
    }
    view.right = Math.max(view.left + 48, view.right); view.bottom = Math.max(view.top + 48, view.bottom);
    return view;
  }

  #framePoints(points: readonly GraphPoint[], maximumZoom: number): void {
    const next = fitGraphCamera(this.#camera(), points, this.#width, this.#height, this.#availableViewport(), maximumZoom);
    this.#animateView(next.x, next.y, next.zoom);
  }

  #viewChanged(): void {
    this.#resetProjection();
    this.#residueDirty = true;
    this.#residueProjectionDirty = true;
    this.#nodesDirty = true;
    this.#stage.dataset.regionSpacing = String(this.#regionLayout.spacing);
    this.#stage.dataset.regionFilter = this.#regionLayout.regions?.join(',') ?? 'all';
    this.#stage.dataset.historyRoutes = String(this.#regionLayout.routes);
    this.#stage.dataset.viewScale = String(this.#scale);
    this.#stage.dataset.viewCenter = `${this.#centerX},${this.#centerY}`;
    this.#stage.dataset.viewMode = this.#mode3D ? '3d' : 'top-down';
    this.#stage.dataset.viewYaw = this.#yaw.toFixed(4); this.#stage.dataset.viewTilt = this.#tilt.toFixed(4);
    if (this.#selectedNodeID) {
      const p = this.#screenPoint(this.#selectedNodeID); this.#stage.dataset.selectedNodeScreen = `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }
    if (this.#selectedRouteID) {
      const r = this.getRoute(this.#selectedRouteID);
      if (r) { const p = graphPathPoint(this.#routePath(r.fromId, r.toId), 0.5); this.#stage.dataset.selectedRouteScreen = `${p.x.toFixed(1)},${p.y.toFixed(1)}`; }
    }
    this.#callbacks.onCameraChange?.();
    if (this.#tilt === 0 && !this.#regionDrag && this.#qualityMode() === 'low' && this.#pointers.size && this.#paintedView) {
      // Reuse the actual rendered topology while fingers move. Its affine
      // transform is the same projection used by live packets and hit testing.
      const scale = this.#scale / this.#paintedView.scale;
      const x = (this.#paintedView.x - this.#centerX) * this.#scale + this.#width / 2 * (1 - scale);
      const y = (this.#paintedView.y - this.#centerY) * this.#scale + this.#height / 2 * (1 - scale);
      this.#graphCanvas.style.transform = `matrix(${scale}, 0, 0, ${scale}, ${x}, ${y})`;
    }
    this.#requestStaticDraw();
    if (this.#activeRoutes.length || this.#observerWakes.length || this.#residue.length || this.#regionActivityCues.length) {
      this.#requestMotionFrame();
    }
  }

  #animateView(centerX: number, centerY: number, scale: number, yaw = this.#yaw, tilt = this.#tilt): void {
    this.#cancelViewAnimation();
    if (prefersReducedMotion() || this.#qualityMode() === 'low') {
      this.#centerX = centerX;
      this.#centerY = centerY;
      this.#scale = scale;
      this.#yaw = yaw; this.#tilt = tilt;
      this.#viewChanged();
      return;
    }
    const fromX = this.#centerX;
    const fromY = this.#centerY;
    const fromScale = this.#scale;
    const fromYaw = this.#yaw, fromTilt = this.#tilt;
    const started = performance.now();
    const tick = (now: number): void => {
      const progress = clamp((now - started) / VIEW_ANIMATION_MS, 0, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      this.#centerX = fromX + (centerX - fromX) * eased;
      this.#centerY = fromY + (centerY - fromY) * eased;
      this.#scale = fromScale + (scale - fromScale) * eased;
      this.#yaw = fromYaw + (yaw - fromYaw) * eased;
      this.#tilt = fromTilt + (tilt - fromTilt) * eased;
      this.#viewChanged();
      if (progress < 1) this.#viewFrame = requestAnimationFrame(tick);
      else this.#viewFrame = 0;
    };
    this.#viewFrame = requestAnimationFrame(tick);
  }

  #cancelViewAnimation(): void {
    if (this.#viewFrame) {
      cancelAnimationFrame(this.#viewFrame);
      this.#mode3D = this.#tilt > 0.001;
      if (!this.#mode3D) { this.#tilt = 0; this.#yaw = 0; }
      this.#stage.dataset.viewMode = this.#mode3D ? '3d' : 'top-down';
      this.#callbacks.onViewChange?.();
    }
    this.#viewFrame = 0;
  }

  #nearestNode(x: number, y: number): ScreenNode | null {
    let closest: ScreenNode | null = null;
    let closestDistanceSquared = Infinity;
    for (const node of this.#screenNodes) {
      const point = this.#screenPoint(node.node.id);
      const dx = point.x - x, dy = point.y - y;
      const distance = dx * dx + dy * dy;
      const hitRadius = Math.max(12, node.radius + 6);
      if (distance <= hitRadius * hitRadius && distance < closestDistanceSquared) {
        closest = node;
        closestDistanceSquared = distance;
      }
    }
    return closest ? { ...closest, point: this.#screenPoint(closest.node.id), node: this.#nodesByID.get(closest.node.id) ?? closest.node } : null;
  }

  #nearestRoutes(x: number, y: number): string[] {
    const hits: Array<{ id: string; distance: number }> = [];
    const lit = this.#regionLayout.routes ? null : new Set([
      ...this.#residue.map(r => r.routeId),
      ...this.#activeRoutes.map(a => a.packet.segments[a.completedSegments]?.routeId),
    ]);
    for (const route of this.#visible.items) {
      if (lit && !lit.has(route.id)) continue;
      const path = this.#routePath(route.fromId, route.toId);
      const distance = distanceToGraphPath(path, x, y);
      if (distance <= Math.max(7, displayPreferences().width + 4)) hits.push({ id: route.id, distance });
    }
    return hits.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id)).slice(0, 12).map(hit => hit.id);
  }

  #handleContextMenu = (event: MouseEvent): void => { if (this.#mode3D) event.preventDefault(); };

  #handlePointerDown = (event: PointerEvent): void => {
    if ((event.button !== 0 && !(this.#mode3D && event.button === 2)) || this.#paused) return;
    this.#clearHover();
    this.#cancelViewAnimation();
    this.#rotationGesture = this.#mode3D && (event.button === 2 || event.shiftKey);
    this.#dragMoved = this.#pointers.size > 0 || this.#rotationGesture;
    if (this.#pointers.size) this.#endRegionDrag();
    else if (!this.#rotationGesture) {
      const box = this.#stage.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top;
      const label = this.#regionLabels.find(r => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);
      const area = label && this.#layout.areas.find(a => a.code === label.code);
      if (label && area) {
        this.#regionDrag = { code: label.code, origin: { x: area.x / this.#regionLayout.spacing, y: area.y / this.#regionLayout.spacing },
          projection: this.#projection, anchor: this.#projection.ground(x, y) };
        this.#stage.dataset.movingRegion = label.code;
      }
    }
    this.#pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.#rebaseGesture();
    this.#stage.setPointerCapture(event.pointerId);
    this.#stage.classList.add('is-dragging');
  };

  #handlePointerMove = (event: PointerEvent): void => {
    if (this.#pointers.has(event.pointerId)) {
      this.#pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const [first, second] = this.#pointers.values();
      if (first && second && this.#pinchStart) {
        const { distance, scale, anchor, offset, angle, yaw } = this.#pinchStart;
        this.#scale = clamp(scale * Math.hypot(second.x - first.x, second.y - first.y) / distance, 0.002, 8);
        if (this.#tilt > 0) { const turn = Math.atan2(second.y - first.y, second.x - first.x) - angle;
          this.#yaw = yaw + Math.atan2(Math.sin(turn), Math.cos(turn)); }
        this.#resetProjection();
        const point = this.#screenToWorld((first.x + second.x) / 2 - offset.x, (first.y + second.y) / 2 - offset.y);
        this.#centerX += anchor.x - point.x; this.#centerY += anchor.y - point.y;
        this.#dragMoved = true;
      } else {
        const deltaX = event.clientX - this.#pointerStart.x;
        const deltaY = event.clientY - this.#pointerStart.y;
        if (Math.hypot(deltaX, deltaY) > 4) this.#dragMoved = true;
        if (this.#regionDrag) {
          const rect = this.#stage.getBoundingClientRect(), drag = this.#regionDrag;
          const point = drag.projection.ground(event.clientX - rect.left, event.clientY - rect.top);
          if (this.#dragMoved) this.#offsetRegion(drag.code, drag.origin.x + (point.x - drag.anchor.x) / this.#regionLayout.spacing,
            drag.origin.y + (point.y - drag.anchor.y) / this.#regionLayout.spacing);
          return;
        } else if (this.#rotationGesture) {
          this.#yaw = this.#gestureYaw + deltaX * 0.006;
          this.#tilt = clamp(this.#gestureTilt + deltaY * 0.006, 0.12, MAX_GRAPH_TILT);
        } else {
          const rect = this.#stage.getBoundingClientRect();
          const current = this.#screenToWorld(event.clientX - rect.left, event.clientY - rect.top);
          this.#centerX += this.#viewStart.x - current.x; this.#centerY += this.#viewStart.y - current.y;
        }
      }
      this.#viewChanged();
      return;
    }
    if (event.pointerType === 'touch' || this.#paused) return;
    const rect = this.#stage.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const label = this.#regionLabels.some(r => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);
    this.#stage.classList.toggle('region-hover', label);
    const hovered = label ? null : this.#nearestNode(x, y);
    const nextID = hovered?.node.id ?? null;
    if (nextID === this.#hoveredNodeID) return;
    // The tooltip carries the live label. Repainting every historical link
    // to duplicate that label on the canvas stalls sweeps across dense areas.
    this.#hoveredNodeID = nextID;
    this.#stage.classList.toggle('node-hover', Boolean(hovered));
    this.#callbacks.onNodeHover(hovered?.node ?? null, hovered?.point);
  };

  #clearHover = (): void => {
    this.#stage.classList.remove('region-hover');
    if (!this.#hoveredNodeID) return;
    this.#hoveredNodeID = null;
    this.#stage.classList.remove('node-hover');
    this.#callbacks.onNodeHover(null);
  };

  #handlePointerUp = (event: PointerEvent): void => {
    if (!this.#pointers.has(event.pointerId)) return;
    // A label becomes a drag handle only after movement; a tap still inspects
    // the node or connection beneath it.
    const select = this.#pointers.size === 1 && !this.#dragMoved;
    this.#finishPointer(event.pointerId);
    if (!select) return;
    const rect = this.#stage.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const node = this.#nearestNode(x, y);
    // Keep the forgiving node target, but let a visible line outside the
    // marker itself be picked even when small-screen node targets overlap it.
    const routes = node && Math.hypot(x - node.point.x, y - node.point.y) <= node.radius + 3 ? [] : this.#nearestRoutes(x, y);
    if (routes.length) this.#callbacks.onRouteSelect?.(routes);
    else this.#callbacks.onNodeSelect(node?.node.id ?? null);
  };

  #handlePointerCancel = (event: PointerEvent): void => {
    if (!this.#pointers.has(event.pointerId)) return;
    this.#dragMoved = true;
    this.#finishPointer(event.pointerId);
  };

  #endRegionDrag(): void {
    if (this.#regionDrag) this.#saveRegions();
    this.#regionDrag = undefined; delete this.#stage.dataset.movingRegion;
  }

  #finishPointer(pointerID: number): void {
    this.#endRegionDrag();
    this.#pointers.delete(pointerID);
    if (this.#stage.hasPointerCapture(pointerID)) this.#stage.releasePointerCapture(pointerID);
    // Re-anchor the remaining finger so a pinch can become a drag without a jump.
    this.#rebaseGesture();
    this.#stage.classList.toggle('is-dragging', this.#pointers.size > 0);
    if (!this.#pointers.size && this.#staticPending) this.#requestStaticDraw();
  }

  #rebaseGesture(): void {
    this.#pinchStart = undefined;
    const [first, second] = this.#pointers.values();
    if (!first) return;
    this.#pointerStart = first;
    const rect = this.#stage.getBoundingClientRect();
    this.#viewStart = this.#screenToWorld(first.x - rect.left, first.y - rect.top);
    this.#gestureYaw = this.#yaw; this.#gestureTilt = this.#tilt;
    if (!second) return;
    this.#pinchStart = {
      distance: Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)),
      scale: this.#scale,
      yaw: this.#yaw,
      angle: Math.atan2(second.y - first.y, second.x - first.x),
      anchor: this.#screenToWorld((first.x + second.x) / 2 - rect.left, (first.y + second.y) / 2 - rect.top),
      offset: { x: rect.left, y: rect.top },
    };
  }

  #clearPointers(): void {
    this.#endRegionDrag();
    const ids = [...this.#pointers.keys()];
    this.#pointers.clear();
    this.#pinchStart = undefined;
    this.#stage.classList.remove('is-dragging');
    if (this.#staticPending) this.#requestStaticDraw();
    for (const id of ids) if (this.#stage.hasPointerCapture(id)) this.#stage.releasePointerCapture(id);
  }

  panBy(x: number, y: number): void {
    this.#cancelViewAnimation();
    const point = this.#screenToWorld(this.#width / 2 + x, this.#height / 2 + y);
    this.#centerX = point.x; this.#centerY = point.y;
    this.#viewChanged();
  }

  zoomBy(factor: number): void {
    this.#animateView(this.#centerX, this.#centerY, clamp(this.#scale * factor, 0.002, 8));
  }

  #handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.#cancelViewAnimation();
    const rect = this.#stage.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const anchor = this.#screenToWorld(x, y);
    const nextScale = clamp(this.#scale * Math.exp(-event.deltaY * 0.0012), 0.002, 8);
    this.#scale = nextScale;
    this.#resetProjection();
    const point = this.#screenToWorld(x, y);
    this.#centerX += anchor.x - point.x; this.#centerY += anchor.y - point.y;
    this.#viewChanged();
  };

  #handleDoubleClick = (event: MouseEvent): void => {
    const rect = this.#stage.getBoundingClientRect();
    const anchor = this.#screenToWorld(event.clientX - rect.left, event.clientY - rect.top);
    this.#animateView(anchor.x, anchor.y, clamp(this.#scale * 1.65, 0.002, 8));
  };

  #handleMotionPreference = (): void => {
    this.#stage.dataset.motionMode = prefersReducedMotion() ? 'static' : 'animated';
    if (prefersReducedMotion()) {
      const now = performance.now(), lifetime = this.#residueMS();
      for (const route of this.#activeRoutes) this.#recordArrivals(route, now, lifetime, true);
      this.#activeRoutes = [];
      this.#cancelViewAnimation();
    }
    this.#requestMotionFrame();
  };
}

function coordinateKey(lng: number, lat: number): string {
  return `${lng.toFixed(6)},${lat.toFixed(6)}`;
}


function truncateLabel(label: string, length: number): string {
  return label.length <= length ? label : `${label.slice(0, Math.max(1, length - 1))}…`;
}

function roundRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
}

function rectanglesOverlap(left: LabelRect, right: LabelRect, gap: number): boolean {
  return left.x < right.x + right.width + gap
    && left.x + left.width + gap > right.x
    && left.y < right.y + right.height + gap
    && left.y + left.height + gap > right.y;
}

function modulo(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

function easeInOut(value: number): number {
  const amount = clamp(value, 0, 1);
  return amount < 0.5 ? 2 * amount * amount : 1 - Math.pow(-2 * amount + 2, 2) / 2;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}
