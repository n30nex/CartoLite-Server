import type { RouteV2 } from '../types';

/** Preserve draw order and route identity on ordinary activity updates. */
export class RouteWindowIndex {
  items: RouteV2[] = [];
  #slots = new Map<string, number>();
  #cutoff = Infinity;
  #earliest = Infinity;

  has(id: string): boolean { return this.#slots.has(id); }

  rebuild(routes: Iterable<RouteV2>, cutoff: number, accept: (route: RouteV2) => boolean): boolean {
    const slots = new Map<string, number>();
    const items: RouteV2[] = [];
    let changed = false;
    this.#earliest = Infinity;
    for (const route of routes) {
      if (route.lastHeard < cutoff || !accept(route)) continue;
      changed ||= !this.has(route.id);
      slots.set(route.id, items.length);
      items.push(route);
      this.#earliest = Math.min(this.#earliest, route.lastHeard);
    }
    changed ||= slots.size !== this.#slots.size;
    this.#cutoff = cutoff;
    this.#slots = slots;
    this.items = items;
    return changed;
  }

  // False requests a full refresh from the authoritative route map. Earliest
  // can be conservatively early after a renewal, but can never miss expiry.
  patch(routes: readonly RouteV2[], cutoff: number, accept: (route: RouteV2) => boolean): boolean {
    if (cutoff < this.#cutoff || cutoff > this.#earliest) return false;
    for (const route of routes) {
      const slot = this.#slots.get(route.id);
      if ((slot !== undefined) !== (route.lastHeard >= cutoff && accept(route))) return false;
      if (slot !== undefined) {
        this.items[slot] = route;
        this.#earliest = Math.min(this.#earliest, route.lastHeard);
      }
    }
    this.#cutoff = cutoff;
    return true;
  }
}
