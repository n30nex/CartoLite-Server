import { revealSubject } from './sceneMotion';
import { confirmControl, setControlState } from './controlSignals';
import { mountFollowIgnore } from './followControls';
import { isFrench, LANGUAGE_EVENT, refreshLanguage, setCopy, t } from './language';
import { required } from './dom';
import { closeHelpBackdrop } from './viewHelp';
import { requestScreenAwake, releaseScreenAwake } from './screenAwake';
import { updateSoundChrome } from './soundControls';
import './networkControls.css';
import { mountSoundPreview } from './soundPreview';
import { requestedNode } from './selection';
import { mountScopeControls } from './scopeControls';
import { mountCinematicDock, mountLayerCombinations } from './cinematicChrome';
import { mountScenes } from './savedScenes';
import { browserStorage } from './browserStorage';
import { populateSoundScenes, syncSoundScene } from './soundScenes';
import { mountDisplayControls } from './displayControls';
import { loadBasemapConfiguration } from './basemap';
import { attachMapNotice } from './mapNotice';
import { DEFAULT_DISPLAY, DISPLAY_EVENT, displayPreferences, initializeDisplay, updateDisplay, applyDisplayChrome } from './displayPreferences';
import './maplibre-base.css';
import './styles.css';
import './linkProfile.css';
import { cancelInitialState } from './initialState';
import { fetchState, LiveFeed, takeInitialState } from './api';
import { RouteSonifier, type SoundScene } from './audio';
import {
  LIVE_FOLLOW_MIN_INTERVAL_MS,
  LiveMap,
  type LiveMapFocus,
  type RouteWindow
} from './map';
import { PacketAnimator, potentialLongHaulPacket } from './packetAnimator';
import { FollowQueue, followSummary, followEndpoints, followsScope, type FollowScope } from './liveFollow';
import {
  DEFAULT_UI_PREFERENCES,
  type BasemapStyle,
  type InterfaceTheme,
  layerChanges,
  type LayerKey,
  loadSavedView,
  loadUiPreferences,
  saveUiPreferences,
  saveView,
  viewClass,
  type UiPreferences,
  type ViewClass
} from './preferences';
import { activityLabel, LiveStore } from './state';
import { wireNodeSearch } from './nodeSearch';
import { mountSignal } from './liveSignal';
import { normalizePacketKind, PACKET_KIND_COLORS, ROUTE_LEGEND_ITEMS } from './trafficVisuals';
import type { PacketView } from './types';

const appElement = required<HTMLElement>('app');
const statusElement = required<HTMLElement>('status');
const statusText = required<HTMLElement>('status-text');
const statusCounts = required<HTMLElement>('status-counts');
const signalBadge = mountSignal(appElement, required<HTMLElement>('packet-canvas'));
const mapElement = required<HTMLElement>('map');
const fatal = required<HTMLElement>('fatal');
const followButton = required<HTMLButtonElement>('follow-button');
const routesButton = required<HTMLButtonElement>('routes-button');
const heatmapButton = required<HTMLButtonElement>('heatmap-button');
const clustersButton = required<HTMLButtonElement>('clusters-button');
const hillshadeButton = required<HTMLButtonElement>('hillshade-button');
const terrainButton = required<HTMLButtonElement>('terrain-button');
const buildingsButton = required<HTMLButtonElement>('buildings-button');
const cameraPitch = required<HTMLInputElement>('camera-pitch');
const terrainHeight = required<HTMLInputElement>('terrain-height');
const soundButton = required<HTMLButtonElement>('sound-button');
const soundControl = required<HTMLElement>('sound-button').parentElement as HTMLElement;
const soundPanel = required<HTMLElement>('sound-panel');
const soundState = required<HTMLElement>('sound-state');
const soundPanelState = required<HTMLElement>('sound-panel-state');
const soundToggle = required<HTMLButtonElement>('sound-toggle');
const soundScene = required<HTMLSelectElement>('sound-scene');
populateSoundScenes(soundScene);
const soundVolume = required<HTMLInputElement>('sound-volume');
const soundVolumeOutput = required<HTMLOutputElement>('sound-volume-output');
const soundActivity = required<HTMLElement>('sound-activity');
const layersDisclosure = required<HTMLElement>('layers-disclosure');
const layersSummary = required<HTMLButtonElement>('layers-summary');
const layersPanel = required<HTMLElement>('layers-panel');
const findControl = required<HTMLElement>('find-control');
const findButton = required<HTMLButtonElement>('find-button');
const findPanel = required<HTMLElement>('find-panel');
const nodeSearch = required<HTMLInputElement>('node-search');
const nodeSearchResults = required<HTMLElement>('node-search-results');
const resetButton = required<HTMLButtonElement>('reset-button');
const legend = required<HTMLElement>('legend');
const legendToggle = required<HTMLButtonElement>('legend-toggle');
const focusChip = required<HTMLElement>('focus-chip');
const focusText = required<HTMLElement>('focus-text');
const routeLegend = required<HTMLElement>('route-legend');
const routeWindow = required<HTMLSelectElement>('route-window');
const aboutButton = required<HTMLButtonElement>('about-button');
const aboutDialog = required<HTMLDialogElement>('about-dialog');
const aboutClose = required<HTMLButtonElement>('about-close');
const lastUpdate = required<HTMLElement>('last-update');
const basemapStyle = required<HTMLSelectElement>('basemap-style');
const interfaceTheme = required<HTMLSelectElement>('interface-theme');
const routeOpacity = required<HTMLInputElement>('route-opacity');
const terrainRelief = required<HTMLInputElement>('terrain-relief');
const followCard = required<HTMLElement>('follow-card');
const followTitle = required<HTMLElement>('follow-title');
const followDetail = required<HTMLElement>('follow-detail');
const followState = required<HTMLElement>('follow-state');
const followCountdown = required<HTMLOutputElement>('follow-countdown');
const followProgress = required<HTMLProgressElement>('follow-progress');
const followPause = required<HTMLButtonElement>('follow-pause');

