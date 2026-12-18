import './repeaterDialog.css';
import { trafficNow } from './clock';
import { isFrench, t } from './language';
import { duplicateLocations, lastObservation, observationTotal, roleLabel, type NodeInspectorModel } from './nodeInspector';
import { buildRepeaterLinks, formatLinkDistance, selectRepeaterLinks, type LinkSort, type RepeaterLinks } from './repeaterLinks';
import { revealScene } from './sceneMotion';
import { DEFAULT_SCOPES } from './scopes';
import { scopeInspector } from './scopeControls';
import type { MobileRange, NodeV2, RepeaterInfo } from './types';

type Nodes = Pick<ReadonlyMap<string, NodeV2>, 'get'>;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const part = document.createElement(tag);
  if (className) part.className = className;
  if (text) part.textContent = text;
  return part;
}

function button(className: string, label: string, run: () => void): HTMLButtonElement {
  const action = el('button', className, label);
  action.type = 'button';
  action.addEventListener('click', run);
  return action;
}

function fact(table: HTMLElement, caption: string, value: string | HTMLElement | undefined): void {
  if (!value) return;
  const pair = el('div');
  const content = el('dd');
  content.append(value);
  pair.append(el('dt', '', t(caption)), content);
  table.append(pair);
}

function stamp(at: number): HTMLTimeElement {
  const time = el('time');
  const date = new Date(at);
  time.dateTime = date.toISOString();
  time.textContent = date.toLocaleString(isFrench() ? 'fr-CA' : undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return time;
}

// Bearing is geographical. No arrows or animation imply a packet direction.
// Use one path per mark type, even when hundreds of links share a site.
function compass(summary: RepeaterLinks): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '-54 -54 108 108');
  svg.setAttribute('aria-hidden', 'true');
  function path(d: string, style: string): void {
    const shape = document.createElementNS(ns, 'path');
    shape.setAttribute('d', d);
    shape.setAttribute('class', style);
    svg.append(shape);
  }
  for (const r of [20, 40]) path('M-' + r + ',0a' + r + ',' + r + ' 0 1 0 ' + 2*r + ',0a' + r + ',' + r + ' 0 1 0 -' + 2*r + ',0', 'dial-grid');
  path('M-46,0h92 M0,-42v88', 'dial-grid');
  path('M-3,-44v-8l6,8v-8', 'dial-north');
  let spokes = '', points = '';
  for (const link of summary.links) {
    if (link.bearing === null || !link.distanceKm || !summary.farthestKm) continue;
    const angle = link.bearing * Math.PI / 180;
    const r = 40 * link.distanceKm / summary.farthestKm;
    const xy = (r * Math.sin(angle)).toFixed(1) + ',' + (-r * Math.cos(angle)).toFixed(1);
    spokes += 'M0,0L' + xy;
    points += 'M' + xy + 'h0.01';
  }
  if (spokes) {
    path(spokes, 'dial-spokes');
    path(points, 'dial-points');
  }
  path('M0,0h0.01', 'dial-origin');
  return svg;
}

function mobileRange(label: string, range: MobileRange): HTMLElement {
  const part = el('div', 'measured-range');
  part.append(el('strong', '', t(label)), el('span', '', range.n.toLocaleString() + ' ' + t('samples')));
  const stats = el('dl');
  fact(stats, 'Median', formatLinkDistance(range.p50Km));
  fact(stats, '95th percentile', formatLinkDistance(range.p95Km));
  fact(stats, 'Maximum', formatLinkDistance(range.maxKm));
  part.append(stats, el('small', '', t('Latest sample') + ' · '), stamp(range.newest));
  return part;
}

