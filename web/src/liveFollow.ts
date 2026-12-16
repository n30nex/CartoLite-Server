import { isFrench } from './language';
import { normalizePacketKind } from './trafficVisuals';
import type { EndpointV2, PacketView } from './types';

export const FOLLOW_DWELL_MS = 10_000;

// Filter on opaque public IDs only. A route is a single subject, even if
// the excluded node is an intermediate relay rather than the first endpoint.
export function ignoredByFollow(packet: PacketView, ids: ReadonlySet<string>): boolean {
  if (!ids.size) return false;
  return packet.mode === 'observer' ? ids.has(packet.observer.id)
    : packet.segments.some(({ from, to }) => ids.has(from.id) || ids.has(to.id));
}

// One pending item bounds memory even during a busy feed. Prefer activity in
// the current view; an equally relevant arrival replaces the older one.
export class FollowQueue {
  #pending?: { packet: PacketView; priority: number; receivedAt: number };
  #nextAt = 0;
  #heldAt?: number;

  #ignored: ReadonlySet<string> = new Set();

  setIgnored(ids: ReadonlySet<string>, current?: PacketView): boolean {
    this.#ignored = ids;
    if (this.#pending && ignoredByFollow(this.#pending.packet, ids)) this.#pending = undefined;
    if (!current || !ignoredByFollow(current, ids)) return false;
    this.#nextAt = 0;
    return true;
  }

  accepts(packet: PacketView): boolean { return !ignoredByFollow(packet, this.#ignored); }

  offer(packet: PacketView, priority: number, now: number): void {
    if (!this.accepts(packet)) return;
    if (!this.#pending || now - this.#pending.receivedAt > FOLLOW_DWELL_MS || priority >= this.#pending.priority) {
      this.#pending = { packet, priority, receivedAt: now };
    }
  }

  take(now: number): PacketView | undefined {
    if (this.#heldAt !== undefined || now < this.#nextAt || !this.#pending) return undefined;
    const pending = this.#pending;
    this.#pending = undefined;
    if (now - pending.receivedAt > FOLLOW_DWELL_MS * 2) return undefined;
    this.#nextAt = now + FOLLOW_DWELL_MS;
    return pending.packet;
  }

  remaining(now: number): number {
    return Math.ceil(Math.max(0, this.#nextAt - (this.#heldAt ?? now)) / 1000);
  }

  setHeld(held: boolean, now: number): void {
    if (held && this.#heldAt === undefined) this.#heldAt = now;
    else if (!held && this.#heldAt !== undefined) { this.#nextAt += now - this.#heldAt; this.#heldAt = undefined; }
  }

  next(): void { this.#nextAt = 0; this.#heldAt = undefined; }

  clear(): void {
    this.#heldAt = undefined;
    this.#pending = undefined;
    this.#nextAt = 0;
  }
}

export function followEndpoints(packet: PacketView): EndpointV2[] {
  const endpoints = packet.mode === 'observer' ? [packet.observer] : packet.segments.flatMap((hop) => [hop.from, hop.to]);
  return [...new Map(endpoints.filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng))
    .map((point) => [point.id, point])).values()];
}

export function followSummary(packet: PacketView): { title: string; detail: string } {
  const kind = normalizePacketKind(packet.payloadType);
  if (packet.mode === 'observer') return { title: packet.observer.label || 'Observer', detail: isFrench() ? `${kind} · entendu ici` : `${kind} · heard here` };
  const first = packet.segments[0]?.from.label || 'Node';
  const last = packet.segments.at(-1)?.to.label || 'Node';
  const hops = packet.segments.length;
  const connected = packet.segments.every((hop, index) => index === 0 || packet.segments[index - 1]!.to.id === hop.from.id);
  if (isFrench()) return {
    title: connected ? `${first} → ${last}` : `${first} · ${hops} liens observés`,
    detail: `${kind} · ${hops} ${hops === 1 ? 'saut confirmé' : 'sauts confirmés'}`,
  };
  return { title: connected ? `${first} → ${last}` : `${first} · ${hops} observed links`, detail: `${kind} · ${hops} confirmed ${hops === 1 ? 'hop' : 'hops'}` };
}

export type FollowScope = { kind: 'everywhere' } | { kind: 'node'; id: string } | { kind: 'area'; bounds: readonly [number, number, number, number] };
export function followsScope(packet: PacketView, scope: FollowScope): boolean {
  if (scope.kind !== 'area') {
    const matches = (point: EndpointV2) => Number.isFinite(point.lat) && Number.isFinite(point.lng)
      && (scope.kind === 'everywhere' || point.id === scope.id);
    return packet.mode === 'observer' ? matches(packet.observer)
      : packet.segments.some(segment => matches(segment.from) || matches(segment.to));
  }
  const points = followEndpoints(packet);
  if (!points.length) return false;
  const [west, south, east, north] = scope.bounds;
  return points.every(point => {
    const lng = ((point.lng + 180) % 360 + 360) % 360 - 180;
    const insideLongitude = east - west >= 360 || (west <= east ? lng >= west && lng <= east : lng >= west || lng <= east);
    return point.lat >= south && point.lat <= north && insideLongitude;
  });
}
