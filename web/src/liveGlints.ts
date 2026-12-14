import { canvasColorWithAlpha, displayColor, displayPreferences, effectStrength, scenePalette } from './displayPreferences';
import type { GPUEffects } from './gpuEffects';
import { surfaceArc, type SurfacePoint } from './terrainProjection';

import type { PacketSignature } from './trafficVisuals';

/** Keep primary category silhouettes on Canvas even when optional decoration is disabled. */
export function drawPacketCore(context: CanvasRenderingContext2D, point: SurfacePoint, r: number, color: string, signature: PacketSignature): void {
  const palette = scenePalette();
  const { x, y } = point;
  context.beginPath();
  if (signature === 'orbit') {
    context.moveTo(x, y - r); context.lineTo(x + r, y); context.lineTo(x, y + r); context.lineTo(x - r, y); context.closePath();
  } else if (signature === 'tick') {
    context.rect(x - r, y - r, 2 * r, 2 * r);
  } else context.arc(x, y, r, 0, Math.PI * 2);
  context.strokeStyle = palette.outline;
  context.lineWidth = 2;
  context.stroke();
  context.fillStyle = displayColor(color);
  context.fill();
  context.beginPath();
  context.arc(x, y, Math.max(1, r * .38), 0, Math.PI * 2);
  context.fillStyle = palette.core;
  context.fill();
}

type Detail = 'full' | 'balanced' | 'low';

/** Reuse the live renderer clock. Never synthesize hops, own a timer or draw a
 * straight line between samples on opposite sides of the date line. */
export function drawTrailGlints(
  context: CanvasRenderingContext2D, batch: GPUEffects, points: readonly SurfacePoint[],
  color: string, elapsed: number, quality: Detail, seed = 0,
): void {
  if (quality === 'low' || points.length < 2 || !Number.isFinite(elapsed)) return;
  const settings = displayPreferences();
  const strength = effectStrength();
  if (!strength || settings.quality === 'economy' || settings.motion === 'reduced') return;
  const sparkle = strength > .75 && quality === 'full';
  const count = sparkle ? 5 : strength > .75 ? 2 : 1;
  const scale = Math.min(1.35, Math.max(.7, (points.at(-1)!.scale ?? 1) * settings.packetSize));
  const highlight = scenePalette().core;
  let index = 0;
  let covered = 0;
  // Walk backward once by screen distance, independent of sample count. Each
  // filament advances toward the head in its own band and fades before reset.
  for (let i = points.length - 1; i > 0; i--) {
    const a = points[i - 1]!, b = points[i]!;
    if (b.breakBefore) return;
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!Number.isFinite(length)) return;
    if (length < .01) continue;
    const tx = dx / length, ty = dy / length;
    while (index < count) {
      const phase = (elapsed / 860 + (seed & 255) / 256 + index * .37) % 1;
      const back = (10 + (index + 1 - phase) * 7) * scale;
      if (back >= covered + length) break;
      const offset = back - covered;
      const wave = Math.sin(phase * Math.PI);
      const alpha = wave * wave * strength * (.98 - index * .085);
      // The first cue is a directed glint on the route. Remaining flecks
      // form a narrow, alternating wake that stays clear of the packet mark.
      const normal = index === 0 ? 0 : (index % 2 ? -1 : 1) * (1.6 + wave * 1.6) * scale;
      const x = b.x - tx * offset - ty * normal, y = b.y - ty * offset + tx * normal;
      const half = Math.min(index === 0 ? 3.2 * scale : 1.45 * scale, offset, length - offset);
      if (alpha > .035 && half > .15) {
        const hue = index === 0 ? highlight : color;
        if (!batch.glint(x, y, tx, ty, half, 1.55 * scale, hue, alpha)) {
          context.beginPath();
          context.moveTo(x - tx * half, y - ty * half);
          context.lineTo(x + tx * half + ty * scale, y + ty * half - tx * scale);
          context.lineTo(x + tx * half - ty * scale, y + ty * half + tx * scale);
          context.fillStyle = canvasColorWithAlpha(hue, alpha);
          context.fill();
        }
        if (sparkle && index === 1 && wave > .6) {
          const arm = (wave - .6) * 5 * scale;
          if (!batch.glint(x, y, -ty, tx, arm, 1.2 * scale, highlight, alpha)) {
            context.beginPath();
            context.moveTo(x + ty * arm, y - tx * arm);
            context.lineTo(x - ty * arm, y + tx * arm);
            context.lineWidth = scale;
            context.strokeStyle = canvasColorWithAlpha(highlight, alpha);
            context.stroke();
          }
        }
      }
      if (++index === count) return;
    }
    covered += length;
  }
}

function ring(
  context: CanvasRenderingContext2D, batch: GPUEffects, point: SurfacePoint, color: string, radius: number, alpha: number,
): void {
  // The GPU ring shader centres its stroke at 0.84 of the quad radius.
  if (batch.disc(point, radius / .84, color, alpha, 2, true)) return;
  context.strokeStyle = canvasColorWithAlpha(color, alpha);
  context.lineWidth = Math.max(1.1, Math.min(2, radius * .12));
  context.beginPath();
  surfaceArc(context, point, radius);
  context.stroke();
}

/** Both rings use the same local ground plane. The smaller echo is delayed
 * within the original response duration, without extending packet lifetime. */
export function drawGroundRipple(
  context: CanvasRenderingContext2D, batch: GPUEffects, point: SurfacePoint, color: string,
  progress: number, opacity: number, radius: number, echo: boolean,
): void {
  if (!(opacity > 0 && radius > 0) || !Number.isFinite(point.x + point.y + progress + opacity + radius)) return;
  const settings = displayPreferences();
  if (settings.motion === 'reduced') return;
  ring(context, batch, point, color, radius, opacity * .92);
  if (!echo || settings.quality === 'economy' || effectStrength() <= .75 || progress <= .17 || progress >= 1) return;
  const phase = (progress - .17) / .83;
  ring(context, batch, point, color, radius * (.25 + .54 * Math.sqrt(phase)), opacity * .57 * Math.sin(Math.PI * phase));
}
