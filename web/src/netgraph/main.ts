import { confirmControl, setControlState } from '../controlSignals';
import { isFrench, LANGUAGE_EVENT, refreshLanguage, t } from '../language';
import { trafficNow } from '../clock';
import { required } from '../dom';
import { requestScreenAwake, releaseScreenAwake } from '../screenAwake';
import { updateSoundChrome as updateSound } from '../soundControls';
import '../networkControls.css';
import { mountRegionControls } from './regionControls';
import { mountGraphFollow } from './follow';
import { mountGraphCamera } from './cameraControls';
import { LinkProfile } from '../linkProfile';
import { createRouteInspector } from './routeInspector';
import { mountSoundPreview } from '../soundPreview';
import { requestedNode, rememberNode, replaceInspector } from '../selection';
import { mountCinematicDock } from '../cinematicChrome';
import { populateSoundScenes, syncSoundScene } from '../soundScenes';
import { initializeDisplay } from '../displayPreferences';
import { mountNetgraphDisplay } from '../displayControls';
import './styles.css';
import '../linkProfile.css';
import { cancelInitialState } from '../initialState';
import { fetchState, LiveFeed, takeInitialState } from '../api';
import { RouteSonifier, type SoundScene } from '../audio';
import { buildNodeInspectorModel, createNodeInspectorContent, relativeTime, roleLabel, searchNodes } from '../nodeInspector';
import { activityLabel, LiveStore } from '../state';
import { wireNodeSearch } from '../nodeSearch';
import { normalizePacketKind } from '../trafficVisuals';
import type { NodeV2, PacketView, RouteV2 } from '../types';
import { type NetgraphWindow } from './layout';
import { NetgraphRenderer } from './renderer';

const SETTINGS_KEY = 'cartolite-server:netgraph:v1';
initializeDisplay();
const closeDisplay = mountNetgraphDisplay(() => { closeFindPanel(); closeSoundPanel(); });
const app = required<HTMLElement>('netgraph-app');
const stage = required<HTMLElement>('netgraph-stage');
const graphCanvas = required<HTMLCanvasElement>('graph-canvas');
const packetCanvas = required<HTMLCanvasElement>('packet-canvas');
const statusElement = required<HTMLElement>('status');
const statusText = required<HTMLElement>('status-text');
const trafficMeter = required<HTMLElement>('traffic-meter');
const topbar = required<HTMLElement>('topbar');
const findControl = required<HTMLElement>('find-control');
const findButton = required<HTMLButtonElement>('find-button');
const findPanel = required<HTMLElement>('find-panel');
const nodeSearch = required<HTMLInputElement>('node-search');
const nodeSearchResults = required<HTMLElement>('node-search-results');
const routeWindow = required<HTMLSelectElement>('route-window');
const soundControl = required<HTMLElement>('sound-control');
const soundButton = required<HTMLButtonElement>('sound-button');
const soundPanel = required<HTMLElement>('sound-panel');
const soundState = required<HTMLElement>('sound-state');
const soundPanelState = required<HTMLElement>('sound-panel-state');
const soundToggle = required<HTMLButtonElement>('sound-toggle');
const soundScene = required<HTMLSelectElement>('sound-scene');
populateSoundScenes(soundScene);
const soundVolume = required<HTMLInputElement>('sound-volume');
const soundVolumeOutput = required<HTMLOutputElement>('sound-volume-output');
const soundActivity = required<HTMLElement>('sound-activity');
const resetButton = required<HTMLButtonElement>('reset-button');
const zoomInButton = required<HTMLButtonElement>('zoom-in-button');
const zoomOutButton = required<HTMLButtonElement>('zoom-out-button');
const connectedCount = required<HTMLElement>('connected-count');
const routeCount = required<HTMLElement>('route-count');
const areaCount = required<HTMLElement>('area-count');
const componentCount = required<HTMLElement>('component-count');
const tooltip = required<HTMLElement>('tooltip');
const inspectorSheet = required<HTMLElement>('node-inspector-sheet');
const emptyState = required<HTMLElement>('empty-state');
const emptyMessage = required<HTMLElement>('empty-message');
const emptyRegions = required<HTMLButtonElement>('empty-regions');
const emptyFocus = required<HTMLButtonElement>('empty-focus');
const emptyWindow = required<HTMLButtonElement>('empty-window');
const fatal = required<HTMLElement>('fatal');

