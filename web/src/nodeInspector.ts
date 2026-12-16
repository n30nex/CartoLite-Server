import './inspectorDetail.css';
import { ignoreNodeButton } from './followIgnore';
import { isFrench, t } from './language';
import { favouriteButton } from './favourites';
import { trafficNow } from './clock';
import { isRecentNeighborRoute } from './routeFocus';
import type { EndpointV2, NodeRole, NodeV2, RouteV2 } from './types';
import { normalizePacketKind, type PacketKind } from './trafficVisuals';

export interface NeighborView {
  id: string;
  label: string;
  role: NodeRole;
  lastHeard: number;
  lastKind: PacketKind;
  packetCount: number;
}

export interface NodeInspectorModel {
  node: NodeV2;
  neighbors: NeighborView[];
}

export interface NodeSearchResult {
  node: NodeV2;
  rank: 0 | 1 | 2;
}

export function buildNodeInspectorModel(
  selectedNodeID: string,
  nodesByID: Pick<ReadonlyMap<string, NodeV2>, 'get'>,
  adjacentRoutes: readonly RouteV2[],
  now: number,
  maxAge: number,
): NodeInspectorModel | null {
  const node = nodesByID.get(selectedNodeID);
  if (!node) return null;
  const neighbors = new Map<string, NeighborView>();
  for (const route of adjacentRoutes) {
    if (!isRecentNeighborRoute(route, now, maxAge)) continue;
    const neighborID = route.fromId === selectedNodeID
      ? route.toId
      : route.toId === selectedNodeID ? route.fromId : '';
    if (!neighborID || neighborID === selectedNodeID) continue;
    const neighbor = nodesByID.get(neighborID);
    if (!neighbor) continue;
    const previous = neighbors.get(neighborID);
    if (!previous) {
      neighbors.set(neighborID, {
        id: neighbor.id,
        label: neighbor.label,
        role: neighbor.role,
        lastHeard: route.lastHeard,
        lastKind: route.lastKind,
        packetCount: Math.max(0, route.packetCount),
      });
      continue;
    }
    previous.packetCount += Math.max(0, route.packetCount);
    if (route.lastHeard > previous.lastHeard) {
      previous.lastHeard = route.lastHeard;
      previous.lastKind = route.lastKind;
    }
  }
  return {
    node,
    neighbors: [...neighbors.values()].sort((left, right) => (
      right.lastHeard - left.lastHeard
      || left.label.localeCompare(right.label, undefined, { sensitivity: 'base' })
      || left.id.localeCompare(right.id)
    )),
  };
}

const labelOrder = new Intl.Collator(undefined, { sensitivity: 'base' });

export function searchNodes(nodes: Iterable<NodeV2>, rawQuery: string, limit = 8, accept?: (node: NodeV2) => boolean): NodeSearchResult[] {
  const query = rawQuery.trim().toLocaleLowerCase();
  const count = Math.floor(limit);
  if ((!query && !accept) || !(count > 0)) return [];
  const results: NodeSearchResult[] = [];
  for (const node of nodes) {
    const label = node.label.trim().toLocaleLowerCase();
    const rank = label === query ? 0 : label.startsWith(query) ? 1 : label.includes(query) ? 2 : null;
    if (rank === null || (accept && !accept(node))) continue;
    // Keep just the best few matches even when every label shares a prefix.
    let low = 0, high = results.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const other = results[middle]!;
      const order = rank - other.rank || other.node.lastSeen - node.lastSeen
        || labelOrder.compare(node.label, other.node.label) || node.id.localeCompare(other.node.id);
      if (order < 0) high = middle; else low = middle + 1;
    }
    if (low >= count) continue;
    results.splice(low, 0, { node, rank });
    if (results.length > count) results.pop();
  }
  return results;
}

export function observationTotal(count: number): string {
  const total = Math.max(0, count);
  if (isFrench()) return `${total.toLocaleString('fr-CA')} observation${total === 1 ? '' : 's'} au total`;
  return `${total.toLocaleString()} total ${total === 1 ? 'observation' : 'observations'}`;
}

export function relativeTime(timestamp: number, now = trafficNow()): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return t('age unknown');
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1_000));
  if (seconds < 60) return t('now');
  if (isFrench()) {
    if (seconds < 3600) return `il y a ${Math.floor(seconds / 60)} min`;
    if (seconds < 86400) return `il y a ${Math.floor(seconds / 3600)} h`;
    return `il y a ${Math.floor(seconds / 86400)} j`;
  }
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

/** Only disambiguate labels within the visible choices. Use the same public
 * coordinates and precision as the inspector. Never surface internal IDs. */