initializeDisplay();
let uiPreferences: UiPreferences = { ...loadUiPreferences(browserStorage(), { migrateLegacyTerrain: true }), basemap: displayPreferences().basemap, theme: displayPreferences().theme, routeOpacity: displayPreferences().opacity };
mountDisplayControls(required<HTMLElement>('map-appearance-content'));
const terminalNote = document.createElement('p'); terminalNote.className = 'display-note terminal-basemap-note';
terminalNote.textContent = 'Terminal uses its own phosphor palette and characters. Map style and interface theme stay saved for the other views.';
basemapStyle.closest('label')!.after(terminalNote);
let legendExpanded = uiPreferences.legendExpanded;
let focusedNode: LiveMapFocus | null = null;
let soundPulseTimer: number | undefined;
let scheduledNoteCount = 0;
let activeViewClass: ViewClass = viewClass();

function setLayersOpen(open: boolean): void {
  layersDisclosure.toggleAttribute('open', open);
  layersSummary.setAttribute('aria-expanded', String(open));
  layersPanel.hidden = !open;
}

document.documentElement.dataset.viewClass = activeViewClass;
setLayersOpen(false);
applyAppearanceChrome();

legendToggle.addEventListener('click', () => {
  closeSoundPanel(); closeFindPanel(); setLayersOpen(false);
  legendExpanded = !legendExpanded;
  persistUiPreference({ legendExpanded });
  legend.dataset.collapsed = String(!legendExpanded);
  legendToggle.setAttribute('aria-expanded', String(legendExpanded));
  legendToggle.setAttribute('aria-label', t(legendExpanded ? 'Hide map legend' : 'Show map legend'));
});
legend.dataset.collapsed = String(!legendExpanded);
legendToggle.setAttribute('aria-expanded', String(legendExpanded));
legendToggle.setAttribute('aria-label', t(legendExpanded ? 'Hide map legend' : 'Show map legend'));

