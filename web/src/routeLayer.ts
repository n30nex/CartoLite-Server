import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap } from 'maplibre-gl';
import type { Feature, LineString } from 'geojson';
import { splitWorldRoute, routeCoordinate, longitudeDelta, type Coordinate } from './worldGeometry';
import { adaptiveSurfacePath, type SurfacePoint } from './terrainProjection';
import { displayColor, displayColorRevision, displayPreferences } from './displayPreferences';

export function terrainRefreshInterval(moving: boolean, quality: 'auto' | 'economy' | 'high'): number {
  if (!moving || quality === 'high') return 200;
  return quality === 'economy' ? 480 : 320;
}

export const ROUTE_WEBGL_LAYER_ID = 'route-exact-webgl';
// From xyz, to xyz, corner (along/side), rgb, alpha, age band.
export const STROKE_VERTEX_FLOATS = 13;
type GL = WebGLRenderingContext | WebGL2RenderingContext;
interface StrokeSegment { from: [number, number, number]; to: [number, number, number]; color: string; opacity: number; band: number }
interface HitPath { id: string; band: number; positions: readonly [number, number, number][] }
interface GPUChunk { buffer: WebGLBuffer; count: number; capacity: number; written: number }
interface Resources { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation>; attributes: number[] }
const GPU_CHUNK_FLOATS = STROKE_VERTEX_FLOATS * 6 * 1024;
interface PreparedMesh {
  chunks: Float32Array[]; buffers: GPUChunk[]; nextChunk: number; origin: [number, number, number]; hitPaths: HitPath[];
  startedAt: number; workMs: number; maximumSliceMs: number; samples: number; maximumUploadBytes: number; maximumAllocationBytes: number; terrain: boolean;
}