let soundPulseTimer: number | undefined;
let trafficTimer: number | undefined;
let recentTraffic: number[] = [];
let scheduledNotes = 0;

const settings = loadSettings();
routeWindow.value = settings.routeWindow;

document.addEventListener('pointerdown', (event) => {
  void requestScreenAwake();
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (!soundControl.contains(target)) closeSoundPanel();
  if (!findControl.contains(target)) closeFindPanel();
});

void requestScreenAwake();
void start();

async function start(): Promise<void> {
  let renderer: NetgraphRenderer | undefined;
  let sonifier: RouteSonifier | undefined;
  let store: LiveStore | undefined;
  let feed: LiveFeed | undefined;
  let selectedNodeID: string | null = null;
  let selectedRouteIDs: string[] = [];
  let profile: LinkProfile | undefined;
  window.addEventListener('pagehide', event => { if (!event.persisted) profile?.destroy(); });
  let streamConnected = false;
  let minuteTimer: number | undefined;
  let selectNode: (nodeID: string | null, focus?: boolean) => void = () => undefined;
  let selectRoutes: (ids: string[], focus?: boolean) => void = () => undefined;
  let syncCamera = (): void => undefined;
  let syncRegions = (): void => undefined;
  let refreshPreview = (): void => undefined;
  let refreshSearch = (): void => undefined;
  const navigate = () => stage.dispatchEvent(new Event('graphnavigate'));

  try {
    const graph = new NetgraphRenderer(stage, graphCanvas, packetCanvas, {
      onNodeSelect(nodeID) {
        selectNode(nodeID, true);
      },
      onNodeHover(node, point) {
        renderTooltip(node, point);
      },
      onRouteSelect(ids) { selectRoutes(ids, true); },
      onViewChange() { syncCamera(); },
    });
    renderer = graph;
    const updateCamera = mountGraphCamera(graph);
    const graphControls = [findButton, resetButton, zoomInButton, zoomOutButton, routeWindow, required<HTMLButtonElement>('graph-3d-button')];
    for (const control of graphControls) control.disabled = true;
    updateCamera();
    syncCamera = () => {
      updateCamera(); syncRegions();
      const focus = document.querySelector<HTMLSelectElement>('.graph-focus select');
      if (focus && stage.dataset.focusMode) focus.value = stage.dataset.focusMode;
    };
    const routeSonifier = new RouteSonifier(graph, stage);
    sonifier = routeSonifier;
    mountSoundPreview(routeSonifier, soundPanel);
    configureSound(routeSonifier);
    graph.setRouteWindow(settings.routeWindow);

    const initial = await takeInitialState();
    const liveStore = new LiveStore(initial);
    store = liveStore;

    const renderInspector = (): void => {
      const started = performance.now();
      // Preserve keyboard focus when neighbour ordering changes.

      if (selectedRouteIDs.length) {
        const routes = selectedRouteIDs.map(id => graph.getRoute(id)).filter((route): route is RouteV2 => Boolean(route));
        selectedRouteIDs = routes.map(route => route.id);
        if (routes.length) {
          graph.setSelectedRoute(routes.length === 1 ? routes[0]!.id : null);
          inspectorSheet.setAttribute('aria-label', routes.length === 1 ? 'Selected connection details' : 'Choose a connection');
          const content = createRouteInspector(document, routes, graph.getNodes(), {
            window: routeWindow.selectedOptions[0]?.textContent ?? 'this window', onClose: () => selectNode(null),
            onSelectRoute: id => selectRoutes([id], true), onSelectNode: id => selectNode(id, true),
          });
          const link = routes.length === 1 ? routes[0] : undefined;
          const a = link && graph.getNodes().get(link.fromId), b = link && graph.getNodes().get(link.toId);
          if (a && b) profile = LinkProfile.attach(profile, content, a, b);
          else { profile?.destroy(); profile = undefined; }
          replaceInspector(inspectorSheet, content);
          inspectorSheet.hidden = false; return;
        }
        graph.setSelectedRoute(null);
      }
      profile?.destroy(); profile = undefined;
      if (!selectedNodeID) {
        if (inspectorSheet.contains(document.activeElement)) findButton.focus();
        inspectorSheet.replaceChildren(); inspectorSheet.hidden = true;
        stage.dataset.inspectorApplyMs = (performance.now() - started).toFixed(1);
        return;
      }
      const model = buildNodeInspectorModel(
        selectedNodeID,
        graph.getNodes(),
        graph.adjacentRoutes(selectedNodeID),
        trafficNow(),
        graph.getRouteWindowMS(),
      );
      if (!model) {
        selectedNodeID = null;
        graph.setSelectedNode(null);
        inspectorSheet.hidden = true;
        return;
      }
      replaceInspector(inspectorSheet, createNodeInspectorContent(document, model, {
        mobile: true,
        regionLabel: graph.regionForNode(selectedNodeID),
        windowLabel: routeWindow.selectedOptions[0]?.textContent ?? 'this window',
        onClose: () => selectNode(null),
        onSelectNeighbor: (nodeID) => selectNode(nodeID, true),
        onInspectConnection: neighborID => selectRoutes(graph.adjacentRoutes(selectedNodeID!).filter(route =>
          graph.getRoute(route.id) && (route.fromId === neighborID || route.toId === neighborID)).map(route => route.id), true),
      }));
      inspectorSheet.setAttribute('aria-label', 'Selected node details');
      inspectorSheet.hidden = false;
      stage.dataset.inspectorApplyMs = (performance.now() - started).toFixed(1);
    };

    selectNode = (nodeID: string | null, focus = false): void => {
      const started = performance.now();
      selectedNodeID = nodeID;
      selectedRouteIDs = []; graph.setSelectedRoute(null);
      rememberNode(nodeID);
      graph.setSelectedNode(nodeID);
      renderInspector();
      if (nodeID && focus) {
        if (app.classList.contains('director-enabled')) app.dataset.followInspect = 'true';
        navigate(); graph.focusNode(nodeID);
      } else if (!nodeID) delete app.dataset.followInspect;
      stage.dataset.nodeSelectionApplyMs = (performance.now() - started).toFixed(1);
    };

    selectRoutes = (ids: string[], focus = false): void => {
      selectedRouteIDs = ids.filter(id => graph.getRoute(id)); selectedNodeID = null;
      rememberNode(null); graph.setSelectedNode(null);
      graph.setSelectedRoute(selectedRouteIDs.length === 1 ? selectedRouteIDs[0]! : null);
      renderInspector(); navigate();
      if (selectedRouteIDs.length && app.classList.contains('director-enabled')) app.dataset.followInspect = 'true';
      if (focus && selectedRouteIDs.length === 1) graph.focusRoute(selectedRouteIDs[0]!);
    };

    const updateStatus = (): void => {
      const display = activityLabel(liveStore.snapshot, streamConnected);
      if (statusElement.dataset.state !== display.state) statusElement.dataset.state = display.state;
      if (statusText.textContent !== t(display.text)) statusText.textContent = t(display.text);
      const { nodes, routes } = liveStore.snapshot;
      const title = isFrench() ? `${nodes.length} nœud${nodes.length === 1 ? '' : 's'} · ${routes.length} trajet${routes.length === 1 ? '' : 's'}` : `${nodes.length.toLocaleString()} ${nodes.length === 1 ? 'node' : 'nodes'} · ${routes.length.toLocaleString()} ${routes.length === 1 ? 'route' : 'routes'}`;
      if (statusElement.title !== title) statusElement.title = title;
    };

    const updateSummary = (): void => {
      refreshPreview();
      for (const [element, value] of [[connectedCount, stage.dataset.connectedNodes], [routeCount, stage.dataset.visibleRoutes], [areaCount, stage.dataset.areas], [componentCount, stage.dataset.components]] as const) {
        const text = Number(value ?? 0).toLocaleString(); if (element.textContent !== text) element.textContent = text;
      }
      const hasRoutes = graph.hasFocusedConnections();
      if (emptyState.hidden !== hasRoutes) emptyState.hidden = hasRoutes;
      const regions = graph.regionLayout().regions, focused = (stage.dataset.focusMode ?? 'all') !== 'all';
      if (emptyRegions.hidden !== (regions === null)) emptyRegions.hidden = regions === null;
      if (emptyFocus.hidden !== !focused) emptyFocus.hidden = !focused;
      const widest = routeWindow.value === '24h' || liveStore.snapshot.routes.length === 0;
      if (emptyWindow.hidden !== widest) emptyWindow.hidden = widest;
      const message = regions !== null
        ? regions.length === 0 ? 'No regions selected. Show all regions to see your mesh.' : 'No confirmed connections match these regions in this time window.'
        : focused ? 'No confirmed connections remain in this focus.'
        : liveStore.snapshot.routes.length ? 'No confirmed connections in this time window. Try a longer window or view nodes on the map.'
        : 'No confirmed connections received yet. Observed nodes can still appear on the map.';
      if (emptyMessage.textContent !== message) emptyMessage.textContent = message;
    };

    window.addEventListener(LANGUAGE_EVENT, () => {
      updateStatus();
      if (selectedNodeID) renderInspector();
    });
    liveStore.subscribe((state, changes) => {
      graph.render(state, changes);
      if (changes?.reset || changes?.nodes?.length || changes?.routes?.length) refreshSearch();
      if (changes?.reset || changes?.routes?.length || changes?.nodes?.length) updateSummary();
      updateStatus();
      if (!changes) return;
      if (selectedRouteIDs.length && (changes.reset || changes.routes?.length || changes.nodes?.length)) { renderInspector(); return; }
      if (!selectedNodeID) return;
      const selectedNodeChanged = changes.nodes?.some((node) => node.id === selectedNodeID) ?? false;
      const adjacentRouteChanged = changes.routes?.some((route) => route.fromId === selectedNodeID || route.toId === selectedNodeID) ?? false;
      if (changes.reset || selectedNodeChanged || adjacentRouteChanged) renderInspector();
    });
    const requestedSelection = requestedNode();
    if (requestedSelection && graph.getNodes().has(requestedSelection)) selectNode(requestedSelection, true);
    const focusControl = document.createElement('div'); focusControl.className = 'graph-focus';
    focusControl.innerHTML = '<span>Focus</span><select aria-label="Topology focus"><option value="all">Show all</option><option value="area">Selected area</option><option value="component">Selected component</option></select><small role="status"></small>';
    inspectorSheet.before(focusControl);
    focusControl.querySelector('select')!.addEventListener('change', event => {
      const select = event.target as HTMLSelectElement;
      const applied = graph.setFocus(select.value as 'all' | 'area' | 'component');
      focusControl.querySelector('small')!.textContent = applied ? '' : 'Select a node first';
      if (!applied) select.value = stage.dataset.focusMode ?? 'all';
      syncRegions(); updateSummary();
    });

    const regions = mountRegionControls(graph, focusControl, () => { updateSummary(); renderInspector(); }, () => { closeFindPanel(); closeSoundPanel(); if (!focusControl.closest('#display-panel')) closeDisplay(); });
    syncRegions = regions.sync;
    refreshPreview = regions.refreshPreview;
    emptyRegions.addEventListener('click', () => { navigate(); graph.setRegions(null); regions.sync(); updateSummary(); renderInspector(); stage.focus(); });
    emptyFocus.addEventListener('click', () => { navigate(); graph.setFocus('all'); focusControl.querySelector('select')!.value = 'all'; regions.sync(); updateSummary(); renderInspector(); stage.focus(); });
    emptyWindow.addEventListener('click', () => { navigate(); routeWindow.value = '24h'; routeWindow.dispatchEvent(new Event('change', { bubbles:true })); stage.focus(); });
    window.addEventListener('pagehide', event => { if (!event.persisted) regions.destroy(); });

    const director = mountGraphFollow(graph, id => selectNode(id, true));
    refreshLanguage();
    window.addEventListener('pagehide',event=>{if(!event.persisted)director.destroy();});
    const liveFeed = new LiveFeed(initial, {
      onConnection(connected) {
        streamConnected = connected;
        updateStatus();
      },
      onNode(event) {
        liveStore.upsertNode(event.node, event.seq);
      },
      onPacket(event, replayed) {
        const packet = liveStore.applyPacket(event);
        if (!packet || replayed) return;
        graph.preparePacket(packet);
        graph.addPacket(packet);
        const noteCount = routeSonifier.play(packet);
        if (noteCount > 0) pulseSound(noteCount);
        pulseTraffic(packet);
        director.offer(packet);
      },
      onStatus(event) {
        liveStore.updateStatus(event.status, event.seq);
      },
      async recover(signal) {
        const snapshot = await fetchState(signal);
        if (signal.aborted) return snapshot;
        liveStore.replace(snapshot);
        return snapshot;
      },
      onError(error) {
        console.warn('Netgraph live stream recovery:', error.message);
      },
    });
    feed = liveFeed;
    liveFeed.start();

    routeWindow.addEventListener('change', () => {
      const window = routeWindow.value as NetgraphWindow;
      graph.setRouteWindow(window);
      saveSettings(window);
      updateSummary();
      renderInspector();
    });
    resetButton.addEventListener('click', () => { navigate(); graph.home(); confirmControl('View reset'); });
    zoomInButton.addEventListener('click', () => { navigate(); graph.zoomBy(1.5); });
    zoomOutButton.addEventListener('click', () => { navigate(); graph.zoomBy(1 / 1.5); });
    stage.addEventListener('keydown', (event) => {
      if (event.target !== stage || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.shiftKey && graph.is3D() && event.key.startsWith('Arrow')) {
        graph.rotateBy(event.key === 'ArrowLeft' ? -0.12 : event.key === 'ArrowRight' ? 0.12 : 0,
          event.key === 'ArrowUp' ? 0.1 : event.key === 'ArrowDown' ? -0.1 : 0);
        event.preventDefault(); return;
      }
      const step = event.shiftKey ? 160 : 80;
      switch (event.key) {
        case 'ArrowLeft': graph.panBy(-step, 0); break;
        case 'ArrowRight': graph.panBy(step, 0); break;
        case 'ArrowUp': graph.panBy(0, -step); break;
        case 'ArrowDown': graph.panBy(0, step); break;
        case '+': case '=': graph.zoomBy(1.5); break;
        case '-': case '_': graph.zoomBy(1 / 1.5); break;
        case 'Home': graph.home(); break;
        default: return;
      }
      event.preventDefault();
    });
    refreshSearch = wireSearch(graph, (nodeID) => selectNode(nodeID, true));
    for (const control of graphControls) control.disabled = false;
    updateCamera();
    app.dataset.loading = 'false';

    let wasHidden = document.hidden;
    document.addEventListener('visibilitychange', () => {
      graph.setPaused(document.hidden);
      routeSonifier.setPaused(document.hidden);
      if (document.hidden) {
        wasHidden = true;
        releaseScreenAwake();
        return;
      }
      void requestScreenAwake();
      graph.refreshRouteWindow();
      updateSummary();
      if (selectedNodeID || selectedRouteIDs.length) renderInspector();
      if (wasHidden) {
        wasHidden = false;
        void liveFeed.resume();
      }
    });
    window.addEventListener('pageshow', (event) => {
      if (!event.persisted) return;
      void requestScreenAwake();
      void liveFeed.resume();
    });
    window.addEventListener('online', () => {
      void requestScreenAwake();
      void liveFeed.resume();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      const activeMenu = !soundPanel.hidden ? soundButton : !findPanel.hidden ? findButton : undefined;
      closeSoundPanel();
      closeFindPanel();
      if (activeMenu) { event.preventDefault(); activeMenu.focus(); }
      else if (selectedNodeID || selectedRouteIDs.length) { selectNode(null); stage.focus(); }
    });
    minuteTimer = window.setInterval(() => {
      if (document.hidden) return;
      refreshSearch();
      graph.refreshRouteWindow();
      updateSummary();
      if (selectedNodeID || selectedRouteIDs.length) renderInspector();
    }, 60_000);
    window.addEventListener('pagehide', (event) => {
      if (event.persisted) return;
      if (minuteTimer !== undefined) window.clearInterval(minuteTimer);
      if (trafficTimer !== undefined) window.clearTimeout(trafficTimer);
      if (soundPulseTimer !== undefined) window.clearTimeout(soundPulseTimer);
      liveFeed.stop();
      liveStore.destroy();
      routeSonifier.destroy();
      graph.destroy();
      releaseScreenAwake();
    });
  } catch (error) {
    if (minuteTimer !== undefined) window.clearInterval(minuteTimer);
    feed?.stop();
    store?.destroy();
    sonifier?.destroy();
    renderer?.destroy();
    releaseScreenAwake();
    cancelInitialState();
    statusElement.dataset.state = 'offline';
    statusText.textContent = t('Unavailable');
    console.warn('Netgraph could not start:', error);
    fatal.hidden = false;
  }
}