renderRouteLegend(routeLegend);
aboutButton.addEventListener('click', () => { closeFindPanel(); closeSoundPanel(); setLayersOpen(false); aboutDialog.showModal(); });
aboutClose.addEventListener('click', () => aboutDialog.close());
aboutDialog.addEventListener('click', (event) => {
  closeHelpBackdrop(aboutDialog, event);
});
layersSummary.addEventListener('click', () => {
  const opening = !layersDisclosure.hasAttribute('open');
  setLayersOpen(opening);
  if (opening) { closeSoundPanel(); closeFindPanel(); }
});
document.addEventListener('pointerdown', (event) => {
  void requestScreenAwake();
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (!soundControl.contains(target)) closeSoundPanel();
  if (!findControl.contains(target)) closeFindPanel();
  if (!layersDisclosure.contains(target)) setLayersOpen(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  const activeMenu = layersDisclosure.hasAttribute('open') ? layersSummary : !soundPanel.hidden ? soundButton : !findPanel.hidden ? findButton : undefined;
  closeSoundPanel();
  closeFindPanel();
  setLayersOpen(false);
  if (activeMenu) { event.preventDefault(); event.stopImmediatePropagation(); activeMenu.focus(); }
});
required<HTMLButtonElement>('layers-close').addEventListener('click', () => { setLayersOpen(false); layersSummary.focus(); });

void requestScreenAwake();
// Search can show loading results immediately. Follow needs the snapshot first.
followButton.disabled = true;
setControlState(followButton, 'follow', 'off');
mountCinematicDock();
void start();

async function start(): Promise<void> {
  const startup = new AbortController();
  let mapView: LiveMap | undefined;
  let animator: PacketAnimator | undefined;
  let sonifier: RouteSonifier | undefined;
  let store: LiveStore | undefined;
  let feed: LiveFeed | undefined;
  let followTimer: number | undefined;
  let pauseLiveFollow = (): void => {};
  try {
    let configUnavailable = false;
    await loadBasemapConfiguration().catch(() => { configUnavailable = true; });
    // Start in the saved viewport while the network snapshot is in flight.
    const saved = loadSavedView(browserStorage(), activeViewClass);
    // The server has validated these optional coordinates before embedding them.
    const home = document.documentElement.dataset.mapHome?.split(',').map(Number);
    const operatorHome = home?.length === 3 && home.every(Number.isFinite)
      ? { center: [home[0]!, home[1]!] as [number, number], zoom: home[2]! } : null;
    const initialView = saved ?? operatorHome;
    const liveMap = new LiveMap(
      mapElement,
      required<HTMLElement>('tooltip'),
      required<HTMLElement>('node-inspector-sheet'),
      {
      appearance: uiPreferences,
      initialView,
      onFocusChange: updateFocusChrome,
      onRouteWindowChange(label) {
        const option = routeWindow.querySelector<HTMLOptionElement>('option[value="auto"]');
        if (option) option.textContent = label;
      }
      },
    );
    mapView = liveMap;
    mountScopeControls(liveMap);
    const showMapNotice = attachMapNotice(liveMap.map, mapElement);
    if (configUnavailable) showMapNotice('Map settings could not load. Showing the default map.');
    const packetCanvas = required<HTMLCanvasElement>('packet-canvas');
    const liveAnimator = new PacketAnimator(liveMap.map, packetCanvas);
    animator = liveAnimator;
    window.dispatchEvent(new CustomEvent('cartolite-map-ready', { detail: { view: liveMap, animator: liveAnimator } }));
    const routeSonifier = new RouteSonifier(liveAnimator.projection, packetCanvas);
    sonifier = routeSonifier;
    mountSoundPreview(routeSonifier, soundPanel);
    soundVolume.value = String(Math.round(routeSonifier.getVolume() * 100));
    soundVolumeOutput.value = `${soundVolume.value}%`;
    syncSoundScene(soundScene, routeSonifier.getScene());
    routeSonifier.setStatusListener((status) => updateSoundChrome(
      status,
      routeSonifier.getVolume(),
      routeSonifier.getScene(),
    ));
    if (!routeSonifier.supported()) {
      soundButton.disabled = true;
      setControlState(soundButton, 'sound', 'unavailable');
      soundToggle.disabled = true;
      soundScene.disabled = true;
      soundButton.title = 'Route sounds are unavailable in this browser';
      soundState.textContent = t('Unavailable');
      soundPanelState.textContent = t('Unavailable');
    }
    const syncLayers = [
      wireLayerToggle(routesButton, 'routes', 'routes', visible => {
        liveMap.setRoutesVisible(visible);
        routeLegend.hidden = !visible;
      }),
      wireLayerToggle(heatmapButton, 'heatmap', 'heatmap', visible => liveMap.setHeatmapVisible(visible)),
      wireLayerToggle(clustersButton, 'clusters', 'clusters', visible => liveMap.setClustersVisible(visible)),
      wireLayerToggle(hillshadeButton, 'hillshade', 'topography', visible => liveMap.setHillshadeVisible(visible)),
      wireLayerToggle(buildingsButton, 'buildings', 'buildings', visible => liveMap.setBuildingsVisible(visible)),
    ];
    wireLayerToggle(terrainButton, 'terrain3D', '3D terrain', (visible, local) => {
      // Entering 3D turns these on. Restoring a session respects subsequent edits.
      if (local && visible && !uiPreferences.hillshade) hillshadeButton.click();
      if (local && visible && !uiPreferences.buildings) buildingsButton.click();
      liveMap.setTerrain3D(visible);
    }, required<HTMLButtonElement>('terrain-shortcut'));
    const applyAppearance = (): void => {
      applyAppearanceChrome();
      liveMap.setAppearance(uiPreferences);
      liveAnimator.refreshAppearance();
      liveAnimator.setPaused(document.hidden || !uiPreferences.livePackets);
      routeSonifier.setPaused(document.hidden || !uiPreferences.livePackets);
      packetCanvas.hidden = !uiPreferences.livePackets;
      signalBadge.setMotionEnabled(uiPreferences.livePackets);
      packetCanvas.dataset.enabled = String(uiPreferences.livePackets);
    };
    const extraLayers = [
      ['map-labels-button', 'mapLabels', 'place labels'],
      ['node-labels-button', 'nodeLabels', 'node labels'],
      ['roads-button', 'roads', 'roads'],
      ['live-packets-button', 'livePackets', 'live packets'],
    ] as const;
    for (const [id, key, label] of extraLayers) {
      syncLayers.push(wireLayerToggle(required<HTMLButtonElement>(id), key, label, (_, local) => {
        if (local) applyAppearance();
      }));
    }
    window.addEventListener('storage', event => {
      if (event.storageArea && event.storageArea !== browserStorage()) return;
      const patch = layerChanges(uiPreferences, event);
      if (!patch) return;
      uiPreferences = { ...uiPreferences, ...patch };
      for (const sync of syncLayers) sync();
      if (patch.relief !== undefined || extraLayers.some(([, key]) => patch[key] !== undefined)) applyAppearance();
    }, { signal: startup.signal });
    basemapStyle.addEventListener('change', () => {
      updateDisplay({ basemap: basemapStyle.value as BasemapStyle });
    });
    interfaceTheme.addEventListener('change', () => {
      updateDisplay({ theme: interfaceTheme.value as InterfaceTheme });
    });
    routeOpacity.addEventListener('input', () => {
      updateDisplay({ opacity: Number(routeOpacity.value) / 100, preset: 'custom' });
    });
    window.addEventListener(DISPLAY_EVENT, () => {
      const display = displayPreferences();
      persistUiPreference({ basemap: display.basemap, theme: display.theme, routeOpacity: display.opacity });
      applyAppearance();
      renderRouteLegend(routeLegend);
    });
    terrainRelief.addEventListener('input', () => {
      persistUiPreference({ relief: Number(terrainRelief.value) / 100 });
      applyAppearance();
    });
    cameraPitch.addEventListener('input', () => {
      pauseLiveFollow();
      persistUiPreference({ terrainPitch: Number(cameraPitch.value) });
      liveMap.setCameraPitch(uiPreferences.terrainPitch);
      applyAppearanceChrome();
    });
    terrainHeight.addEventListener('input', () => {
      persistUiPreference({ terrainExaggeration: Number(terrainHeight.value) });
      applyAppearance();
    });
    required<HTMLButtonElement>('north-button').addEventListener('click', () => {
      pauseLiveFollow();
      liveMap.resetNorth();
      persistUiPreference({ terrainBearing: 0 });
    });
    const toggles = [
      ['terrain-button', 'terrain3D'], ['hillshade-button', 'hillshade'], ['buildings-button', 'buildings'], ['routes-button', 'routes'],
      ['heatmap-button', 'heatmap'], ['clusters-button', 'clusters'],
      ...extraLayers.map(([id, key]) => [id, key] as const),
    ] as const;
    const resetLayers = (): void => {
      for (const [id, key] of toggles) {
        const button = document.getElementById(id);
        if (button && uiPreferences[key] !== DEFAULT_UI_PREFERENCES[key]) button.click();
      }
      persistUiPreference({ relief: DEFAULT_UI_PREFERENCES.relief, routeWindow: DEFAULT_UI_PREFERENCES.routeWindow });
      routeWindow.value = DEFAULT_UI_PREFERENCES.routeWindow;
      liveMap.setRouteWindow(DEFAULT_UI_PREFERENCES.routeWindow);
      applyAppearance();
    };
    required<HTMLButtonElement>('reset-layers').addEventListener('click', () => { resetLayers(); confirmControl('Layers reset'); });
    required<HTMLButtonElement>('reset-appearance').addEventListener('click', () => {
      resetLayers();
      if (legendExpanded) legendToggle.click();
      persistUiPreference({ basemap: 'dark', theme: 'map', routeOpacity: DEFAULT_UI_PREFERENCES.routeOpacity, terrainExaggeration: 1, terrainPitch: 50, terrainBearing: 0 });
      updateDisplay({ ...DEFAULT_DISPLAY });
      applyAppearance();
      confirmControl('Display reset');
    });
    mountLayerCombinations();
    applyAppearance();
    routeWindow.value = uiPreferences.routeWindow;
    liveMap.setRouteWindow(uiPreferences.routeWindow);
    routeWindow.addEventListener('change', () => {
      const window = routeWindow.value as RouteWindow;
      liveMap.setRouteWindow(window);
      persistUiPreference({ routeWindow: window });
    });
    mountScenes(required<HTMLElement>('map-appearance-content'), () => ({
      ...liveMap.view(), pitch: liveMap.map.getPitch(), bearing: liveMap.map.getBearing(),
      routeWindow: uiPreferences.routeWindow,
      layers: Object.fromEntries(toggles.map(([, key]) => [key, uiPreferences[key]])),
    }), scene => {
      pauseLiveFollow();
      for (const [id, key] of toggles) {
        if (typeof scene.layers[key] === 'boolean' && scene.layers[key] !== uiPreferences[key]) document.getElementById(id)?.click();
      }
      routeWindow.value = scene.routeWindow;
      routeWindow.dispatchEvent(new Event('change'));
      liveMap.map.stop();
      liveMap.map.jumpTo({ center: scene.center, zoom: scene.zoom, pitch: uiPreferences.terrain3D ? scene.pitch : 0, bearing: scene.bearing });
    });
    const renderNodeSearch = wireNodeSearch({
      input: nodeSearch,
      results: nodeSearchResults,
      metrics: mapElement,
      ready: () => liveMap.nodesReady,
      search: (query, accept) => liveMap.findNodes(query, 8, accept),
      viewport: () => {
        const bounds = liveMap.map.getBounds();
        return (node) => bounds.contains([node.lng, node.lat]);
      },
      select(nodeID) {
        pauseLiveFollow();
        liveMap.selectNodeByID(nodeID, true);
        closeFindPanel();
        document.querySelector<HTMLElement>('#node-inspector-sheet .node-inspector-close')?.focus({preventScroll:true});
        if (activeViewClass === 'mobile') setLayersOpen(false);
      },
      dismiss() {
        closeFindPanel();
        findButton.focus();
      },
    });
    const refreshSearch = () => { if (!findPanel.hidden) renderNodeSearch(); };
    mapElement.addEventListener('cartolite-layers-ready', refreshSearch, { once: true });
    findButton.addEventListener('click', () => {
      const opening = findPanel.hidden;
      findPanel.hidden = !opening;
      findButton.setAttribute('aria-expanded', String(opening));
      if (!opening) return;
      pauseLiveFollow();
      closeSoundPanel();
      setLayersOpen(false);
      renderNodeSearch();
      nodeSearch.focus();
    });
    const syncVisibility = (hidden: boolean) => {
      animator?.setPaused(hidden || !uiPreferences.livePackets);
      sonifier?.setPaused(hidden || !uiPreferences.livePackets);
      if (hidden) {
        pauseLiveFollow();
        releaseScreenAwake();
        return;
      }
      void requestScreenAwake();
    };
    document.addEventListener('visibilitychange', () => syncVisibility(document.hidden));
    window.addEventListener('pagehide', event => { if (event.persisted) syncVisibility(true); });
    window.addEventListener('pageshow', event => { if (event.persisted) syncVisibility(document.hidden); });
    window.addEventListener('online', () => {
      void requestScreenAwake();
      void feed?.resume();
    });
    window.addEventListener('pagehide', (event) => {
      if (event.persisted) return;
      startup.abort();
      signalBadge.destroy();
      if (followTimer !== undefined) window.clearInterval(followTimer);
      feed?.stop();
      store?.destroy();
      animator?.destroy();
      sonifier?.destroy();
      mapView?.destroy();
      releaseScreenAwake();
    });

    const initial = await takeInitialState();
    if (startup.signal.aborted) return;
    const requestedSelection = requestedNode();
    const liveStore = new LiveStore(initial);
    store = liveStore;
    let streamConnected = false;
    let liveFollow = false;
    let followPaused = false;
    let held = false;
    const syncFollow = () => {
      setControlState(followButton, 'follow', held || followPaused ? 'held' : liveFollow ? 'active' : 'off');
      setCopy(followPause, followPaused ? 'Resume' : held ? 'Continue' : 'Hold');
    };
    let currentFollowPacket: PacketView | undefined;
    let followScope: FollowScope = { kind: 'everywhere' };
    const followScopeControl = document.createElement('label');
    followScopeControl.className = 'follow-scope';
    followScopeControl.innerHTML = 'Follow area<select aria-label="Follow scope"><option value="everywhere">Everywhere</option><option value="area">This area</option><option value="node">Selected node</option></select>';
    followCard.querySelector('header')!.after(followScopeControl);
    const scopeSelect = followScopeControl.querySelector('select')!;
    const actions = document.createElement('div'); actions.className = 'follow-actions';
    actions.innerHTML = '<button id="follow-next" type="button">Next</button><button id="follow-inspect" type="button" disabled>Inspect</button>';
    followCard.append(actions);
    const inspectFollow = actions.querySelector<HTMLButtonElement>('#follow-inspect')!;
    scopeSelect.addEventListener('change', () => {
      if (scopeSelect.value === 'area') {
        const bounds = liveMap.map.getBounds();
        const wrap = (lng: number) => ((lng + 180) % 360 + 360) % 360 - 180;
        followScope = { kind: 'area', bounds: bounds.getEast()-bounds.getWest()>=360 ? [-180,bounds.getSouth(),180,bounds.getNorth()] : [wrap(bounds.getWest()),bounds.getSouth(),wrap(bounds.getEast()),bounds.getNorth()] };
      } else if (scopeSelect.value === 'node') {
        const id = liveMap.getSelectedNodeID();
        if (!id) { scopeSelect.value = 'everywhere'; followDetail.textContent = t('Select a node to follow its activity'); followScope = { kind: 'everywhere' }; }
        else followScope = { kind: 'node', id };
      } else followScope = { kind: 'everywhere' };
      followQueue.clear(); held = false; syncFollow(); clearFollowActivity();
    });
    actions.querySelector('#follow-next')!.addEventListener('click', () => {
      if (!liveFollow) return;
      held = false; followQueue.next(); syncFollow(); liveMap.beginFollow(); tickFollow();
    });
    inspectFollow.addEventListener('click', () => {
      const endpoint = currentFollowPacket && followEndpoints(currentFollowPacket)[0];
      if (!endpoint) return;
      held = true; followQueue.setHeld(true, performance.now()); syncFollow(); appElement.dataset.followInspect = 'true'; liveMap.selectNodeByID(endpoint.id, false);
    });
    const followQueue = new FollowQueue();
    mapElement.dataset.followDwellMs = String(LIVE_FOLLOW_MIN_INTERVAL_MS);

    const clearFollowActivity = (): void => {
      currentFollowPacket = undefined; inspectFollow.disabled = true;
      followTitle.textContent = t('Waiting for activity');
      followDetail.textContent = t('Nearby activity is shown first');
      delete followCard.dataset.packetAt;
      delete followCard.dataset.packetKind;
      liveMap.showFollowPacket();
    };

    const tickFollow = (): void => {
      if (!liveFollow || document.hidden) return;
      const state = held ? 'held' : 'following';
      if (followCard.dataset.state !== state) followCard.dataset.state = state;
      if (held) {
        const label = t('Held · continue when ready');
        if (followState.textContent !== label) followState.textContent = label;
        return;
      }
      const now = performance.now();
      const packet = followQueue.take(now);
      if (packet && followsScope(packet, followScope)) {
        currentFollowPacket = packet; inspectFollow.disabled = false;
        const summary = followSummary(packet);
        followTitle.textContent = summary.title;
        followDetail.textContent = summary.detail;
        revealSubject(followCard);
        followCard.dataset.packetAt = String(packet.at);
        followCard.dataset.packetKind = normalizePacketKind(packet.payloadType);
        liveMap.showFollowPacket(packet);
        liveMap.follow(packet);
      }
      const remaining = followQueue.remaining(now);
      if (remaining === 0 && followCard.dataset.packetAt) clearFollowActivity();
      const countdown = remaining > 0 ? String(remaining) + 's' : '';
      const status = t(remaining > 0 ? 'Next activity in' : 'Waiting for new activity');
      if (followCountdown.value !== countdown) followCountdown.value = countdown;
      if (followProgress.value !== remaining) followProgress.value = remaining;
      if (followState.textContent !== status) followState.textContent = status;
    };

    const queueLiveFollow = (packet: PacketView): void => {
      if (!liveFollow || !followQueue.accepts(packet) || !followsScope(packet, followScope)) return;
      const now = performance.now();
      followQueue.offer(packet, liveMap.followPriority(packet), now);
      if (!held && !followQueue.remaining(now)) tickFollow();
    };

    const setLiveFollow = (enabled: boolean, paused = false): void => {
      const wasEnabled = liveFollow;
      followQueue.clear();
      if (followTimer !== undefined) window.clearInterval(followTimer);
      followTimer = undefined;
      liveFollow = enabled;
      followPaused = paused; held = false; delete appElement.dataset.followInspect;
      followButton.setAttribute('aria-pressed', String(enabled));
      followButton.classList.toggle('selected', enabled);
      followButton.dataset.mode = enabled ? 'director' : 'manual';
      appElement.classList.toggle('director-enabled', enabled);
      followButton.title = enabled ? 'Stop following live packets' : 'Follow live packets';
      followCard.hidden = !enabled && !paused;
      syncFollow();
      followCard.dataset.state = enabled ? 'following' : paused ? 'paused' : 'off';
      followCountdown.value = '';
      followProgress.value = 0;
      if (enabled) {
        liveMap.beginFollow();
        clearFollowActivity();
        followState.textContent = t('Waiting for a live packet');
        followTimer = window.setInterval(tickFollow, 250);
      } else {
        liveMap.showFollowPacket();
        if (wasEnabled && !paused) liveMap.map.stop();
        followState.textContent = t('Paused · explore the map freely');
      }
    };
    followButton.disabled = false;
    setLiveFollow(false);
    const destroyIgnore = mountFollowIgnore(actions, () => liveStore.snapshot.nodes, () => currentFollowPacket, ids => {
      if (!followQueue.setIgnored(ids, currentFollowPacket)) return;
      liveMap.map.stop();
      clearFollowActivity();
      followCountdown.value = '';
      followProgress.value = 0;
      tickFollow();
    });
    startup.signal.addEventListener('abort', destroyIgnore, { once: true });
    pauseLiveFollow = () => {
      if (liveFollow) { liveMap.map.stop(); setLiveFollow(false, true); }
    };
    followPause.addEventListener('click', () => {
      if (followPaused) { setLiveFollow(true); return; }
      held = !held; delete appElement.dataset.followInspect; followQueue.setHeld(held, performance.now());
      syncFollow();
      if (held) liveMap.map.stop();
      tickFollow();
    });
    required<HTMLButtonElement>('follow-close').addEventListener('click', () => {
      setLiveFollow(false);
      followButton.focus({ preventScroll: true });
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || followCard.hidden ||
          document.querySelector('dialog[open], #view-panel:not([hidden]), #node-inspector-sheet:not([hidden])')) return;
      event.preventDefault();
      required<HTMLButtonElement>('follow-close').click();
    }, { signal: startup.signal });

    for (const gesture of ['dragstart', 'click'] as const) liveMap.map.on(gesture, () => { if (liveFollow) setLiveFollow(false, true); });
    for (const type of ['zoomstart', 'rotatestart', 'pitchstart'] as const) {
      liveMap.map.on(type, (event) => {
        if (event.originalEvent && liveFollow) setLiveFollow(false, true);
      });
    }

    const updateStatus = (): void => {
      const display = activityLabel(liveStore.snapshot, streamConnected);
      if (statusElement.dataset.state !== display.state) statusElement.dataset.state = display.state;
      if (statusText.textContent !== t(display.text)) statusText.textContent = t(display.text);
      const { nodes, routes } = liveStore.snapshot;
      const title = isFrench() ? `${nodes.length} nœud${nodes.length === 1 ? '' : 's'} · ${routes.length} trajet${routes.length === 1 ? '' : 's'}` : `${nodes.length} ${nodes.length === 1 ? 'node' : 'nodes'} · ${routes.length} ${routes.length === 1 ? 'route' : 'routes'}`;
      if (statusElement.title !== title) {
        statusElement.title = title;
        statusCounts.textContent = title;
      }
    };

    window.addEventListener(LANGUAGE_EVENT, () => {
      updateLayerChrome();
      legendToggle.setAttribute('aria-label', t(legendExpanded ? 'Hide map legend' : 'Show map legend'));
      updateStatus();
      updateFocusChrome(focusedNode);
      liveMap.refreshInspectorLanguage();
      if (currentFollowPacket) {
        const copy = followSummary(currentFollowPacket);
        followTitle.textContent = copy.title;
        followDetail.textContent = copy.detail;
      } else {
        followTitle.textContent = t('Waiting for activity');
        followDetail.textContent = t('Nearby activity is shown first');
      }
    });
    refreshLanguage();
    liveStore.subscribe((state, changes) => {
      if (changes) liveMap.render(state, changes);
      if (changes?.reset || changes?.nodes?.length) refreshSearch();
      updateStatus();
    });
    // Either layer installation or the first state response may arrive first.
    if (requestedSelection && initial.nodes.some(node => node.id === requestedSelection)
      && !liveMap.selectNodeByID(requestedSelection, false)) {
      mapElement.addEventListener('cartolite-layers-ready', () => {
        if (!startup.signal.aborted && !liveMap.getSelectedNodeID()) liveMap.selectNodeByID(requestedSelection, false);
      }, { once: true });
    }
    if (operatorHome && !saved) {
      mapElement.dataset.viewSource = 'operator';
      liveMap.map.jumpTo(operatorHome);
    } else if (initialView) {
      mapElement.dataset.viewSource = liveMap.restore(initialView.center, initialView.zoom, initial.nodes)
        ? 'saved'
        : 'home-no-activity';
    } else {
      mapElement.dataset.viewSource = 'home';
      liveMap.home(initial.nodes, false);
    }
    if (!requestedSelection) liveMap.showFirstMesh(initial);

    liveMap.map.on('moveend', () => {
      updateLayerChrome();
      if (!liveFollow) saveView(browserStorage(), activeViewClass, liveMap.view());
      if (uiPreferences.terrain3D && activeViewClass === 'desktop') {
        persistUiPreference({ terrainPitch: liveMap.map.getPitch(), terrainBearing: liveMap.map.getBearing() });
        applyAppearanceChrome();
      }
    });
    liveMap.map.on('rotate', () => updateCompass(liveMap.map.getBearing()));
    let resizeTimer: number | undefined;
    window.addEventListener('resize', () => {
      if (resizeTimer !== undefined) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        const next = viewClass();
        if (next === activeViewClass) return;
        activeViewClass = next;
        document.documentElement.dataset.viewClass = next;
        setLayersOpen(false);
        if (liveFollow) setLiveFollow(false, true);
        const restored = loadSavedView(browserStorage(), next);
        if (restored) {
          mapElement.dataset.viewSource = liveMap.restore(restored.center, restored.zoom, liveStore.snapshot.nodes)
            ? 'saved'
            : 'home-no-activity';
        } else if (operatorHome) {
          mapElement.dataset.viewSource = 'operator';
          liveMap.map.jumpTo(operatorHome);
        } else {
          mapElement.dataset.viewSource = 'home';
          liveMap.home(liveStore.snapshot.nodes);
        }
      }, 160);
    });

    let updatedAt = initial.status.lastPacketAt ?? 0;
    const recordUpdate = (at: number) => {
      if (at <= updatedAt) return;
      updatedAt = at;
      const updated = formatUpdate(at);
      if (lastUpdate.textContent !== updated) lastUpdate.textContent = updated;
    };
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
        // Replay advances the observed timestamp, but never motion or audio.
        recordUpdate(event.at);
        if (!packet || replayed) return;
        liveAnimator.add(packet, { longHaul: potentialLongHaulPacket(packet) });
        const scheduled = uiPreferences.livePackets ? routeSonifier.play(packet) : 0;
        if (scheduled > 0) pulseSoundChrome(scheduled);
        signalBadge.receive(packet.payloadType);
        queueLiveFollow(packet);
      },
      onStatus(event) {
        liveStore.updateStatus(event.status, event.seq);
        if (event.status.lastPacketAt) recordUpdate(event.status.lastPacketAt);
      },
      async recover(signal) {
        const snapshot = await fetchState(signal);
        if (signal.aborted) return snapshot;
        // A new snapshot invalidates delayed hops, notes and Follow subjects.
        // Keep the user's scope, ignore list, camera and Hold preference.
        liveAnimator.setPaused(true);
        routeSonifier.setPaused(true);
        signalBadge.resetActivity();
        followQueue.clear();
        followQueue.setHeld(held, performance.now());
        if (liveFollow && currentFollowPacket) liveMap.map.stop();
        if (currentFollowPacket) clearFollowActivity();
        delete appElement.dataset.followInspect;
        followCountdown.value = '';
        followProgress.value = 0;
        liveStore.replace(snapshot);
        tickFollow();
        const paused = document.hidden || !uiPreferences.livePackets;
        liveAnimator.setPaused(paused);
        routeSonifier.setPaused(paused);
        updatedAt = snapshot.status.lastPacketAt ?? 0;
        lastUpdate.textContent = formatUpdate(updatedAt);
        return snapshot;
      },
      onError(error) {
        console.warn('Live stream recovery:', error.message);
      }
    });
    feed = liveFeed;
    liveFeed.start();

    followButton.addEventListener('click', () => {
      setLiveFollow(!liveFollow);
    });
    soundButton.addEventListener('click', () => {
      const opening = soundPanel.hidden;
      soundPanel.hidden = !opening;
      soundButton.setAttribute('aria-expanded', String(opening));
      if (opening) { setLayersOpen(false); closeFindPanel(); }
    });
    soundToggle.addEventListener('click', async () => {
      const enabled = await routeSonifier.setEnabled(routeSonifier.status() !== 'on');
      if (!enabled && routeSonifier.status() === 'off') {
        if (soundPulseTimer !== undefined) window.clearTimeout(soundPulseTimer);
        soundPulseTimer = undefined;
        soundButton.classList.remove('sounding');
        soundActivity.classList.remove('active');
      }
    });
    soundVolume.addEventListener('input', () => {
      const percent = Math.max(0, Math.min(100, Number(soundVolume.value)));
      routeSonifier.setVolume(percent / 100);
      soundVolumeOutput.value = `${Math.round(percent)}%`;
    });
    soundScene.addEventListener('change', () => routeSonifier.setScene(soundScene.value as SoundScene));
    resetButton.addEventListener('click', () => {
      setLiveFollow(false);
      if (operatorHome) liveMap.reset(operatorHome.center, operatorHome.zoom);
      else liveMap.home(liveStore.snapshot.nodes);
      confirmControl('View reset');
    });
    lastUpdate.textContent = formatUpdate(updatedAt);
  } catch (error) {
    if (startup.signal.aborted) return;
    feed?.stop();
    store?.destroy();
    animator?.destroy();
    sonifier?.destroy();
    mapView?.destroy();
    cancelInitialState();
    statusElement.dataset.state = 'offline';
    statusText.textContent = t('Unavailable');
    console.warn('CartoLite could not start:', error);
    for (const [button, kind] of [[followButton, 'follow'], [required<HTMLButtonElement>('terrain-shortcut'), 'terrain'], [soundButton, 'sound']] as const) {
      button.disabled = true;
      setControlState(button, kind, 'unavailable');
    }
    fatal.hidden = false;
  }
}

