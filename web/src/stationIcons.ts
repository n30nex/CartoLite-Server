import type { Map as MapLibreMap } from 'maplibre-gl';
import type { NodeRole } from './types';

// Small, local radio glyphs. One atlas per style, no external sprite, icon
// font, per-node DOM, or per-frame canvas work. Role colour stays on the rim.
export const STATION_GLYPHS: Record<NodeRole, string> = {
  repeater: 'M6 5Q2 9 6 13M18 5Q22 9 18 13M12 8v1M8 19l4-9 4 9M10 16h4',
  companion: 'M7 8Q7 7 8 7H16Q17 7 17 8V18Q17 19 16 19H8Q7 19 7 18ZM9 7V3M10 11H14M11 15h2',
  room_server: 'M7 6h10q2 0 2 2v6q0 2-2 2h-4l-5 4v-4H7q-2 0-2-2V8q0-2 2-2ZM9 11h6',
  sensor: 'M4 12H8L10 5L14 19L16 12H20',
  unknown: 'M8 9a4 4 0 1 1 6 3l-2 1v1M12 18v.3',
};

// A fixed neutral centre contrasts with the surrounding role or scope tint.
// Keep it identical in the legend, including when scene and UI palettes differ.
const disc = '#0a1626';
const ink = '#f5fbff';
export function stationSymbol(role: NodeRole): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="12" fill="${disc}"/><path d="${STATION_GLYPHS[role]}" fill="none" stroke="${ink}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

export function installStationIcons(map: MapLibreMap): void {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.scale(2, 2);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.2;
  for (const [role, path] of Object.entries(STATION_GLYPHS)) {
    const id = 'station-' + role;
    if (map.hasImage(id)) continue;
    ctx.clearRect(0, 0, 24, 24);
    ctx.beginPath();
    ctx.arc(12, 12, 11.8, 0, Math.PI * 2);
    ctx.fillStyle = disc;
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.stroke(new Path2D(path));
    map.addImage(id, ctx.getImageData(0, 0, 48, 48), { pixelRatio: 2 });
  }
}