export function duplicateLocations(points: readonly EndpointV2[]): Map<string, string> {
  const locations = new Map<string, string>();
  const first = new Map<string, EndpointV2>();
  const locate = (node: EndpointV2) => {
    if (Number.isFinite(node.lat) && Number.isFinite(node.lng)) {
      locations.set(node.id, node.lat.toFixed(4) + ', ' + node.lng.toFixed(4));
    }
  };
  for (const point of points) {
    const key = point.label.trim().toLocaleLowerCase();
    const other = first.get(key);
    if (!other) first.set(key, point);
    else if (other.id !== point.id) { locate(other); locate(point); }
  }
  return locations;
}

export function roleLabel(role: NodeRole): string {
  return t(role.replace('_', ' '));
}

/** Keep the observation qualifier discoverable without occupying a full row of copy. */
export function observationHelp(doc: Document, copy: string): HTMLDetailsElement {
  const details = doc.createElement('details');
  details.className = 'inspector-window-note';
  const summary = doc.createElement('summary');
  summary.textContent = t('About totals');
  const note = doc.createElement('span');
  note.textContent = t(copy);
  details.append(summary, note);
  details.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !details.open || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    details.open = false;
    summary.focus();
  });
  return details;
}

export function lastObservation(doc: Document, timestamp: number, now = trafficNow()): HTMLElement {
  const time = doc.createElement('time');
  const date = new Date(timestamp);
  if (timestamp > 0 && Number.isFinite(date.valueOf())) {
    time.dateTime = date.toISOString();
    time.title = date.toLocaleString(isFrench() ? 'fr-CA' : undefined);
    time.textContent = relativeTime(timestamp, now);
  } else {
    time.textContent = t('age unknown');
  }
  return time;
}