function updateFocusChrome(focus: LiveMapFocus | null): void {
  focusedNode = focus;
  legend.dataset.focused = String(Boolean(focus));
  appElement.classList.toggle('focus-active', Boolean(focus));
  focusChip.hidden = !focus;
  if (!focus) {
    focusText.textContent = '';
    legend.setAttribute('aria-label', t('Map legend'));
    return;
  }
  const neighbors = isFrench() ? `${focus.neighborCount} voisin${focus.neighborCount === 1 ? '' : 's'}` : `${focus.neighborCount} ${focus.neighborCount === 1 ? 'neighbor' : 'neighbors'}`;
  focusText.textContent = `${focus.label} · ${neighbors}`;
  legend.setAttribute('aria-label', `${t('Selected node')}: ${focus.label}, ${neighbors}`);
}

function pulseSoundChrome(notes: number): void {
  scheduledNoteCount += notes;
  soundActivity.dataset.scheduled = String(scheduledNoteCount);
  if (soundPulseTimer !== undefined) return;
  soundButton.classList.add('sounding');
  soundActivity.classList.add('active');
  soundPulseTimer = window.setTimeout(() => {
    soundButton.classList.remove('sounding');
    soundActivity.classList.remove('active');
    soundPulseTimer = undefined;
  }, 720);
}