function wireSearch(renderer: NetgraphRenderer, select: (nodeID: string) => void): () => void {
  const renderResults = wireNodeSearch({
    input: nodeSearch,
    results: nodeSearchResults,
    metrics: stage,
    search: (query, accept) => searchNodes(renderer.connectedNodes(), query, 8, accept),
    viewport: () => node => renderer.inView(node.id),
    select(nodeID) {
      select(nodeID);
      closeFindPanel();
      inspectorSheet.querySelector<HTMLElement>('.node-inspector-close')?.focus({preventScroll:true});
    },
    dismiss() {
      closeFindPanel();
      findButton.focus();
    },
  });

  findButton.addEventListener('click', () => {
    const opening = findPanel.hidden;
    findPanel.hidden = !opening;
    findButton.setAttribute('aria-expanded', String(opening));
    if (!opening) return;
    closeSoundPanel();
    closeDisplay();
    renderResults();
    nodeSearch.focus();
  });
  return () => { if (!findPanel.hidden) renderResults(); };
}

function configureSound(sonifier: RouteSonifier): void {
  soundVolume.value = String(Math.round(sonifier.getVolume() * 100));
  soundVolumeOutput.value = `${soundVolume.value}%`;
  syncSoundScene(soundScene, sonifier.getScene());
  sonifier.setStatusListener((status) => updateSound(status, sonifier.getVolume(), sonifier.getScene()));
  if (!sonifier.supported()) {
    soundButton.disabled = true;
    setControlState(soundButton, 'sound', 'unavailable');
    soundButton.title = t('Route sounds are unavailable in this browser');
    soundToggle.disabled = true;
    soundScene.disabled = true;
    soundVolume.disabled = true;
    soundState.textContent = t('Unavailable');
    soundPanelState.textContent = t('Unavailable');
  }
  soundButton.addEventListener('click', () => {
    const opening = soundPanel.hidden;
    soundPanel.hidden = !opening;
    soundButton.setAttribute('aria-expanded', String(opening));
    if (opening) { closeFindPanel(); closeDisplay(); }
  });
  soundToggle.addEventListener('click', async () => {
    await sonifier.setEnabled(sonifier.status() !== 'on');
  });
  soundScene.addEventListener('change', () => sonifier.setScene(soundScene.value as SoundScene));
  soundVolume.addEventListener('input', () => {
    const percent = clamp(Number(soundVolume.value), 0, 100);
    sonifier.setVolume(percent / 100);
    soundVolumeOutput.value = `${Math.round(percent)}%`;
  });
}

