import { longitudeDelta, routeCoordinate, type Coordinate } from './worldGeometry';

export interface Sample { point: Coordinate; key: string; x: number; y: number }
export const STEPS = 96;

// Use a single resolution per transect. At most six distinct tiles, including
// a route that crosses the ±180° seam. Never wrap around a Mercator pole.
export function transect(from: Coordinate, to: Coordinate): Sample[] {
  if (![...from, ...to].every(Number.isFinite) || Math.max(Math.abs(from[1]), Math.abs(to[1])) > 85.05112878) return [];
  const points = Array.from({ length: STEPS + 1 }, (_, i) => routeCoordinate(from, to, i / STEPS));
  for (let z = 14; z >= 0; z--) {
    const size = 2 ** z;
    if (Math.abs(longitudeDelta(from[0], to[0])) * size > 6 * 360) continue;
    const samples = points.map(point => {
      const worldX = (point[0] + 180) / 360 * size;
      const worldY = Math.max(0, Math.min(size - 1e-9,
        (1 - Math.asinh(Math.tan(point[1] * Math.PI / 180)) / Math.PI) / 2 * size));
      const x = Math.floor(worldX), y = Math.floor(worldY);
      return { point, key: z + '/' + ((x % size + size) % size) + '/' + y,
        x: Math.floor((worldX - x) * 256), y: Math.floor((worldY - y) * 256) };
    });
    if (new Set(samples.map(s => s.key)).size <= 6) return samples;
  }
  return [];
}

// https://github.com/tilezen/joerd/blob/master/docs/formats.md#terrarium
export function elevation(r: number, g: number, b: number, a: number): number | null {
  const height = r * 256 + g + b / 256 - 32768;
  return a === 255 && height >= -11000 && height <= 9000 ? height : null;
}

export async function loadElevation(samples: Sample[], signal: AbortSignal): Promise<(number | null)[]> {
  const heights = samples.map((): number | null => null);
  const pending = [...new Set(samples.map(s => s.key))];
  async function read(): Promise<void> {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    while (pending.length && !signal.aborted) {
      const key = pending.shift()!;
      const tile = new AbortController();
      const cancel = () => tile.abort();
      const timer = window.setTimeout(cancel, 4500);
      signal.addEventListener('abort', cancel, { once: true });
      let bitmap: ImageBitmap | undefined;
      try {
        const response = await fetch('https://elevation-tiles-prod.s3.amazonaws.com/terrarium/' + key + '.png',
          { signal: tile.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!response.ok) continue;
        bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' });
        if (signal.aborted || bitmap.width !== 256 || bitmap.height !== 256) continue;
        ctx.clearRect(0, 0, 256, 256);
        ctx.drawImage(bitmap, 0, 0);
        const data = ctx.getImageData(0, 0, 256, 256).data;
        samples.forEach(({ key: id, x, y }, index) => {
          if (id !== key) return;
          const at = (y * 256 + x) * 4;
          heights[index] = elevation(data[at]!, data[at + 1]!, data[at + 2]!, data[at + 3]!);
        });
      } catch {
        // A gap has no measured value. Never connect the two sides or fill with sea level.
      } finally {
        bitmap?.close();
        signal.removeEventListener('abort', cancel);
        window.clearTimeout(timer);
      }
    }
  }
  await Promise.all([read(), read(), read()]);
  return heights;
}