export function createNodeInspectorContent(
  ownerDocument: Document,
  model: NodeInspectorModel,
  options: {
    mobile?: boolean;
    now?: number;
    regionLabel?: string;
    windowLabel?: string;
    linkWindow?: string;
    nodes?: Pick<ReadonlyMap<string, NodeV2>, 'get'>;
    follow?: boolean;
    onClose?: () => void;
    onSelectNeighbor: (nodeID: string) => void;
    onInspectConnection?: (nodeID: string) => void;
    onProfile?: (nodeID: string) => void;
  },
): HTMLElement {
  const now = options.now ?? trafficNow();
  const root = ownerDocument.createElement('section');
  root.className = 'node-inspector';
  root.dataset.nodeId = model.node.id;
  root.dataset.role = model.node.role;

  const header = ownerDocument.createElement('header');
  const titleWrap = ownerDocument.createElement('div');
  const title = ownerDocument.createElement('strong');
  title.textContent = model.node.label;
  title.title = model.node.label;
  title.dir = 'auto';
  const summary = ownerDocument.createElement('span');
  summary.textContent = `${roleLabel(model.node.role)}${model.node.observer ? ' · ' + t('observer') : ''}`;
  titleWrap.append(title, summary);
  if (options.regionLabel) {
    const region = ownerDocument.createElement('small'); region.className = 'inspector-region';
    region.textContent = options.regionLabel; titleWrap.append(region);
  }
  header.append(titleWrap);
  if (options.follow || options.onProfile || options.onInspectConnection) {
    header.append(ignoreNodeButton(ownerDocument, model.node.id, model.node.label));
  }
  if (options.onProfile || options.onInspectConnection) header.append(favouriteButton(ownerDocument, model.node.id));
  if (options.onInspectConnection) {
    const map = ownerDocument.createElement('a'); map.className = 'inspector-map-link'; map.textContent = t('Map');
    map.href = '/?node=' + encodeURIComponent(model.node.id); map.setAttribute('aria-label', t('Open selected node on map')); header.append(map);
  }
  if (options.mobile) {
    const close = ownerDocument.createElement('button');
    close.type = 'button';
    close.className = 'node-inspector-close';
    close.setAttribute('aria-label', t('Close node details'));
    close.textContent = '×';
    close.addEventListener('click', () => options.onClose?.());
    header.append(close);
  }
  root.append(header);

  const facts = ownerDocument.createElement('dl');
  appendFact(ownerDocument, facts, 'Last seen', lastObservation(ownerDocument, model.node.lastSeen, now));
  appendFact(ownerDocument, facts, 'Coordinates', `${model.node.lat.toFixed(4)}, ${model.node.lng.toFixed(4)}`);
  appendFact(ownerDocument, facts, 'Neighbours', String(model.neighbors.length));
  root.append(facts);

  const nodes = options.nodes;
  if (model.node.role === 'repeater' && nodes) {
    const open = ownerDocument.createElement('button');
    open.type = 'button';
    open.className = 'repeater-open';
    open.setAttribute('aria-haspopup', 'dialog');
    open.setAttribute('aria-label', t('Repeater details'));
    open.innerHTML = '<svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4a10 10 0 0 0 0 13M19 4a10 10 0 0 1 0 13M8 7a5 5 0 0 0 0 7m8-7a5 5 0 0 1 0 7M8 21l4-9 4 9m-6-3h4"/><circle cx="12" cy="10" r="1.6"/></svg>';
    open.append(t('Repeater details'));
    open.addEventListener('click', async () => {
      if (ownerDocument.querySelector('dialog[open]')) return;
      try {
        const { showRepeater } = await import('./repeaterDialog');
        if (ownerDocument.querySelector('dialog[open]')) return;
        if (!open.isConnected) {
          // A live update may have replaced the card while the chunk loaded.
          // Only transfer the click to the same station's fresh model.
          const replacement = [...ownerDocument.querySelectorAll<HTMLButtonElement>('.repeater-open')]
            .find(b => b.closest<HTMLElement>('.node-inspector')?.dataset.nodeId === model.node.id);
          replacement?.click();
        } else {
          showRepeater(open, model, nodes, options.linkWindow ?? options.windowLabel ?? '',
            options.onSelectNeighbor, options.onProfile ?? options.onInspectConnection, !!options.onProfile);
        }
      } catch {
        open.textContent = t('Details unavailable · Retry');
      }
    });
    root.append(open);
  }

  const heading = ownerDocument.createElement('h3');
  const windowLabel = options.windowLabel ?? options.linkWindow?.replace(/^Auto · /, '');
  heading.textContent = model.neighbors.length === 0 ? t('No neighbours in this route window')
    : [t('Neighbours'), windowLabel ? t('heard within') + ' ' + windowLabel : t('newest first')].join(' · ');
  root.append(heading);
  if (model.neighbors.length === 0) return root;
  const help = observationHelp(ownerDocument, 'Totals include earlier observations; the window selects which links appear.');
  root.append(help);

  const list = ownerDocument.createElement('div');
  list.className = 'neighbor-list';
  for (const neighbor of model.neighbors) {
    const button = ownerDocument.createElement('button');
    button.type = 'button';
    button.className = 'neighbor-row';
    button.dataset.nodeId = neighbor.id;
    const label = ownerDocument.createElement('strong');
    label.textContent = neighbor.label;
    label.dir = 'auto';
    const role = ownerDocument.createElement('span');
    role.textContent = roleLabel(neighbor.role);
    const traffic = ownerDocument.createElement('span');
    const packets = observationTotal(neighbor.packetCount);
    const kind = normalizePacketKind(neighbor.lastKind);
    traffic.dataset.kind = kind;
    traffic.textContent = [kind === 'Other' ? '' : kind, packets, relativeTime(neighbor.lastHeard, now)].filter(Boolean).join(' · ');
    button.append(label, role, traffic);
    button.addEventListener('click', () => options.onSelectNeighbor(neighbor.id));
    const inspectLink = options.onInspectConnection ?? options.onProfile;
    if (inspectLink) {
      const row = ownerDocument.createElement('div'); row.className = 'neighbor-item';
      const inspect = ownerDocument.createElement('button'); inspect.type = 'button'; inspect.className = 'inspect-connection';
      inspect.dataset.connectionTo = neighbor.id;
      const icon = ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('aria-hidden', 'true');
      icon.setAttribute('viewBox', '0 0 24 24');
      const path = ownerDocument.createElementNS(icon.namespaceURI, 'path');
      path.setAttribute('d', options.onProfile
        ? 'M3 4v16h18M3 16l4-6 4 4 5-10 5 12M16 9v1m0 3v1m0 3v1'
        : 'M6 12h12M6 9l-3 3 3 3M18 9l3 3-3 3M9 5h6M9 19h6');
      icon.append(path);
      inspect.append(icon);
      inspect.setAttribute('aria-label', t(options.onProfile ? 'Terrain profile to' : 'Inspect connection to') + ' ' + neighbor.label);
      inspect.title = t(options.onProfile ? 'Terrain profile' : 'Connection details');
      inspect.addEventListener('click', () => inspectLink(neighbor.id));
      row.append(button, inspect); list.append(row);
    } else list.append(button);
  }
  root.append(list);
  return root;
}

function appendFact(ownerDocument: Document, list: HTMLDListElement, label: string, value: string | HTMLElement): void {
  const item = ownerDocument.createElement('div');
  const term = ownerDocument.createElement('dt');
  term.textContent = t(label);
  const description = ownerDocument.createElement('dd');
  description.append(value);
  item.append(term, description);
  list.append(item);
}