function renderTooltip(node: NodeV2 | null, point?: { x: number; y: number }): void {
  tooltip.replaceChildren();
  if (!node || !point) {
    tooltip.hidden = true;
    return;
  }
  const title = document.createElement('strong');
  title.textContent = node.label;
  const details = document.createElement('span');
  details.textContent = `${roleLabel(node.role)} · ${relativeTime(node.lastSeen)}`;
  tooltip.append(title, details);
  tooltip.style.left = `${clamp(point.x, 8, stage.clientWidth - 180)}px`;
  tooltip.style.top = `${clamp(point.y, 60, stage.clientHeight - 8)}px`;
  tooltip.hidden = false;
}

function pulseTraffic(packet: PacketView): void {
  const now = performance.now();
  recentTraffic = recentTraffic.filter((timestamp) => now - timestamp < 3_000);
  recentTraffic.push(now);
  const level = recentTraffic.length >= 16 ? 5 : recentTraffic.length >= 10 ? 4 : recentTraffic.length >= 6 ? 3 : recentTraffic.length >= 3 ? 2 : 1;
  trafficMeter.dataset.level = String(level);
  app.dataset.trafficKind = normalizePacketKind(packet.payloadType).toLowerCase();
  topbar.classList.add('traffic-pulse');
  if (trafficTimer !== undefined) window.clearTimeout(trafficTimer);
  trafficTimer = window.setTimeout(() => {
    recentTraffic = [];
    trafficMeter.dataset.level = '0';
    topbar.classList.remove('traffic-pulse');
    trafficTimer = undefined;
  }, 2_400);
}