function closeSoundPanel(): void {
  soundPanel.hidden = true;
  soundButton.setAttribute('aria-expanded', 'false');
}

function closeFindPanel(): void {
  findPanel.hidden = true;
  findButton.setAttribute('aria-expanded', 'false');
  nodeSearch.setAttribute('aria-expanded', 'false');
  nodeSearch.removeAttribute('aria-activedescendant');
}

const updateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
function formatUpdate(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return 'Waiting for packets…';
  return updateFormat.format(timestamp);
}

function applyAppearanceChrome(): void {
  applyDisplayChrome();
  updateLayerChrome();
  basemapStyle.value = uiPreferences.basemap;
  interfaceTheme.value = uiPreferences.theme;
  routeOpacity.value = String(Math.round(uiPreferences.routeOpacity * 100));
  terrainRelief.value = String(Math.round(uiPreferences.relief * 100));
  cameraPitch.value = String(Math.round(uiPreferences.terrainPitch));
  terrainHeight.value = String(uiPreferences.terrainExaggeration);
  required<HTMLOutputElement>('camera-pitch-output').value = `${cameraPitch.value}°`;
  required<HTMLOutputElement>('terrain-height-output').value = `${terrainHeight.value}×`;
  updateCompass(uiPreferences.terrainBearing);
  required<HTMLOutputElement>('route-opacity-output').value = `${routeOpacity.value}%`;
  required<HTMLOutputElement>('terrain-relief-output').value = `${terrainRelief.value}%`;
}

