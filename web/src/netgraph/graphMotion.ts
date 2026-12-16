import { DESTINATION_BLOOM_MS, NODE_WAKE_MS, type StationPulse, type VisualQuality } from '../packetAnimator';
export { stationPulses as graphPulses, type StationPulse as GraphPulse } from '../packetAnimator';

// Each confirmed hop ends in exactly one relay or arrival. A source after a
// gap must not consume a slot or move a later hop onto the wrong clock.
export function graphArrivalTimes(pulses: readonly StationPulse[], started: number): number[] {
  const arrivals: number[] = [];
  for (const pulse of pulses) if (pulse.kind !== 'source') arrivals.push(started + pulse.start);
  return arrivals;
}

// Off-screen and reduced-motion scenes sleep until the next visual change.
// Scan in place so a burst never becomes a large array of timer arguments.
export function nextGraphWake(
  now: number,
  routes: readonly { started: number; duration: number; arrivals: number[]; completedSegments: number }[],
  observers: readonly { started: number }[],
  cues: readonly { startedAt: number; duration: number }[],
  residue: readonly { addedAt: number }[],
  lifetime: number,
): number {
  let next = residue.length ? now + 250 : Infinity;
  for (const route of routes) {
    next = Math.min(next, route.arrivals[route.completedSegments] ?? route.started + route.duration + DESTINATION_BLOOM_MS);
  }
  for (const wake of observers) next = Math.min(next, wake.started + NODE_WAKE_MS);
  for (const cue of cues) next = Math.min(next, cue.startedAt > now ? cue.startedAt : cue.startedAt + cue.duration);
  for (const line of residue) next = Math.min(next, line.addedAt + lifetime);
  return next;
}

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