export class HistoricalRouteLayer implements CustomLayerInterface {
  readonly id = ROUTE_WEBGL_LAYER_ID;
  readonly type = 'custom' as const;
  // Terrain/buildings provide context; confirmed paths deliberately remain visible.
  readonly renderingMode = '3d' as const;
  #map?: MapLibreMap;
  #gl?: GL;
  #resources?: Resources;
  #solid?: Resources;
  #solidFailed = false;
  #detailFailed = false;
  #routes: readonly Feature<LineString>[] = [];
  #hitPaths: HitPath[] = [];
  #vertexCount = 0;
  #firstDraw = true;
  #dirty = true;
  #visible = false;
  #maximumBand = 3;
  #opacity = 0.8;
  #lightBackground = false;
  #origin: [number, number, number] = [0, 0, 0];
  #lastUploadAt = -Infinity;
  #refreshTimer?: ReturnType<typeof setTimeout>;
  #hitMatrix?: Float32Array;
  #building = false;
  #buildEpoch = 0;
  #prepared?: PreparedMesh;
  #cameraKey = '';
  #hiddenMatrix?: number[];
  #moving = false;
  #resumeDetail = (): void => {
    if (!this.#moving) return;
    this.#moving = false;
    if (!this.#map?.getTerrain() || !this.#visible) return;
    // A completed drag must use the final viewport, including DEM tiles
    // delivered while another mesh was being prepared.
    // jumpTo can fire paired start/end events on consecutive camera frames.
    // Honour the same upload budget and request a final decorated frame.
    this.#scheduleResample();
    this.#map.triggerRepaint();
  };
  #beginMotion = (): void => { this.#moving = true; };
  #clearRefresh(): void {
    if (this.#refreshTimer !== undefined) clearTimeout(this.#refreshTimer);
    this.#refreshTimer = undefined;
  }
  #buffers: GPUChunk[] = [];
  #bufferTerrain = false;
  #colorRevision = -1;

  onAdd(map: MapLibreMap, gl: GL): void {
    this.#map = map;
    this.#gl = gl;
    // Hidden history must not force WebKit to compile or synchronously link
    // the stroke shaders before the first station frame.
    this.#solidFailed = false;
    this.#detailFailed = false;
    delete map.getContainer().dataset.routeFallback;
    this.#addListeners(map);
  }
  #prepareSolid(gl: GL): void {
    try { this.#solid = this.#program(gl, true); } catch { this.#solidFailed = true; }
  }
  #program(gl: GL, solid: boolean): Resources {
    const program = createProgram(gl, solid);
    const uniforms: Record<string, WebGLUniformLocation> = {};
    const names = ['matrix', 'viewport', 'width', 'opacity', 'maximum_band'];
    if (!solid) names.push('glow', 'pattern', 'casing', 'outline', 'simple');
    for (const name of names) {
      const location = gl.getUniformLocation(program, `u_${name}`);
      if (location === null) {
        gl.deleteProgram(program);
        throw new Error(`Missing route uniform: ${name}`);
      }
      uniforms[name] = location;
    }
    const attributes = ['from', 'to', 'corner', 'color', 'alpha', 'band'].map((name) => {
      const location = gl.getAttribLocation(program, `a_${name}`);
      if (location < 0) {
        gl.deleteProgram(program);
        throw new Error(`Missing route attribute: ${name}`);
      }
      return location;
    });
    return { program, uniforms, attributes };
  }
  #addListeners(map: MapLibreMap): void {
    map.on('movestart', this.#beginMotion);
    map.on('moveend', this.#resumeDetail);
    map.on('move', this.#cameraChanged);
    map.on('moveend', this.#cameraChanged);
    map.on('terrain', this.#terrainChanged);
    map.on('sourcedata', this.#sourceChanged);
    this.#dirty = true;
  }
  onRemove(map: MapLibreMap, gl: GL): void {
    map.off('movestart', this.#beginMotion);
    map.off('moveend', this.#resumeDetail);
    this.#moving = false;
    map.off('move', this.#cameraChanged);
    map.off('moveend', this.#cameraChanged);
    map.off('terrain', this.#terrainChanged);
    map.off('sourcedata', this.#sourceChanged);
    map.off('render',this.#settleVisibility);
    this.#hiddenMatrix = undefined;
    this.#clearBuffers();
    if (this.#resources) gl.deleteProgram(this.#resources.program);
    this.#resources = undefined;
    if (this.#solid) gl.deleteProgram(this.#solid.program);
    this.#solid = undefined;
    this.#cancelBuild();
    this.#map = undefined;
    this.#gl = undefined;
    if (this.#refreshTimer !== undefined) clearTimeout(this.#refreshTimer);
    this.#refreshTimer = undefined;
  }
  #cameraChanged = (): void => {
    if (!this.#map) return;
    const location = this.#map.getCenter();
    const canvas = this.#map.getCanvas();
    const key = [location.lng.toFixed(7), location.lat.toFixed(7), this.#map.getZoom().toFixed(3),
      this.#map.getPitch().toFixed(2), this.#map.getBearing().toFixed(2), canvas.clientWidth, canvas.clientHeight,
      JSON.stringify(this.#map.getPadding())].join(':');
    if (key === this.#cameraKey) return;
    this.#cameraKey = key;
    this.#hiddenMatrix = undefined;
    const center = MercatorCoordinate.fromLngLat(location);
    if (this.#map.getTerrain() || Math.abs(center.x - this.#origin[0]) > 1 / 256 || Math.abs(center.y - this.#origin[1]) > 1 / 256) this.#scheduleResample();
  };
  #sourceChanged = (event: { sourceId?: string; sourceDataType?: string }): void => {
    if ((!event.sourceDataType || event.sourceDataType === 'content') && event.sourceId && event.sourceId === this.#map?.getTerrain()?.source) this.#scheduleResample();
  };
  #scheduleResample(): void {
    if (!this.#visible) { this.#dirty = true; return; }
    // Keep transforming the last complete mesh with the live camera matrix.
    // A drag needs fewer expensive DEM rebuilds than a settled view.
    if (this.#dirty) return;
    const interval = terrainRefreshInterval(this.#moving && Boolean(this.#map?.getTerrain()), displayPreferences().quality);
    const delay = Math.max(0, interval - (performance.now() - this.#lastUploadAt));
    if (delay === 0) { this.#clearRefresh(); this.#invalidate(); return; }
    if (this.#refreshTimer !== undefined) return;
    this.#refreshTimer = setTimeout(() => { this.#refreshTimer = undefined; this.#invalidate(); }, delay);
  }
  #invalidate = (): void => { this.#dirty = true; if (this.#visible) this.#map?.triggerRepaint(); };
  #settleVisibility = (): void => { this.#map?.triggerRepaint(); };
  #terrainChanged = (): void => {
    this.#hiddenMatrix = undefined;
    this.#cancelBuild();
    // A flat mesh has neither terrain heights nor viewport culling. Do not draw
    // it in the new 3D camera while the correct terrain geometry is prepared.
    if (Boolean(this.#map?.getTerrain()) !== this.#bufferTerrain) this.#clearBuffers();
    this.#invalidate();
  };
  #clearBuffers(): void {
    if (this.#gl) for (const chunk of this.#buffers) this.#gl.deleteBuffer(chunk.buffer);
    this.#buffers = []; this.#vertexCount = 0; this.#hitPaths = []; this.#hitMatrix = undefined;
  }
  #cancelBuild(): void {
    if (this.#gl && this.#prepared) for (const chunk of this.#prepared.buffers) this.#gl.deleteBuffer(chunk.buffer);
    this.#buildEpoch += 1; this.#building = false; this.#prepared = undefined; this.#dirty = true;
    if (this.#map) this.#map.getContainer().dataset.routeMeshBusy = 'false';
  }
  setRoutes(routes: readonly Feature<LineString>[]): void { this.#cancelBuild(); this.#routes = routes; this.#invalidate(); }
  setOpacity(opacity: number): void { this.#opacity = clamp(opacity, 0.2, 1); this.#map?.triggerRepaint(); }
  setLightBackground(light: boolean): void { if (light !== this.#lightBackground) { this.#cancelBuild(); this.#lightBackground = light; this.#invalidate(); } }
  setVisible(visible: boolean): void {
    if (this.#visible === visible) return;
    this.#visible = visible;
    if (!visible) this.#cancelBuild();
    // Keep this custom layer's slot stable: native visibility changes rebuild
    // terrain's render-to-texture stacks. The draw guard hides the strokes.
    this.#map?.off('render',this.#settleVisibility);
    if (visible && this.#map?.getTerrain()) {
      // An idle terrain frame can be costly on software GPUs. Start the CPU
      // pass with the final hidden frame's projection, then repaint only when
      // there is new geometry to upload. Camera/DEM changes queue a follow-up.
      const matrix = this.#hiddenMatrix;
      this.#hiddenMatrix = undefined;
      if (matrix && !this.#moving && !this.#map.isMoving()) {
        this.#startUpload(matrix, true);
        return;
      }
    } else {
      // The next render already displays every completed solid stroke.
      // A yielded build schedules its own commit frame.
      if (!visible || this.#routes.length <= 2000) this.#map?.once('render',this.#settleVisibility);
    }
    this.#map?.triggerRepaint();
  }
  setMaximumBand(band: number): void {
    const next = clamp(Math.round(band), 0, 3);
    if (next === this.#maximumBand) return;
    this.#maximumBand = next;
    if (this.#map?.getTerrain()) this.#cancelBuild();
    if (this.#visible) this.#map?.triggerRepaint();
  }
  refreshAppearance(): void { this.#map?.triggerRepaint(); }

  pick(point: { x: number; y: number }, allowed: (id: string) => boolean): string | undefined {
    if (!this.#visible || !this.#map?.getTerrain()) return undefined;
    if (!this.#hitMatrix) return undefined;
    const matrix = this.#hitMatrix;
    const width = this.#map.getCanvas().clientWidth; const height = this.#map.getCanvas().clientHeight;
    const project = (position: readonly number[]): SurfacePoint | undefined => {
      const x = position[0]! - this.#origin[0]; const y = position[1]! - this.#origin[1]; const z = position[2]!;
      const w = matrix[3]! * x + matrix[7]! * y + matrix[11]! * z + matrix[15]!;
      if (w <= 0) return undefined;
      return { x: ((matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!) / w + 1) * width / 2,
        y: (1 - (matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!) / w) * height / 2 };
    };
    let best = 7 + displayPreferences().width / 2;
    let found: string | undefined;
    for (const path of this.#hitPaths) {
      if (path.band > this.#maximumBand || !allowed(path.id)) continue;
      const points = path.positions.map(project);
      for (let i = 1; i < points.length; i += 1) {
        const a = points[i - 1]; const b = points[i];
        if (!a || !b) continue;
        const dx = b.x - a.x; const dy = b.y - a.y;
        const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / Math.max(0.001, dx * dx + dy * dy), 0, 1);
        const distance = Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
        if (distance < best) { best = distance; found = path.id; }
      }
    }
    return found;
  }

  async #upload(matrix: readonly number[], outsideRender: boolean): Promise<void> {
    if (!this.#map || !this.#gl) return;
    const map = this.#map;
    // Only consume refreshes known at the start. A tile arriving during a
    // yielded build still needs a pass over the finished scene.
    this.#clearRefresh();
    const started = performance.now();
    const center = MercatorCoordinate.fromLngLat(map.getCenter());
    const origin: [number, number, number] = [center.x, center.y, 0];
    const epoch = ++this.#buildEpoch;
    this.#building = true;
    this.#dirty = false;
    map.getContainer().dataset.routeMeshBusy = 'true';
    const routes = this.#routes;
    const terrain = Boolean(map.getTerrain());
    const sampleElevation = terrain ? terrainBatchSampler(map) : () => 0;
    const bounds = map.getBounds();
    const intersects = terrainViewTest([bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]);
    let candidates = 0;
    const width = map.getCanvas().clientWidth; const height = map.getCanvas().clientHeight;
    type Projection = SurfacePoint & { position: [number, number, number] };
    const projections = new Map<string, Projection>();
    const elevations = new Map<string, [number, number, number]>();
    const project = (point: Coordinate): Projection => {
      const key = point.join(',');
      let result = projections.get(key);
      if (!result) {
        const xyz = position(point, key);
        const [x, y, z] = xyz;
        const w = matrix[3]! * x + matrix[7]! * y + matrix[11]! * z + matrix[15]!;
        const divisor = Math.abs(w) < 1e-9 ? (w < 0 ? -1e-9 : 1e-9) : w;
        result = { position: xyz, x: ((matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!) / divisor + 1) * width / 2,
          y: (1 - (matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!) / divisor) * height / 2 };
        projections.set(key, result);
      }
      return result;
    };
    const position = (point: Coordinate, key = point.join(',')): [number, number, number] => {
      let result = elevations.get(key);
      if (!result) {
        const coordinate: [number, number] = [point[0], point[1]];
        const elevation = sampleElevation(coordinate);
        const mercator = MercatorCoordinate.fromLngLat(coordinate, Number.isFinite(elevation) ? elevation : 0);
        result = [mercator.x, mercator.y, mercator.z];
        elevations.set(key, result);
      }
      return result;
    };
    const segments: StrokeSegment[] = [];
    const hitPaths: HitPath[] = [];
    const chunks: Float32Array[] = [];
    let packed: Float32Array | undefined;
    let packedOffset = 0;
    const append = (values: Float32Array): void => {
      let offset = 0;
      while (offset < values.length) {
        packed ??= new Float32Array(GPU_CHUNK_FLOATS);
        const count = Math.min(GPU_CHUNK_FLOATS - packedOffset, values.length - offset);
        packed.set(values.subarray(offset, offset + count), packedOffset);
        packedOffset += count; offset += count;
        if (packedOffset === GPU_CHUNK_FLOATS) { chunks.push(packed); packed = undefined; packedOffset = 0; }
      }
    };
    let sliceStarted = started;
    let maximumSlice = 0;
    let workMs = 0;
    let visited = 0;
    for (const route of routes) {
      // Off-screen and age-filtered routes skip the normal yield below.
      if (terrain && ++visited % 64 === 0 && performance.now() - sliceStarted >= 5) {
        const slice = performance.now() - sliceStarted;
        maximumSlice = Math.max(maximumSlice, slice);
        workMs += slice;
        await yieldMesh();
        if (this.#map !== map || this.#buildEpoch !== epoch) return;
        sliceStarted = performance.now();
      }
      const rawFrom = route.geometry.coordinates[0]; const rawTo = route.geometry.coordinates.at(-1);
      if (!rawFrom || !rawTo) continue;
      const band = Number(route.properties?.windowBand ?? 3);
      if (terrain) {
        // Reject distant endpoints before creating colours, seam pieces or
        // samples. A link crossing the view can have both ends off screen.
        if (band > this.#maximumBand || !intersects(rawFrom[0]!, rawFrom[1]!, rawTo[0]!, rawTo[1]!)) continue;
        candidates++;
      }
      const color = displayColor(String(route.properties?.color ?? '#73d9cf'), this.#lightBackground);
      const rawOpacity = clamp(Number(route.properties?.opacity ?? 0.4), 0, 1);
      if (rawOpacity === 0) continue;
      const opacity = Math.max(this.#lightBackground ? 0.95 : 0.55, rawOpacity);
      const pieces = splitWorldRoute([rawFrom[0]!, rawFrom[1]!], [rawTo[0]!, rawTo[1]!]);
      for (const pair of pieces) {
        if (!terrain) {
          segments.push({from:position(pair[0]),to:position(pair[1]),color,opacity,band});
          // Bound temporary allocations for large flat scenes as well as terrain.
          if (segments.length * 6 * STROKE_VERTEX_FLOATS >= GPU_CHUNK_FLOATS) {
            chunks.push(strokeVertices(segments, origin));
            segments.length = 0;
            const elapsed = performance.now() - sliceStarted;
            if (elapsed >= 6) {
              maximumSlice = Math.max(maximumSlice, elapsed);
              workMs += elapsed;
              await yieldMesh();
              if (this.#map !== map || this.#buildEpoch !== epoch) return;
              sliceStarted = performance.now();
            }
          }
          continue;
        }
        if (pieces.length > 1 && !intersects(pair[0][0], pair[0][1], pair[1][0], pair[1][1])) continue;
        // Subdivision uses the same exact progress values for projection and
        // packing. Reuse positions from the first pass, including both ends.
        const projectAt = (t: number): Projection => project(
          t === 0 ? pair[0] : t === 1 ? pair[1] : routeCoordinate(pair[0], pair[1], t)
        );
        const seeds = [0, 0.25, 0.5, 0.75, 1].map(projectAt);
        if (seeds.every(p => p.x < -160) || seeds.every(p => p.x > width + 160)
          || seeds.every(p => p.y < -160) || seeds.every(p => p.y > height + 160)) continue;
        const path = adaptiveSurfacePath(t => seeds[t * 4] ?? projectAt(t), pieces.length > 1 ? 3 : 4);
        const positions = collapseCollinearPositions(path.map(p => p.position));
        hitPaths.push({ id: String(route.properties?.id ?? route.id ?? ''), band, positions });
        for (let i = 1; i < positions.length; i += 1) segments.push({ from: positions[i - 1]!, to: positions[i]!, color, opacity, band });
        append(strokeVertices(segments, origin));
        segments.length = 0;
        const elapsed = performance.now() - sliceStarted;
        if (elapsed >= 6) {
          maximumSlice = Math.max(maximumSlice, elapsed);
          workMs += elapsed;
          await yieldMesh();
          if (this.#map !== map || this.#buildEpoch !== epoch) return;
          sliceStarted = performance.now();
        }
      }
    }
    if (terrain) {
      const remainder = packed as Float32Array | undefined;
      if (remainder && packedOffset) chunks.push(remainder.subarray(0, packedOffset));
    } else if (segments.length) chunks.push(strokeVertices(segments, origin));
    if (this.#map !== map || this.#buildEpoch !== epoch) return;
    const finalSlice = performance.now() - sliceStarted;
    workMs += finalSlice;
    maximumSlice = Math.max(maximumSlice, finalSlice);
    this.#prepared = { chunks, buffers: [], nextChunk: 0, origin, hitPaths, startedAt: started, workMs, maximumSliceMs: maximumSlice, samples: terrain ? projections.size : 0, maximumUploadBytes: 0, maximumAllocationBytes: 0, terrain };
    this.#building = false;
    map.getContainer().dataset.routeTerrainCandidates = String(candidates);
    // Synchronous preparation during render is uploaded in this frame.
    if (outsideRender || sliceStarted !== started) map.triggerRepaint();
  }
  #startUpload(matrix: number[], outsideRender = false): void {
    if (this.#colorRevision !== displayColorRevision()) {
      this.#colorRevision = displayColorRevision();
      this.#cancelBuild();
    }
    if (!this.#dirty || this.#building || this.#prepared) return;
    void this.#upload(matrix, outsideRender).catch(() => {
      this.#building = false;
      if (this.#map) this.#map.getContainer().dataset.routeMeshBusy = 'false';
      console.warn('Historical route geometry could not be prepared');
    });
  }
  render(gl: GL, options: CustomRenderMethodInput): void {
    if (!this.#map || this.#gl !== gl) return;
    if (!this.#visible) {
      this.#hiddenMatrix = this.#map.getTerrain() ? Array.from(options.defaultProjectionData.mainMatrix) : undefined;
      return;
    }
    if (this.#dirty || this.#colorRevision !== displayColorRevision()) this.#startUpload(Array.from(options.defaultProjectionData.mainMatrix));
    if (this.#prepared) {
      const commitStarted = performance.now();
      const mesh = this.#prepared;
      do {
        const data = mesh.chunks[mesh.nextChunk];
        if (!data) break;
        let target = mesh.buffers.at(-1);
        if (!target || target.written + data.byteLength > target.capacity) {
          const capacity = mesh.chunks.slice(mesh.nextChunk, mesh.nextChunk + 8).reduce((size, part) => size + part.byteLength, 0);
          const buffer = gl.createBuffer();
          if (!buffer) { this.#cancelBuild(); return; }
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          gl.bufferData(gl.ARRAY_BUFFER, capacity, gl.DYNAMIC_DRAW);
          target = { buffer, count: 0, capacity, written: 0 };
          mesh.buffers.push(target);
          mesh.maximumAllocationBytes = Math.max(mesh.maximumAllocationBytes, capacity);
        } else gl.bindBuffer(gl.ARRAY_BUFFER, target.buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, target.written, data);
        target.written += data.byteLength;
        target.count += data.length / STROKE_VERTEX_FLOATS;
        mesh.maximumUploadBytes = Math.max(mesh.maximumUploadBytes, data.byteLength);
        mesh.chunks[mesh.nextChunk] = new Float32Array(0);
        mesh.nextChunk += 1;
      } while (mesh.nextChunk < mesh.chunks.length && performance.now() - commitStarted < 6);
      const commitMs = performance.now() - commitStarted;
      mesh.workMs += commitMs;
      mesh.maximumSliceMs = Math.max(mesh.maximumSliceMs, commitMs);
      const container = this.#map.getContainer();
      if (mesh.nextChunk === mesh.chunks.length) {
        for (const chunk of this.#buffers) gl.deleteBuffer(chunk.buffer);
        this.#buffers = mesh.buffers;
        this.#bufferTerrain = mesh.terrain;
        this.#origin = mesh.origin;
        this.#hitPaths = mesh.hitPaths;
        this.#vertexCount = this.#buffers.reduce((count, chunk) => count + chunk.count, 0);
        this.#prepared = undefined;
        this.#lastUploadAt = performance.now();
        container.dataset.routeMeshUploadMs = mesh.workMs.toFixed(1);
        container.dataset.routeMeshDurationMs = (this.#lastUploadAt - mesh.startedAt).toFixed(1);
        container.dataset.routeMeshMaxSliceMs = mesh.maximumSliceMs.toFixed(1);
        container.dataset.routeMeshMaxUploadBytes = String(mesh.maximumUploadBytes);
        container.dataset.routeMeshMaxAllocationBytes = String(mesh.maximumAllocationBytes);
        container.dataset.routeTerrainSamples = String(mesh.samples);
        container.dataset.routeMeshBusy = 'false';
      }
      if (this.#prepared || this.#dirty) this.#map.triggerRepaint();
    }
    if (!this.#vertexCount) return;
    const settings = displayPreferences();
    const terminal = document.documentElement.hasAttribute('data-terminal');
    // Preserve every core stroke and pattern; omit decorative passes when a
    // dense close view carries as much geometry as a regional overview.
    const denseOverview = (this.#routes.length > 2000 && (this.#map.getZoom() < 11 || this.#vertexCount > 12000))
      || (this.#bufferTerrain && this.#moving && settings.quality !== 'high');
    // On a dense solid network, clip old segments once per vertex. The
    // fragment shader just blends colour, avoiding millions of discard,
    // pattern and halo tests. Reuse the exact same geometry and width.
    const preferSolid = denseOverview && settings.pattern === 'solid';
    // Try each program at most once per context. A driver may reject the
    // detailed shader but still be able to draw the same geometry in solid.
    if (preferSolid && !this.#solid && !this.#solidFailed) this.#prepareSolid(gl);
    if (!(preferSolid && this.#solid) && !this.#resources && !this.#detailFailed) {
      try { this.#resources = this.#program(gl, false); }
      catch {
        if (gl.isContextLost()) return;
        this.#detailFailed = true;
        if (!this.#solid && !this.#solidFailed) this.#prepareSolid(gl);
        const container = this.#map.getContainer();
        container.dataset.routeFallback = this.#solid ? 'solid' : 'unavailable';
        if (!this.#solid) container.dispatchEvent(new Event('cartolite-route-unavailable'));
      }
    }
    const resources = preferSolid && this.#solid ? this.#solid : this.#resources ?? this.#solid;
    if (!resources) { this.#hitMatrix = undefined; return; }
    const { program, uniforms, attributes } = resources;
    const depth = gl.isEnabled(gl.DEPTH_TEST);
    const cull = gl.isEnabled(gl.CULL_FACE);
    const depthMask = gl.getParameter(gl.DEPTH_WRITEMASK) as boolean;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(program);
    for (const attribute of attributes) gl.enableVertexAttribArray(attribute);
    // Rebase in double precision before uploading floats, keeping close-zoom endpoints aligned.
    const matrix = Array.from(options.defaultProjectionData.mainMatrix);
    for (let row = 0; row < 4; row += 1) matrix[12 + row] = matrix[12 + row]! + matrix[row]! * this.#origin[0] + matrix[4 + row]! * this.#origin[1];
    this.#hitMatrix = new Float32Array(matrix);
    gl.uniformMatrix4fv(uniforms.matrix!, false, this.#hitMatrix);
    gl.uniform2f(uniforms.viewport!, Math.max(1, this.#map.getCanvas().clientWidth), Math.max(1, this.#map.getCanvas().clientHeight));
    gl.uniform1f(uniforms.width!, settings.width * (terminal ? 1.2 : 1));
    if (resources === this.#resources) {
      gl.uniform1f(uniforms.glow!, denseOverview ? 0 : settings.glow * clamp((this.#map.getZoom() - 3) / 7, 0.15, 1));
      gl.uniform1f(uniforms.outline!, denseOverview ? 0 : 1);
      gl.uniform1f(uniforms.simple!, denseOverview ? 1 : 0);
      gl.uniform1f(uniforms.pattern!, settings.pattern === 'dashed' ? 1 : settings.pattern === 'dotted' ? 2 : 0);
      gl.uniform3fv(uniforms.casing!, parseColor(displayColor('#061216',this.#lightBackground)));
    }
    // Character conversion needs a clear foreground signal; keep the same
    // routes/patterns and the user's opacity control, without density dimming.
    gl.uniform1f(uniforms.opacity!, Math.min(1,this.#opacity * (terminal ? 1.35 : settings.detail === 'auto' ? clamp(1 - Math.log2(1 + this.#routes.length / 150) * .1, .38, .9) : 1)));
    gl.uniform1f(uniforms.maximum_band!, this.#maximumBand);
    for (const chunk of this.#buffers) {
      gl.bindBuffer(gl.ARRAY_BUFFER, chunk.buffer);
      let offset = 0;
      [3, 3, 2, 3, 1, 1].forEach((size, index) => {
        gl.vertexAttribPointer(attributes[index]!, size, gl.FLOAT, false, STROKE_VERTEX_FLOATS * 4, offset * 4);
        offset += size;
      });
      gl.drawArrays(gl.TRIANGLES, 0, chunk.count);
    }
    if (this.#firstDraw) {
      this.#firstDraw = false;
      performance.mark('cartolite:routes-drawn');
    }
    gl.depthMask(depthMask);
    if (depth) gl.enable(gl.DEPTH_TEST);
    if (cull) gl.enable(gl.CULL_FACE);
  }
}

interface ElevationMap {
  queryTerrainElevation(point: [number, number]): number | null;
}

/**
 * MapLibre 6.15 samples the terrain actually drawn at each point, with a cheap
 * fallback for unloaded tiles. Reuse that public path so mixed tile levels and
 * arriving DEM data agree with packet projection; no private sampler override.
 */
export function terrainBatchSampler(map: ElevationMap): (point: Coordinate) => number {
  return point => map.queryTerrainElevation([point[0], point[1]]) ?? 0;
}

/** Remove numerical subdivisions of straight 3D chords, preserving real relief. */
export function collapseCollinearPositions(points: readonly [number, number, number][]): [number, number, number][] {
  const result: [number, number, number][] = [];
  for (const point of points) {
    while (result.length >= 2) {
      const a = result[result.length - 2]!; const b = result[result.length - 1]!;
      const dx = point[0] - a[0]; const dy = point[1] - a[1]; const dz = point[2] - a[2];
      const length = dx * dx + dy * dy + dz * dz;
      const t = length > 1e-24 ? ((b[0] - a[0]) * dx + (b[1] - a[1]) * dy + (b[2] - a[2]) * dz) / length : 0;
      if (t < 0 || t > 1 || Math.hypot(b[0] - a[0] - t * dx, b[1] - a[1] - t * dy, b[2] - a[2] - t * dz) > 1e-12) break;
      result.pop();
    }
    result.push(point);
  }
  return result;
}

/** Conservative geographic culling; lines crossing the view are retained. */
export function routeMayIntersectView(a: Coordinate, b: Coordinate, view: readonly [number, number, number, number]): boolean {
  return terrainViewTest(view)(a[0], a[1], b[0], b[1]);
}

// Precompute the padded viewport once per pass. Use the shortest longitude
// interval and check its neighbouring copies, even for wrapped camera bounds.
export function terrainViewTest([west, south, east, north]: readonly [number, number, number, number]) {
  const span = east >= west ? east - west : east + 360 - west;
  const center = west + span / 2;
  const padX = Math.max(0.025, span * 0.15);
  const padY = Math.max(0.025, (north - south) * 0.15);
  const left = west - padX, right = west + span + padX;
  return (lngA: number, latA: number, lngB: number, latB: number): boolean => {
    if (Math.max(latA, latB) < south - padY || Math.min(latA, latB) > north + padY) return false;
    if (span >= 360) return true;
    const x1 = center + longitudeDelta(center, lngA);
    const x2 = x1 + longitudeDelta(lngA, lngB);
    const lo = Math.min(x1, x2), hi = Math.max(x1, x2);
    return (hi >= left && lo <= right) || (hi + 360 >= left && lo + 360 <= right)
      || (hi - 360 >= left && lo - 360 <= right);
  };
}

function yieldMesh(): Promise<void> {
  const { scheduler } = window as Window & { scheduler?: { yield?: () => Promise<void> } };
  return scheduler?.yield?.() ?? new Promise<void>(resolve => setTimeout(resolve, 0));
}

function strokeVertices(segments: readonly StrokeSegment[], origin: [number, number, number] = [0, 0, 0]): Float32Array {
  const data = new Float32Array(segments.length * 6 * STROKE_VERTEX_FLOATS);
  let offset = 0;
  for (const segment of segments) {
    const color = parseColor(segment.color);
    // A stroke's six vertices share endpoints, colour and age. Pack those once;
    // copy the typed values and change only each triangle corner.
    const first=offset;
    for(let axis=0;axis<3;axis++) { data[first+axis]=segment.from[axis]!-origin[axis]!;data[first+3+axis]=segment.to[axis]!-origin[axis]!;data[first+8+axis]=color[axis]!; }
    data[first+11]=segment.opacity;data[first+12]=segment.band;
    for(let vertex=0;vertex<6;vertex++) {
      if(vertex)data.copyWithin(offset,first,first+STROKE_VERTEX_FLOATS);
      data[offset+6]=vertex===1||vertex===2||vertex===4?1:0;
      data[offset+7]=vertex===2||vertex===4||vertex===5?1:-1;
      offset+=STROKE_VERTEX_FLOATS;
    }
  }
  return data;
}
export function historicalRouteVertices(routes: readonly Feature<LineString>[]): Float32Array {
  const segments: StrokeSegment[] = [];
  const position = (p: Coordinate): [number, number, number] => {
    const m = MercatorCoordinate.fromLngLat([p[0], p[1]], 0);
    return [m.x, m.y, m.z];
  };
  for (const route of routes) {
    const a = route.geometry.coordinates[0]; const b = route.geometry.coordinates.at(-1);
    if (!a || !b) continue;
    for (const [from, to] of splitWorldRoute([a[0]!, a[1]!], [b[0]!, b[1]!])) segments.push({
      from: position(from), to: position(to), color: String(route.properties?.color ?? '#73d9cf'),
      opacity: Number(route.properties?.opacity ?? 0.4), band: Number(route.properties?.windowBand ?? 3),
    });
  }
  return strokeVertices(segments);
}

function createProgram(gl: GL, solid: boolean): WebGLProgram {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, `
    precision highp float;
    ${solid ? '#define DENSE_SOLID' : ''}
    uniform float u_maximum_band;
    uniform mat4 u_matrix; uniform vec2 u_viewport; uniform float u_width; uniform float u_glow; uniform float u_outline; uniform float u_simple;
    attribute vec3 a_from; attribute vec3 a_to; attribute vec2 a_corner;
    attribute vec3 a_color; attribute float a_alpha; attribute float a_band;
    varying vec3 v_color; varying float v_alpha; varying float v_band; varying vec2 v_local; varying float v_length;
    void main() {
      vec4 a = u_matrix * vec4(a_from, 1.0); vec4 b = u_matrix * vec4(a_to, 1.0);
      if (a_band > u_maximum_band + 0.1 || a.w < 0.001 || b.w < 0.001 || a_alpha <= 0.0) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
      }
      vec2 delta = (b.xy / b.w - a.xy / a.w) * u_viewport * 0.5;
      float len = max(0.001, length(delta)); vec2 direction = delta / len;
      float extent = u_width * 0.5;
      #ifndef DENSE_SOLID
        if (u_simple <= 0.5) extent += max(0.55, u_outline) + u_glow * 5.0;
      #endif
      vec4 point = mix(a, b, a_corner.x);
      vec2 shift = (direction * (a_corner.x * 2.0 - 1.0) + vec2(-direction.y, direction.x) * a_corner.y) * extent;
      point.xy += shift * 2.0 / u_viewport * point.w;
      gl_Position = point;
      v_local = vec2(mix(-extent, len + extent, a_corner.x), a_corner.y * extent);
      v_length = len; v_color = a_color; v_alpha = a_alpha * step(0.001, a.w) * step(0.001, b.w); v_band = a_band;
    }
  `);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, solid ? `
    precision highp float;
    uniform float u_opacity;
    varying vec3 v_color;
    varying float v_alpha;
    void main() { gl_FragColor = vec4(v_color, v_alpha * u_opacity); }
  ` : `
    precision highp float;
    uniform float u_width; uniform float u_glow; uniform float u_opacity; uniform float u_maximum_band; uniform float u_pattern;
    uniform vec3 u_casing; uniform float u_outline; uniform float u_simple;
    varying vec3 v_color; varying float v_alpha; varying float v_band; varying vec2 v_local; varying float v_length;
    void main() {
      if (v_band > u_maximum_band + 0.1 || v_alpha <= 0.0) discard;
      if (u_simple > 0.5) {
        if (u_pattern > 1.5) {
          float period = u_width * 2.7;
          if (length(vec2(mod(max(0.0, v_local.x), period) - period * 0.5, v_local.y)) > u_width * 0.5) discard;
        } else if (u_pattern > 0.5 && mod(max(0.0, v_local.x), u_width * 7.0) > u_width * 4.0) discard;
        gl_FragColor = vec4(v_color, v_alpha * u_opacity);
        return;
      }
      float x = v_local.x; float outside = max(-x, x - v_length);
      float distance = abs(v_local.y);
      if (outside > 0.0) distance = length(vec2(outside, v_local.y));
      if (u_pattern > 1.5) { float period = u_width * 2.7; distance = max(distance, length(vec2(mod(x, period) - period * 0.5, v_local.y))); }
      else if (u_pattern > 0.5 && mod(max(0.0, x), u_width * 7.0) > u_width * 4.0) discard;
      float core = 1.0 - smoothstep(u_width * 0.5 - 0.45, u_width * 0.5 + 0.55, distance);
      float glow = 0.0; float rim = 0.0; vec3 ink = v_color;
      if (u_glow > 0.001) glow = (1.0 - smoothstep(u_width * 0.5, u_width * 0.5 + 1.0 + u_glow * 5.0, distance)) * u_glow * 0.18;
      if (u_outline > 0.0) rim = (1.0 - smoothstep(u_width * 0.5 + 0.25, u_width * 0.5 + u_outline, distance)) * (1.0 - core);
      if (rim > 0.001) ink = (v_color * core + u_casing * rim) / max(0.001, core + rim);
      // Preserve the coloured centreline. Limit casing to the edge so thin
      // links retain their category at fractional zoom and under rotation.
      float spine = 1.0 - smoothstep(0.0, max(0.5, u_width * 0.5), distance);
      ink = mix(ink, v_color, spine);
      gl_FragColor = vec4(ink, max(core + rim * 0.68, glow) * v_alpha * u_opacity);
    }
  `);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vertex); gl.deleteShader(fragment);
    throw new Error('Unable to create route stroke program');
  }
  gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
  gl.deleteShader(vertex); gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { const error = gl.getProgramInfoLog(program); gl.deleteProgram(program); throw new Error(`Route stroke link failed: ${error}`); }
  return program;
}
function compileShader(gl: GL, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Unable to create route shader');
  gl.shaderSource(shader, source); gl.compileShader(shader);
  // Link status covers both compiles. A synchronous query here would stall
  // before even submitting the other shader to the graphics driver.
  return shader;
}
function parseColor(color: string): [number, number, number] {
  const value = Number.parseInt(/^#[0-9a-f]{6}$/i.test(color) ? color.slice(1) : '73d9cf', 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}
function clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min)); }