function persistUiPreference(update: Partial<UiPreferences>): void {
  uiPreferences = { ...uiPreferences, ...update };
  // Merge just this edit so a delayed tab never republishes stale layers.
  const storage = browserStorage();
  saveUiPreferences(storage, { ...loadUiPreferences(storage), ...update });
}

function updateLayerChrome(): void {
  const enabled = layersPanel.querySelectorAll('.layer-toggles button[aria-pressed="true"]').length;
  const layerSummary = required<HTMLElement>('layer-summary');
  const summaryText = isFrench()
    ? `${enabled} couche${enabled === 1 ? '' : 's'} · ${uiPreferences.routes ? 'Trajets visibles' : 'Trajets masqués'} · ${uiPreferences.livePackets ? 'Paquets en direct' : 'Paquets masqués'}`
    : `${enabled} layers on · ${uiPreferences.routes ? 'Routes on' : 'Routes hidden'} · ${uiPreferences.livePackets ? 'Live packets on' : 'Live packets off'}`;
  if (layerSummary.textContent !== summaryText) layerSummary.textContent = summaryText;
  layersSummary.title = summaryText;
  const preset = displayPreferences().preset;
  const style = document.documentElement.hasAttribute('data-terminal') ? 'Terminal' : { dark: 'Night', light: 'Daylight', streets: 'Streets' }[uiPreferences.basemap];
  required<HTMLElement>('appearance-summary').textContent = `${t(style)} · ${t(preset[0]!.toUpperCase() + preset.slice(1))}`;
  required<HTMLElement>('terrain-summary').textContent = `${uiPreferences.terrain3D ? '3D' : '2D'}${uiPreferences.buildings ? ' · ' + t('Buildings') : ''}`;
  const zoom = Number(mapElement.dataset.cameraZoom ?? 0);
  const buildingText = !uiPreferences.buildings
    ? 'Buildings appear at neighborhood zoom.'
    : zoom < 13 ? 'Zoom in to neighborhood level to see buildings.'
      : uiPreferences.terrain3D && activeViewClass === 'desktop'
        ? 'Mapped building heights are shown where available.' : 'Building footprints are enabled.';
  const buildingStatus = required<HTMLElement>('building-status');
  if (buildingStatus.textContent !== t(buildingText)) buildingStatus.textContent = t(buildingText);
  terrainRelief.disabled = !uiPreferences.hillshade;
  cameraPitch.disabled = !uiPreferences.terrain3D;
  terrainHeight.disabled = !uiPreferences.terrain3D;
  required<HTMLButtonElement>('north-button').disabled = !uiPreferences.terrain3D;
  required<HTMLElement>('camera-status').hidden = uiPreferences.terrain3D;
}