function siteInfo(site: NonNullable<RepeaterInfo['site']>, source: RepeaterInfo['siteSource']): HTMLElement {
  const part = el('section', 'radio-section');
  const title = source === 'beacon' ? t('MeshMapper via Beacon')
    : source === 'meshmapper' ? t('MeshMapper · Direct') : 'MeshMapper';
  part.append(el('h3', '', title));
  const grid = el('dl', 'radio-specs');
  fact(grid, 'Site region', site.iata);
  fact(grid, 'Hardware', site.hardware);
  fact(grid, 'Antenna', site.antenna);
  fact(grid, 'Transmit power', site.power);
  fact(grid, 'Power source', site.powerSource === 'poe' ? 'PoE' : t(site.powerSource ?? ''));
  if (site.heightM != null) fact(grid, 'Above ground', site.heightM + ' m');
  if (site.heightAslM != null) fact(grid, 'Above sea level', site.heightAslM + ' m');
  if (site.carpeater != null) fact(grid, 'Vehicle repeater', t(site.carpeater ? 'Yes' : 'No'));
  fact(grid, 'MeshMapper scopes', site.scopes?.join(' · '));
  fact(grid, 'Retrieved', stamp(site.fetchedAt));
  part.append(grid);
  if (site.discovery || site.firstHop) {
    const details = el('details');
    details.append(el('summary', '', t('Measured mobile distances')));
    if (site.discovery) details.append(mobileRange('Discovery', site.discovery));
    if (site.firstHop) details.append(mobileRange('First hop', site.firstHop));
    details.append(el('small', '', t('Distances to sampled mobiles. Coverage varies with location and conditions.')));
    part.append(details);
  }
  return part;
}

function sourceInfo(info: RepeaterInfo, nodes: Nodes, pick: (id: string) => void): DocumentFragment {
  const group = document.createDocumentFragment();
  const beacon = info.beacon;
  if (beacon && info.status === 'matched') {
    const section = el('section', 'radio-section');
    section.append(el('h3', '', beacon.stale ? t('Beacon · Stale record') : 'Beacon'));
    const grid = el('dl', 'radio-specs');
    if (beacon.lastAdvertAt) fact(grid, 'Last advert', stamp(beacon.lastAdvertAt));
    if (beacon.lastSeen) fact(grid, 'Last seen', stamp(beacon.lastSeen));
    if (beacon.firstSeen) fact(grid, 'First seen', stamp(beacon.firstSeen));
    fact(grid, 'Regions heard', beacon.regions?.join(' · '));
    fact(grid, 'Minimum firmware', beacon.minFirmwareVersion);
    if (beacon.supportsMultibytePaths != null) fact(grid, 'Multibyte paths', t(beacon.supportsMultibytePaths ? 'Observed' : 'Not observed'));
    if (beacon.supportsMultibyteTraces != null) fact(grid, 'Multibyte traces', t(beacon.supportsMultibyteTraces ? 'Observed' : 'Not observed'));
    if (beacon.clockDriftSeconds != null && beacon.clockCheckedAt) {
      const drift = el('span', '', (beacon.clockDriftSeconds > 0 ? '+' : '') + beacon.clockDriftSeconds + ' s');
      drift.title = stamp(beacon.clockCheckedAt).textContent ?? '';
      fact(grid, 'Clock offset', drift);
    }
    section.append(grid);
    group.append(section);
  }
  if (info.site) group.append(siteInfo(info.site, info.siteSource));
  if (info.scopes?.id === info.id && (info.scopes.scopes.length || info.scopes.reports.length)) {
    const section = el('section', 'radio-section');
    section.append(scopeInspector(document, info.scopes, undefined, DEFAULT_SCOPES));
    group.append(section);
  }
  if (info.status === 'matched' && info.peers?.length) {
    const section = el('section', 'radio-section');
    const peers = info.peers.flatMap(p => {
      const node = nodes.get(p.id);
      return node && node.id !== info.id ? [{ node, p }] : [];
    });
    const locations = duplicateLocations(peers.map(item => item.node));
    section.append(el('h3', '', t('Beacon observations') + ' · ' + peers.length),
      el('small', '', t('Latest region record for each known peer. Reported SNR may be older. These observations do not add map routes.')));
    const list = el('div', 'reported-peers');
    for (const {node, p} of peers) {
      const row = button('reported-peer', '', () => pick(node.id));
      const name = el('bdi', '', node.label);
      const where = locations.get(node.id);
      const meta = el('span', '', [where, p.observations.toLocaleString() + ' ' + t('observations'),
        p.snr != null ? 'SNR ' + p.snr + ' dB' : ''].filter(Boolean).join(' · '));
      row.append(name, lastObservation(document, p.lastSeen), meta);
      list.append(row);
    }
    section.append(list);
    if (peers.length) group.append(section);
  }
  if (info.status === 'unmatched') group.append(el('p', 'radio-status', t('No matching Beacon record.')));
  if (info.meshMapperStatus === 'unmatched') group.append(el('p', 'radio-status', t('No match in this MeshMapper region.')));
  if (info.status === 'local' && !info.meshMapperStatus && !group.childElementCount) {
    group.append(el('p', 'radio-status', t('Local observations only.')));
  }
  return group;
}

