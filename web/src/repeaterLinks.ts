import { isFrench, t } from './language';
import { endpointDistanceKM } from './linkProfile';
import type { NeighborView, NodeInspectorModel } from './nodeInspector';
import type { NodeV2 } from './types';
import { longitudeDelta } from './worldGeometry';

export type LinkSort = 'recent' | 'observations' | 'distance';

export interface RepeaterLink extends NeighborView {
  distanceKm: number | null;
  /** Initial bearing from the selected position, never a packet direction. */
  bearing: number | null;
}

export interface RepeaterLinks {
  links: RepeaterLink[];
  /** Cumulative reports on these links. The window filters links, not their counters. */
  observations: number;
  repeaters: number;
  latest: number | null;
  farthestKm: number | null;
}

function hasPosition(node: NodeV2): boolean {
  return Number.isFinite(node.lat) && Math.abs(node.lat) <= 90
    && Number.isFinite(node.lng) && Math.abs(node.lng) <= 180;
}

function initialBearing(a: NodeV2, b: NodeV2): number | null {
  const radians = Math.PI / 180;
  const from = a.lat * radians;
  const to = b.lat * radians;
  const delta = longitudeDelta(a.lng, b.lng) * radians;
  const east = Math.sin(delta) * Math.cos(to);
  const north = Math.cos(from) * Math.sin(to) - Math.sin(from) * Math.cos(to) * Math.cos(delta);
  // Coincident and antipodal positions have no unique direction.
  if (Math.abs(a.lat) === 90 || Math.hypot(east, north) < 1e-12) return null;
  return (Math.round(Math.atan2(east, north) / radians) + 360) % 360;
}

/** Reuse the inspector's unique, window-filtered neighbours, never infer links from proximity. */
export function buildRepeaterLinks(
  model: NodeInspectorModel,
  nodes: Pick<ReadonlyMap<string, NodeV2>, 'get'>,
): RepeaterLinks {
  const { node, neighbors } = model;
  const positioned = hasPosition(node);
  const result: RepeaterLinks = { links: [], observations: 0, repeaters: 0, latest: null, farthestKm: null };
  for (const neighbor of neighbors) {
    const other = nodes.get(neighbor.id);
    const endpoint = positioned && other && hasPosition(other) ? other : null;
    const distanceKm = endpoint && endpointDistanceKM(node, endpoint);
    const bearing = endpoint && initialBearing(node, endpoint);
    result.links.push({ ...neighbor, distanceKm, bearing });
    result.observations += neighbor.packetCount;
    if (neighbor.role === 'repeater') result.repeaters++;
    result.latest = Math.max(result.latest ?? 0, neighbor.lastHeard);
    if (distanceKm !== null) result.farthestKm = Math.max(result.farthestKm ?? 0, distanceKm);
  }
  return result;
}

function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

export function selectRepeaterLinks(
  links: readonly RepeaterLink[],
  sort: LinkSort = 'recent',
  query = '',
): RepeaterLink[] {
  const needle = fold(query.trim());
  const matches = needle ? links.filter(link => {
    const role = link.role.replace('_', ' ');
    return fold([link.label, role, t(role), link.lastKind].join(' ')).includes(needle);
  }) : [...links];
  // Preserve the inspector's deterministic order for ties, including identical labels.
  return matches.sort((a, b) => {
    const difference = sort === 'distance' ? (b.distanceKm ?? -1) - (a.distanceKm ?? -1)
      : sort === 'observations' ? b.packetCount - a.packetCount : 0;
    return difference || b.lastHeard - a.lastHeard;
  });
}

export function formatLinkDistance(km: number | null): string {
  if (km === null || !Number.isFinite(km) || km < 0) return '—';
  if (km < 1) return Math.round(km * 1000) + ' m';
  const value = km.toFixed(km < 10 ? 2 : 1);
  return (isFrench() ? value.replace('.', ',') : value) + ' km';
}
