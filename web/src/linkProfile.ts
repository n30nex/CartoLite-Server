import { t } from './language';
import type { NodeV2, RouteSegmentView } from './types';
import type { Coordinate } from './worldGeometry';
import { longitudeDelta } from './worldGeometry';
import { displayColor, prefersReducedMotion } from './displayPreferences';

export function endpointDistanceKM(a: NodeV2, b: NodeV2): number {
  const radians = Math.PI / 180, latitude = (b.lat - a.lat) * radians, longitude = longitudeDelta(a.lng, b.lng) * radians;
  const value = Math.sin(latitude / 2) ** 2 + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(longitude / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, value))));
}

// A single inspector owns the optional overlay. Renderers call this only
// from their existing live frames, with the progress used by that renderer.
let current: LinkProfile | undefined;
export function showLinkProgress(segment: RouteSegmentView, progress: number, color: string): void {
  current?.packet(segment, progress, color);
}

type Cursor = (point?: Coordinate) => void;
const metres = (height: number | null | undefined) => height == null ? '—' : Math.round(height) + ' m';
const kilometres = (km: number) => km.toFixed(km < 10 ? 2 : 1) + ' km';

export class LinkProfile {
  readonly root = document.createElement('details');
  readonly key: string;
  #controller?: AbortController;
  #timeout?: number;
  #dot?: HTMLElement;
  #summary = document.createElement('summary');

  static attach(previous: LinkProfile | undefined, parent: HTMLElement, a: NodeV2, b: NodeV2, cursor?: Cursor): LinkProfile {
    const key = JSON.stringify([a.id, a.lng, a.lat, a.label, b.id, b.lng, b.lat, b.label]);
    if (previous?.key !== key) previous?.destroy();
    const profile = previous?.key === key ? previous : new LinkProfile(key, a, b, cursor);
    const focused = profile.root.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    parent.insertBefore(profile.root, parent.querySelector(':scope > .inspector-window-note, :scope > h3'));
    if (focused) queueMicrotask(() => { if (focused.isConnected) focused.focus({ preventScroll: true }); });
    return profile;
  }