function pulseSound(notes: number): void {
  scheduledNotes += notes;
  soundActivity.dataset.scheduled = String(scheduledNotes);
  soundActivity.classList.add('active');
  soundButton.classList.add('sounding');
  if (soundPulseTimer !== undefined) window.clearTimeout(soundPulseTimer);
  soundPulseTimer = window.setTimeout(() => {
    soundActivity.classList.remove('active');
    soundButton.classList.remove('sounding');
    soundPulseTimer = undefined;
  }, 720);
}

function closeFindPanel(): void {
  findPanel.hidden = true;
  findButton.setAttribute('aria-expanded', 'false');
  nodeSearch.setAttribute('aria-expanded', 'false');
  nodeSearch.removeAttribute('aria-activedescendant');
}

function closeSoundPanel(): void {
  soundPanel.hidden = true;
  soundButton.setAttribute('aria-expanded', 'false');
}

function loadSettings(): { routeWindow: NetgraphWindow } {
  try {
    const value = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as { routeWindow?: unknown } | null;
    if (value && isNetgraphWindow(value.routeWindow)) return { routeWindow: value.routeWindow };
  } catch {
    // Storage is optional.
  }
  return { routeWindow: '15m' };
}

function saveSettings(window: NetgraphWindow): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ routeWindow: window }));
  } catch {
    // Storage is optional.
  }
}

function isNetgraphWindow(value: unknown): value is NetgraphWindow {
  return value === '15m' || value === '1h' || value === '6h' || value === '24h';
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

mountCinematicDock();