export function showRepeater(
  open: HTMLButtonElement, model: NodeInspectorModel, nodes: Nodes, windowLabel: string,
  select: (id: string) => void, inspect: ((id: string) => void) | undefined, terrain: boolean,
): void {
  const { node } = model;
  const now = trafficNow();
  const summary = buildRepeaterLinks(model, nodes);
  const dialog = el('dialog', 'repeater-dialog');
  dialog.id = 'repeater-dialog';
  dialog.dataset.nodeId = node.id;
  dialog.setAttribute('aria-labelledby', 'repeater-title');
  const heading = el('header', 'repeater-head');
  const identity = el('div');
  const title = el('h2', '', node.label);
  title.dir = 'auto';
  title.id = 'repeater-title';
  identity.append(el('small', '', t('Repeater details') + (node.observer ? ' · ' + t('observer') : '')), title);
  const close = button('repeater-close', '×', () => dialog.close());
  close.setAttribute('aria-label', t('Close repeater details'));
  heading.append(identity, close);
  const body = el('div', 'repeater-body');
  const snapshot = el('div', 'repeater-summary');
  const metrics = el('dl');
  fact(metrics, 'Neighbours', String(summary.links.length));
  fact(metrics, 'Repeaters', String(summary.repeaters));
  fact(metrics, 'Farthest link', formatLinkDistance(summary.farthestKm));
  fact(metrics, 'Last seen', lastObservation(document, node.lastSeen, now));
  fact(metrics, 'Coordinates', node.lat.toFixed(4) + ', ' + node.lng.toFixed(4));
  fact(metrics, 'Snapshot', stamp(now));
  snapshot.append(compass(summary), metrics);

  const columns = el('div', 'repeater-columns');
  const local = el('section', 'repeater-local');
  local.append(el('h3', '', [t('CartoLite links'), windowLabel].filter(Boolean).join(' · ')));
  const source = el('div');
  source.id = 'repeater-source';
  let leaving = false;
  function follow(id: string, action = select): void {
    if (!nodes.get(id) || ![...document.querySelectorAll<HTMLElement>('.node-inspector')]
      .some(card => card.dataset.nodeId === node.id && card.getClientRects().length)) return;
    leaving = true;
    dialog.close();
    action(id);
  }
  const controls = el('div', 'repeater-filters');
  const search = el('input', 'repeater-search');
  search.type = 'search';
  search.placeholder = t('Filter neighbours');
  search.setAttribute('aria-label', search.placeholder);
  const sort = el('select', 'repeater-sort');
  sort.setAttribute('aria-label', t('Sort links'));
  for (const [value, text] of [['recent','Newest'],['observations','Most observed'],['distance','Farthest']] as const) {
    sort.add(new Option(t(text), value));
  }
  controls.append(search, sort);
  const list = el('div', 'repeater-links');
  const locations = duplicateLocations(summary.links.flatMap(l => nodes.get(l.id) ?? []));
  let limit = 40;
  function renderLinks(): void {
    const matches = selectRepeaterLinks(summary.links, sort.value as LinkSort, search.value);
    const fragment = document.createDocumentFragment();
    for (const link of matches.slice(0, limit)) {
      const row = el('div', 'repeater-link');
      const item = button('link-target', '', () => follow(link.id));
      const fields = el('span', 'link-identity');
      const name = el('bdi', '', link.label);
      const where = locations.get(link.id);
      fields.append(name, el('small', '', [roleLabel(link.role), where].filter(Boolean).join(' · ')));
      const dist = el('span', 'link-distance', formatLinkDistance(link.distanceKm));
      if (link.bearing != null) dist.append(el('small', '', link.bearing + '°'));
      const detail = el('span', 'link-meta', (link.lastKind === 'Other' ? '' : link.lastKind + ' · ') + observationTotal(link.packetCount) + ' · ');
      detail.append(lastObservation(document, link.lastHeard, now));
      item.append(fields, dist, detail);
      row.append(item);
      if (inspect) {
        const action = terrain ? 'Terrain profile' : 'Connection details';
        const view = button('link-action', t(action), () => follow(link.id, inspect));
        view.setAttribute('aria-label', t(action) + ' · ' + link.label);
        row.append(view);
      }
      fragment.append(row);
    }
    if (!matches.length) fragment.append(el('p', 'radio-status', t('No matching neighbours')));
    if (matches.length > limit) fragment.append(button('link-more', t('Show more') + ' (' + (matches.length - limit) + ')', () => {
      const previous = limit;
      limit += 40;
      renderLinks();
      list.querySelectorAll<HTMLButtonElement>('.link-target')[previous]?.focus();
    }));
    list.replaceChildren(fragment);
  }
  if (summary.links.length) {
    const resetList = () => { limit = 40; renderLinks(); };
    search.addEventListener('input', resetList);
    sort.addEventListener('change', resetList);
    local.append(controls, list, el('small', 'link-total', observationTotal(summary.observations) + ' · ' +
      t('Totals include earlier observations; the window selects which links appear.')));
    renderLinks();
  } else local.append(el('p', 'radio-status', t('No neighbours in this route window')));
  // Narrow layouts keep the current link and scroll position stable as records arrive.
  const switcher = el('div', 'repeater-sections');
  local.id = 'repeater-local';
  const linksButton = button('', t('Local links'), () => switchSection(false));
  const siteButton = button('', t('Radio & site'), () => switchSection(true));
  linksButton.setAttribute('aria-controls', local.id);
  siteButton.setAttribute('aria-controls', source.id);
  switcher.append(linksButton, siteButton);
  const scroll = [0, 0];
  function switchSection(site: boolean): void {
    const current = Number(columns.classList.contains('show-site'));
    scroll[current] = body.scrollTop;
    columns.classList.toggle('show-site', site);
    linksButton.setAttribute('aria-pressed', String(!site));
    siteButton.setAttribute('aria-pressed', String(site));
    body.scrollTop = scroll[Number(site)] ?? 0;
  }
  switchSection(false);
  columns.append(local, source);
  body.append(snapshot, columns);
  dialog.append(heading, switcher, body);
  document.body.append(dialog);
  let pending: AbortController | undefined;
  const dismiss = () => dialog.close();
  dialog.addEventListener('close', () => {
    pending?.abort();
    window.removeEventListener('pagehide', dismiss);
    dialog.remove();
    if (leaving) return;
    const trigger = open.isConnected ? open : [...document.querySelectorAll<HTMLButtonElement>('.repeater-open')]
      .find(b => b.closest<HTMLElement>('.node-inspector')?.dataset.nodeId === node.id);
    (trigger ?? document.getElementById('find-button'))?.focus({preventScroll:true});
  }, {once: true});
  window.addEventListener('pagehide', dismiss);
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      dismiss();
    }
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dismiss();
  });
  dialog.showModal();
  close.focus({preventScroll:true});
  revealScene(body);

  async function load(): Promise<void> {
    const controller = new AbortController();
    pending = controller;
    const timer = window.setTimeout(() => controller.abort(), 10500);
    const status = el('p', 'radio-status', t('Checking station records…'));
    status.setAttribute('role', 'status');
    source.replaceChildren(status);
    const unavailable = (message = t('Station records unavailable.')) => {
      status.textContent = message;
      source.append(status, button('radio-retry', t('Retry'), () => void load()));
    };
    try {
      const response = await fetch('/api/repeaters/' + encodeURIComponent(node.id), {
        mode: 'same-origin', credentials: 'omit', signal: controller.signal, cache: 'no-store',
      });
      if (!response.ok) throw new Error();
      const info: RepeaterInfo = await response.json();
      if (info.id !== node.id || !['local', 'matched', 'unmatched', 'unavailable'].includes(info.status)) throw new Error();
      if (!dialog.open) return;
      source.replaceChildren(sourceInfo(info, nodes, id => follow(id)));
      const failures: string[] = [];
      if (info.status === 'unavailable') failures.push(t('Beacon unavailable.'));
      if (info.meshMapperStatus === 'unavailable') failures.push(t('Direct MeshMapper lookup unavailable.'));
      if (failures.length) unavailable(failures.join(' '));
      revealScene(source);
    } catch {
      if (dialog.open) unavailable();
    } finally {
      clearTimeout(timer);
    }
  }
  void load();
}
