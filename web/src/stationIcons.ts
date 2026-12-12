import type { Map as MapLibreMap } from 'maplibre-gl';

// Small, local radio glyphs. One atlas per style, no external sprite, icon
// font, per-node DOM, or per-frame canvas work. Role colour stays on the rim.
const symbols = {
  repeater: 'M12 9v10 M8 19h8 M8 14a6 6 0 0 1 0-9 M16 14a6 6 0 0 0 0-9 M11 9h2',
  companion: 'M8 6h8v13H8z M10 6V3 M11 15h2 M11 10h2',
  room_server: 'M5 5h14v11h-7l-5 4v-4H5z M9 10h6',
  sensor: 'M4 12h4l2-7 4 14 2-7h4',
  unknown: 'M8 12h8 M12 8v8',
};

export function installStationIcons(map: MapLibreMap): void {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.scale(2, 2);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = 2;
  for (const [role, path] of Object.entries(symbols)) {
    const id = 'station-' + role;
    if (map.hasImage(id)) continue;
    ctx.clearRect(0, 0, 24, 24);
    ctx.beginPath();
    ctx.arc(12, 12, 11.8, 0, Math.PI * 2);
    ctx.fillStyle = '#111729';
    ctx.fill();
    ctx.strokeStyle = '#f3f6ff';
    ctx.stroke(new Path2D(path));
    map.addImage(id, ctx.getImageData(0, 0, 48, 48), { pixelRatio: 2 });
  }
}
