import type { VisualQuality } from '../packetAnimator';
export { stationPulses as graphPulses, type StationPulse as GraphPulse } from '../packetAnimator';

// Apply the GPU packet-size clamp to Canvas and soften perspective for rings.
// The projected tangent plane supplies orientation, independent of this scale.
export function graphPacketScale(scale = 1): number {
  return Math.max(0.65, Math.min(1.35, scale));
}

// Decoration alone steps down under load. Never drop packet cores or alter time.
export function graphAccentQuality(mode: VisualQuality, compact: boolean, routes: number): VisualQuality {
  if (mode === 'low' || routes > 40) return 'low';
  return compact || routes > 16 ? 'balanced' : mode;
}