  private constructor(key: string, private readonly a: NodeV2, private readonly b: NodeV2, private readonly cursor?: Cursor) {
    this.key = key;
    this.root.className = 'link-profile';
    this.#summary.textContent = t('Terrain') + ' · ' + kilometres(endpointDistanceKM(a, b));
    this.#summary.setAttribute('aria-label', t('Terrain profile'));
    this.root.append(this.#summary);
    this.root.addEventListener('toggle', () => {
      if (!this.root.isConnected) return;
      if (this.root.open) void this.#load();
      else this.#stop();
    });
  }

  open(): void {
    this.root.open = true;
    this.#summary.focus({ preventScroll: true });
    this.#summary.scrollIntoView({ block: 'nearest' });
  }

  #stop(): void {
    this.#controller?.abort();
    window.clearTimeout(this.#timeout);
    this.#dot = undefined;
    if (current === this) current = undefined;
    this.cursor?.();
    this.root.replaceChildren(this.#summary);
  }
  destroy(): void { this.#stop(); this.root.remove(); }

  async #load(): Promise<void> {
    this.#stop();
    const controller = new AbortController();
    this.#controller = controller;
    const status = document.createElement('div');
    status.setAttribute('role', 'status');
    status.textContent = t('Reading terrain…');
    this.root.append(status);
    try {
      const { transect, loadElevation } = await import('./elevation');
      if (controller.signal.aborted) return;
      const samples = transect([this.a.lng, this.a.lat], [this.b.lng, this.b.lat]);
      const heights = await loadElevation(samples, controller.signal);
      if (controller.signal.aborted) return;
      const known = heights.filter((h): h is number => h !== null);
      if (!known.length) throw new Error('Missing terrain');
      const high = Math.max(...known), low = Math.min(...known);
      const range = Math.max(12, high - low);
      const steps = heights.length - 1;
      const labels = document.createElement('div');
      labels.className = 'profile-endpoints';
      for (const [node, height] of [[this.a, heights[0]], [this.b, heights.at(-1)]] as const) {
        const name = document.createElement('span');
        name.textContent = node.label + ' · ' + metres(height);
        name.title = name.textContent;
        labels.append(name);
      }
      const plot = document.createElement('div');
      plot.className = 'profile-plot';
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 138;
      canvas.setAttribute('aria-hidden', 'true');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      const accent = getComputedStyle(this.root).getPropertyValue('--focus-ring').trim() || '#52ddbe';
      const wash = ctx.createLinearGradient(0, 0, 0, canvas.height);
      wash.addColorStop(0, accent);
      wash.addColorStop(1, 'transparent');
      for (let i = 0; i < heights.length; i++) {
        const h = heights[i];
        if (h == null) continue;
        const x = i * 600 / steps;
        const y = 69 - (h - (low + high) / 2) / range * 112;
        const next = heights[i + 1];
        const x2 = next == null ? x + 1 : (i + 1) * 600 / steps;
        const y2 = next == null ? y : 69 - (next - (low + high) / 2) / range * 112;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2);
        ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.stroke();
        ctx.lineTo(x2, 138); ctx.lineTo(x, 138); ctx.closePath();
        ctx.globalAlpha = .48; ctx.fillStyle = wash; ctx.fill(); ctx.globalAlpha = 1;
      }
      const scrub = document.createElement('input');
      scrub.type = 'range'; scrub.min = '0'; scrub.max = String(steps); scrub.value = String(steps / 2);
      scrub.setAttribute('aria-label', t('Position along connection'));
      const readout = document.createElement('output');
      const update = (mark: boolean) => {
        const i = Number(scrub.value);
        const item = samples[i]!;
        const distance = endpointDistanceKM(this.a, { ...this.a, lng: item.point[0], lat: item.point[1] });
        readout.textContent = kilometres(distance) + ' · ' + (heights[i] == null ? t('No sample') : metres(heights[i])) + ' · ' + t('Peak') + ' ' + metres(high);
        scrub.setAttribute('aria-valuetext', readout.textContent);
        if (mark) this.cursor?.(item.point);
      };
      scrub.addEventListener('input', () => update(true));
      scrub.addEventListener('focus', () => update(true));
      scrub.addEventListener('blur', () => this.cursor?.());
      update(false);
      this.#dot = document.createElement('i');
      this.#dot.hidden = true;
      plot.append(canvas, this.#dot, scrub);
      const note = document.createElement('div');
      note.className = 'profile-note';
      note.append(known.length < heights.length ? t('Partial terrain.') + ' ' : '', t('Ground only') + ' · ');
      const source = document.createElement('a');
      source.href = 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md';
      source.target = '_blank'; source.rel = 'noopener noreferrer'; source.textContent = t('Mapzen sources');
      note.append(source);
      this.root.replaceChildren(this.#summary, labels, plot, readout, note);
      current = this;
    } catch {
      if (controller.signal.aborted) return;
      status.textContent = t('Terrain unavailable.') + ' ';
      const retry = document.createElement('button');
      retry.type = 'button'; retry.textContent = t('Retry');
      retry.onclick = () => { void this.#load(); };
      status.append(retry);
    }
  }

  packet(segment: RouteSegmentView, progress: number, color: string): void {
    if (!this.#dot || !this.root.open || !this.root.isConnected) return;
    const forward = segment.from.id === this.a.id && segment.to.id === this.b.id;
    if (!forward && !(segment.from.id === this.b.id && segment.to.id === this.a.id)) return;
    if (prefersReducedMotion()) return;
    this.#dot.hidden = false;
    this.#dot.style.left = 100 * (forward ? progress : 1 - progress) + '%';
    this.#dot.style.color = displayColor(color);
    window.clearTimeout(this.#timeout);
    this.#timeout = window.setTimeout(() => { if (this.#dot) this.#dot.hidden = true; }, 140);
  }
}