function updateCompass(bearing: number): void {
  const button = required<HTMLButtonElement>('north-button');
  button.style.setProperty('--bearing', `${-bearing}deg`);
  button.title = `Reset north · bearing ${Math.round(bearing)}°`;
  required<HTMLOutputElement>('camera-bearing').value = `${Math.round(bearing)}°`;
}

function wireLayerToggle(
  button: HTMLButtonElement,
  key: LayerKey | 'terrain3D',
  layerName: string,
  setVisible: (visible: boolean, local: boolean) => void,
  shortcut?: HTMLButtonElement
): () => void {
  const buttons = shortcut ? [button, shortcut] : [button];
  let visible = uiPreferences[key];
  const update = (local = false): void => {
    visible = uiPreferences[key];
    setVisible(visible, local);
    if (shortcut) setControlState(shortcut, 'terrain', visible ? 'active' : 'off');
    for (const control of buttons) {
      control.setAttribute('aria-pressed', String(visible));
      control.classList.toggle('selected', visible);
      control.title = t(`${visible ? 'Hide' : 'Show'} ${layerName}`);
    }
    updateLayerChrome();
  };
  window.addEventListener(LANGUAGE_EVENT, () => {
    for (const control of buttons) control.title = t(`${visible ? 'Hide' : 'Show'} ${layerName}`);
  });
  update();
  for (const control of buttons) control.addEventListener('click', () => {
    persistUiPreference({ [key]: !visible });
    update(true);
  });
  return () => { if (visible !== uiPreferences[key]) update(); };
}

function renderRouteLegend(container: HTMLElement): void {
  container.replaceChildren();
  container.setAttribute('aria-label', 'Route colors show the latest packet type');
  for (const item of ROUTE_LEGEND_ITEMS) {
    const entry = document.createElement('span');
    entry.className = 'route-legend-item';
    entry.setAttribute('aria-label', item.accessibleLabel);
    entry.title = item.accessibleLabel;

    const swatch = document.createElement('i');
    swatch.className = 'route-legend-swatch';
    swatch.dataset.packet = item.kind;
    swatch.setAttribute('aria-hidden', 'true');
    swatch.style.setProperty('--route-color', `var(--kind-${item.kind.toLowerCase()}, ${PACKET_KIND_COLORS[item.kind]})`);

    const label = document.createElement('span');
    label.className = 'route-legend-label';
    label.setAttribute('aria-hidden', 'true');
    label.dataset.short = item.shortLabel;
    label.textContent = item.label;

    entry.append(swatch, label);
    container.append(entry);
  }
}
