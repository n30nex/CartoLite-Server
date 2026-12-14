import { t } from '../language';
import { observationTotal, lastObservation, roleLabel } from '../nodeInspector';
import { normalizePacketKind } from '../trafficVisuals';
import { endpointDistanceKM } from '../linkProfile';
export { endpointDistanceKM } from '../linkProfile';
import type { NodeV2, RouteV2 } from '../types';
import type { MapChanges } from '../state';

// Keep focused controls and the elevation profile mounted through unrelated
// feed updates. A link can expire even on a patch to a different route.
export function routeInspectorChanged(ids: readonly string[], changes: MapChanges, visible: (id: string) => RouteV2 | undefined): boolean {
  return !!changes.reset || ids.some(id => {
    const route = visible(id);
    return !route || !!changes.routes?.some(other => other.id === id) ||
      !!changes.nodes?.some(node => node.id === route.fromId || node.id === route.toId);
  });
}

export function createRouteInspector(document: Document, routes: readonly RouteV2[], nodes: ReadonlyMap<string, NodeV2>, options: {
  window: string; onClose(): void; onSelectRoute(id: string): void; onSelectNode(id: string): void;
}): HTMLElement {
  const root = document.createElement('section'); root.className = 'node-inspector route-inspector';
  const header = document.createElement('header'), title = document.createElement('strong');
  title.textContent = t(routes.length === 1 ? 'Confirmed connection' : 'Choose a connection');
  const close = document.createElement('button'); close.type = 'button'; close.className = 'node-inspector-close';
  close.textContent = '×'; close.setAttribute('aria-label', t('Close connection details')); close.addEventListener('click', options.onClose);
  header.append(title, close); root.append(header);
  if (routes.length !== 1) {
    const list = document.createElement('div'); list.className = 'neighbor-list';
    for (const route of routes) {
      const from = nodes.get(route.fromId), to = nodes.get(route.toId);
      if (!from || !to) continue;
      const button = document.createElement('button'); button.type = 'button'; button.className = 'neighbor-row';
      button.dataset.routeId = route.id; button.textContent = `${from.label} ↔ ${to.label}`;
      button.addEventListener('click', () => options.onSelectRoute(route.id)); list.append(button);
    }
    root.append(list); return root;
  }
  const route = routes[0]!, from = nodes.get(route.fromId), to = nodes.get(route.toId);
  if (!from || !to) return root;
  root.dataset.routeId = route.id;
  const endpoints = document.createElement('div'); endpoints.className = 'route-endpoints';
  for (const node of [from, to]) {
    const row = document.createElement('div'), inspect = document.createElement('button'), map = document.createElement('a');
    inspect.type = 'button'; inspect.dataset.nodeId = node.id; inspect.textContent = node.label;
    inspect.title = t('Inspect') + ' · ' + roleLabel(node.role); inspect.addEventListener('click', () => options.onSelectNode(node.id));
    map.textContent = t('Map'); map.href = '/?node=' + encodeURIComponent(node.id); map.setAttribute('aria-label', t('Open on map') + ' · ' + node.label);
    row.append(inspect, map); endpoints.append(row);
  }
  root.append(endpoints);
  const facts = document.createElement('dl');
  const distance = endpointDistanceKM(from, to);
  const entries: [string, string | HTMLElement][] = [['Last heard', lastObservation(document, route.lastHeard)], ['Latest category', normalizePacketKind(route.lastKind)],
    ['Endpoint distance', `${distance < 10 ? distance.toFixed(1) : Math.round(distance).toLocaleString()} ${t('km approx.')}`], ['Retained total', observationTotal(route.packetCount)]];
  for (const [label, value] of entries) {
    const item = document.createElement('div'), term = document.createElement('dt'), detail = document.createElement('dd');
    term.textContent = t(label); detail.append(value);
    if (label === 'Latest category') detail.dataset.kind = String(value);
    item.append(term, detail); facts.append(item);
  }
  root.append(facts);
  const note = document.createElement('p'); note.className = 'inspector-window-note';
  note.textContent = `${t('Heard within')} ${options.window}. ${t('Totals include earlier observations.')}`;
  root.append(note); return root;
}
