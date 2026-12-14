import { DISPLAY_EVENT, displayColor, displayPreferences, lightScene, lineDash } from '../displayPreferences';
import { LANGUAGE_EVENT, t } from '../language';
import { payloadColor } from '../trafficVisuals';
import type { NetgraphRenderer } from './renderer';

// Draw only resolved positions and confirmed window links. The full graph
// keeps every route. This small, silent overview has no animation loop.
export function mountRegionPreview(panel: HTMLElement, layout: HTMLDetailsElement, graph: NetgraphRenderer, move: HTMLSelectElement) {
  const preview = document.createElement('figure');
  preview.className = 'region-preview';
  const canvas = document.createElement('canvas');
  canvas.width = 600; canvas.height = 196;
  canvas.setAttribute('aria-hidden', 'true');
  const caption = document.createElement('figcaption');
  const title = document.createElement('span'), counts = document.createElement('span');
  caption.append(title, counts);
  preview.append(canvas, caption);
  layout.querySelector('summary')!.after(preview);

  function paint() {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { layout: graphLayout, routes, focus, selected } = graph.regionPreview();
    const { positions, areas } = graphLayout;
    const prefs = graph.regionLayout(), style = displayPreferences();
    const active = new Set<string>();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, nodes = 0;
    const include = (x: number, y: number, radius = 0) => {
      minX = Math.min(minX, x - radius); maxX = Math.max(maxX, x + radius);
      minY = Math.min(minY, y - radius); maxY = Math.max(maxY, y + radius);
    };
    for (const point of positions.values()) {
      if (focus && !focus.has(point.id)) continue;
      if (point.areaCode) active.add(point.areaCode);
      include(point.x, point.y); nodes++;
    }
    for (const area of areas) if (active.has(area.code)) include(area.x, area.y, area.radius);
    const scale = nodes ? Math.min(286 / Math.max(1, maxX-minX), 86 / Math.max(1, maxY-minY)) : 1;
    const x = (v: number) => 150 + (v - (minX + maxX) / 2) * scale;
    const y = (v: number) => 49 + (v - (minY + maxY) / 2) * scale;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 300, 98);
    ctx.fillStyle = !lightScene() ? '#08151d' : style.basemap === 'streets' ? '#f7efdd' : '#eff6fa';
    ctx.fillRect(0, 0, 300, 98);
    const accent = displayColor('#56e5ce');
    const ink = lightScene() ? '#144559' : '#c9edff';
    const ring = lightScene() ? '#007567' : accent;
    const circle = (cx: number, cy: number, radius: number) => {
      ctx.beginPath(); ctx.arc(x(cx), y(cy), radius, 0, Math.PI * 2);
    };
    const target = move.value;
    for (const area of areas) {
      if (!active.has(area.code)) continue;
      const current = area.code === target;
      ctx.fillStyle = ctx.strokeStyle = current ? ring : ink;
      circle(area.x, area.y, Math.max(3, area.radius * scale));
      ctx.globalAlpha = current ? .19 : .08; ctx.fill();
      ctx.globalAlpha = current ? .92 : .36; ctx.lineWidth = current ? 1.2 : .65; ctx.stroke();
    }
    let links = 0;
    ctx.lineCap = 'round'; ctx.lineWidth = Math.max(.7, style.width * .65);
    ctx.setLineDash(lineDash(ctx.lineWidth)); ctx.globalAlpha = style.opacity;
    for (const route of routes) {
      if (focus && (!focus.has(route.fromId) || !focus.has(route.toId))) continue;
      const a = positions.get(route.fromId), b = positions.get(route.toId);
      if (!a || !b) continue;
      links++;
      if (!prefs.routes || links > 480) continue;
      ctx.strokeStyle = displayColor(payloadColor(route.lastKind));
      ctx.beginPath(); ctx.moveTo(x(a.x), y(a.y)); ctx.lineTo(x(b.x), y(b.y)); ctx.stroke();
    }
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    const radius = nodes > 100 ? 1 : 2.1;
    ctx.beginPath();
    let drawn = 0;
    for (const point of positions.values()) {
      if (focus && !focus.has(point.id)) continue;
      ctx.moveTo(x(point.x) + radius, y(point.y)); ctx.arc(x(point.x), y(point.y), radius, 0, Math.PI*2);
      if (++drawn >= 700) break;
    }
    ctx.fillStyle = ink; ctx.fill();
    const node = selected && positions.get(selected);
    if (node && (!focus || focus.has(node.id))) {
      circle(node.x, node.y, 4); ctx.strokeStyle = ring; ctx.lineWidth = 1.5; ctx.stroke();
    }
    title.textContent = t('Top-down preview');
    counts.textContent = t('Regions') + ' ' + active.size + ' · ' + t('Nodes') + ' ' + nodes + ' · ' +
      (prefs.routes ? t('Links') + ' ' + links : t('Routes hidden'));
    preview.dataset.links = String(prefs.routes ? links : 0);
    preview.dataset.regions = String(active.size);
  }

  let frame = 0;
  const refresh = () => {
    if (frame || panel.hidden || !layout.open || document.hidden) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!panel.hidden && layout.open && !document.hidden) paint();
    });
  };
  const visibility = new MutationObserver(refresh);
  visibility.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  layout.addEventListener('toggle', refresh);
  move.addEventListener('change', refresh);
  window.addEventListener(DISPLAY_EVENT, refresh);
  window.addEventListener(LANGUAGE_EVENT, refresh);
  document.addEventListener('visibilitychange', refresh);
  return { refresh, destroy() {
    visibility.disconnect(); cancelAnimationFrame(frame);
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener(DISPLAY_EVENT, refresh);
    window.removeEventListener(LANGUAGE_EVENT, refresh);
  } };
}
