import { mountMobileDock } from './mobileDock';
import { mountNetworkHelp } from './viewHelp';
import { createViewNavigation } from './viewNavigation';

/** A single dock, with existing control handlers and accessible names preserved. */
export function mountCinematicDock(): void {
  const controls = document.querySelector<HTMLElement>('.controls');
  const topbar = document.querySelector<HTMLElement>('#topbar');
  if (!controls || !topbar) return;
  document.documentElement.dataset.cinematic = 'true';
  const name = document.documentElement.dataset.instanceName;
  if (name) {
    document.title = name + ' · ' + document.title;
    const brand = topbar.querySelector<HTMLElement>('.brand > span:last-child');
    if (brand) { brand.textContent = name; brand.title = name + ' · CartoLite'; }
  }
  const graph = location.pathname.startsWith('/netgraph');
  const terminal = location.pathname.startsWith('/terminal');
  const chrono = location.pathname.startsWith('/chronoscope');
  const firehose = location.pathname.startsWith('/firehose');
  const pachinko = location.pathname.startsWith('/pachinko');
  const view = pachinko ? 'Pachinko' : firehose ? 'Firehose' : chrono ? 'Chronoscope' : graph ? 'Netgraph' : terminal ? 'Terminal' : 'Map';
  const navigation = createViewNavigation(view, new Set((document.documentElement.dataset.extraPages ?? '').split(',')), false);
  controls.prepend(navigation);
  const zoomControls = document.querySelector<HTMLElement>('.zoom-controls');
  if (zoomControls) controls.append(zoomControls);
  if (!graph && !chrono && !firehose && !pachinko) {
    const display = document.createElement('button');
    display.id = 'display-shortcut'; display.type = 'button'; display.className = 'control-button'; display.textContent = '◐ Display';
    display.setAttribute('aria-label', 'Display settings');
    display.addEventListener('click', () => {
      const disclosure = document.querySelector<HTMLDetailsElement>('#map-appearance');
      const layers = document.querySelector<HTMLElement>('#layers-disclosure');
      if (!layers?.hasAttribute('open')) document.querySelector<HTMLButtonElement>('#layers-summary')?.click();
      if (disclosure) { disclosure.open = true; disclosure.scrollIntoView({ block: 'nearest' }); disclosure.querySelector<HTMLElement>('summary')?.focus(); }
    });
    controls.insertBefore(display, controls.querySelector('.sound-control'));
  }
  for (const id of ['find', 'sound']) {
    const panel = document.getElementById(`${id}-panel`)!, owner = document.getElementById(`${id}-button`)!;
    let header = panel.querySelector('header');
    if (!header) { header = document.createElement('header'); header.append(panel.querySelector('label')!); panel.prepend(header); }
    const close = document.createElement('button'); close.type = 'button'; close.className = 'panel-close'; close.textContent = '×';
    close.setAttribute('aria-label', id === 'find' ? 'Close node search' : 'Close sound settings');
    close.addEventListener('click', () => { if (!panel.hidden) owner.click(); owner.focus(); }); header.append(close);
  }
  const find = document.getElementById('find-button');
  if (find instanceof HTMLButtonElement) {
    find.setAttribute('aria-keyshortcuts', '/');
    find.title = (find.title || 'Find a node') + ' (/)';
    document.addEventListener('keydown', event => {
      if (event.key !== '/' || event.defaultPrevented || event.isComposing || event.repeat ||
        event.ctrlKey || event.metaKey || event.altKey || document.hidden ||
        document.querySelector('dialog[open]') || document.documentElement.hasAttribute('data-terminal-flight') ||
        event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]')) return;
      if (find.disabled || !find.getClientRects().length) return;
      event.preventDefault();
      for (const group of navigation.querySelectorAll<HTMLDetailsElement>('details[open]')) group.open = false;
      if (find.getAttribute('aria-expanded') !== 'true') find.click();
      document.getElementById('node-search')?.focus();
    });
  }
  mountNetworkHelp(view);
  mountMobileDock(controls, navigation, view);
  trackPanelHistory(controls, ['follow-ignore', 'about-dialog', 'experimental-options', 'labs-options', 'view-panel', 'layers-panel', 'find-panel', 'sound-panel', 'time-panel', 'box-panel', 'regions-panel', 'region-options', 'display-panel', 'follow-card', 'node-inspector-sheet']);
  // One menu at a time, including the independently mounted display control.
  let closing = false;
  controls.addEventListener('click', event => {
    if (closing || !(event.target instanceof Element)) return;
    const owner = event.target.closest<HTMLButtonElement>('button[aria-controls]');
    if (!owner || owner.getAttribute('aria-expanded') !== 'true') return;
    closing = true;
    for (const button of controls.querySelectorAll<HTMLButtonElement>('button[aria-expanded="true"][aria-controls]')) {
      if (button !== owner) button.click();
    }
    closing = false;
  });
}

/** Keep Back dismissal shared by the map, graph and Labs menus. */
export function trackPanelHistory(controls: HTMLElement, menuIDs: string[]): void {
  if (/CartoLiteAndroid\//.test(navigator.userAgent)) document.documentElement.dataset.nativeApp = 'true';
  const openMenu = () => {
    const id = menuIDs.find(id => { const panel=document.getElementById(id); return panel && !panel.hidden && panel.getClientRects().length; });
    // Phone disclosures live inside one View sheet: Back dismisses that sheet.
    return id && document.getElementById(id)?.closest('#view-panel') ? 'view-panel' : id;
  };
  let closingHistory = false;
  let closingURL = location.href;
  let pendingNavigation: string | undefined;
  const syncHistory = () => {
    if (closingHistory) { closingURL = location.href; return; }
    const open = openMenu();
    const current = history.state?.cartolitePanel;
    if (open && current !== open) {
      if (open === history.state?.cartoliteParent) { closingHistory = true; closingURL = location.href; history.back(); return; }
      const replacing = current && current !== 'node-inspector-sheet' && current !== 'follow-card' && !(current === 'display-panel' && open === 'region-options');
      const state = { ...history.state, cartolitePanel: open, cartoliteParent: replacing ? history.state?.cartoliteParent : current };
      if(replacing) history.replaceState(state,''); else history.pushState(state,'');
    } else if(!open && current) { closingHistory = true; closingURL = location.href; history.back(); }
  };
  const panelIDs = new Set(menuIDs), panelSelector = menuIDs.map(id => `#${id}`).join(',');
  const affectsPanel = (node: Node) => node instanceof Element && (panelIDs.has(node.id) || Boolean(panelSelector && node.querySelector(panelSelector)));
  // Live captions and bucket counters replace text nodes frequently. They do
  // not change menu history and must not force panel layout measurements.
  const observer = new MutationObserver(records => {
    if (records.some(record => record.type === 'attributes'
      ? affectsPanel(record.target)
      : [...record.addedNodes, ...record.removedNodes].some(affectsPanel))) syncHistory();
  });
  const observe = () => observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','open']});
  observe();
  controls.addEventListener('click', event => {
    if (event.defaultPrevented) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a') : null;
    if (event instanceof MouseEvent && (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
    if (link) syncHistory();
    if (closingHistory && link) { event.preventDefault(); pendingNavigation = link.href; }
  });
  window.addEventListener('popstate', () => {
    if (closingHistory) {
      closingHistory = false;
      history.replaceState(history.state, '', closingURL);
      if (pendingNavigation) { location.assign(pendingNavigation); pendingNavigation = undefined; }
      else syncHistory();
      return;
    }
    const target = history.state?.cartolitePanel;
    for (const dialog of document.querySelectorAll('dialog[open]')) if (dialog.id !== target) (dialog as HTMLDialogElement).close();
    for (const group of controls.querySelectorAll<HTMLDetailsElement>('.nav-group[open]')) if (group.querySelector('.nav-popover')?.id !== target) {
      const restoreFocus = group.contains(document.activeElement); group.open = false;
      if (restoreFocus) group.querySelector('summary')?.focus({ preventScroll:true });
    }
    if (target !== 'region-options') document.querySelector('#region-filter[open]')?.removeAttribute('open');
    for(const button of controls.querySelectorAll<HTMLButtonElement>('button[aria-expanded="true"][aria-controls]')) {
      if(button.getAttribute('aria-controls') !== target) { button.click(); button.focus({ preventScroll:true }); }
    }
    if(target !== 'follow-card') document.querySelector<HTMLButtonElement>('#follow-card:not([hidden]) #follow-close')?.click();
    if(!target) document.querySelector<HTMLButtonElement>('#node-inspector-sheet:not([hidden]) .node-inspector-close')?.click();
  });
  window.addEventListener('pagehide',()=>observer.disconnect());
  window.addEventListener('pageshow',()=>{observe();syncHistory();});
}

export function mountLayerCombinations(): void {
  const header = document.querySelector('#layers-panel .map-options-header');
  if (!header) return;
  const bar = document.createElement('section'); bar.className = 'layer-combinations'; bar.setAttribute('aria-label', 'Layer combinations');
  bar.innerHTML = '<span>Quick views</span><div><button type="button" data-combination="network">Network</button><button type="button" data-combination="activity">Activity</button><button type="button" data-combination="landscape">Landscape</button><button type="button" data-undo hidden>Undo</button></div><p>Switch layers without moving the camera or changing sound.</p>';
  (document.querySelector('#layers-panel section.map-layer-group') ?? header).after(bar);
  const ids = ['routes-button', 'heatmap-button', 'node-labels-button', 'hillshade-button', 'buildings-button', 'live-packets-button'];
  let previous: boolean[] | undefined;
  const apply = (values: boolean[]) => ids.forEach((id, i) => {
    const button = document.getElementById(id) as HTMLButtonElement | null;
    if (button && (button.getAttribute('aria-pressed') === 'true') !== values[i]) button.click();
  });
  bar.addEventListener('click', event => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button') : null;
    if (!button) return;
    if (button.hasAttribute('data-undo') && previous) { apply(previous); previous = undefined; button.hidden = true; return; }
    const choice = button.dataset.combination;
    if (!choice) return;
    previous = ids.map(id => document.getElementById(id)?.getAttribute('aria-pressed') === 'true');
    apply([choice !== 'activity', choice === 'activity', true, choice === 'landscape', choice === 'landscape', true]);
    bar.querySelector<HTMLButtonElement>('[data-undo]')!.hidden = false;
  });
}

/** The director frames activity in the space actually left by its card and dock. */
export function followViewport(container: HTMLElement) {
  const box=container.getBoundingClientRect(), width=container.clientWidth, height=container.clientHeight;
  let left=24, right=width-24, top=72, bottom=height-24;
  for(const selector of ['#topbar','#graph-summary','.graph-focus']) {
    const chrome=document.querySelector<HTMLElement>(selector);
    if(chrome&&chrome.getClientRects().length)top=Math.max(top,chrome.getBoundingClientRect().bottom-box.top+16);
  }
  const dock=document.querySelector<HTMLElement>('.controls');
  if(dock)bottom=Math.min(bottom,dock.getBoundingClientRect().top-box.top-16);
  const card=document.getElementById('follow-card');
  if(card&&!card.hidden){
    const bounds=card.getBoundingClientRect();
    if(bounds.width>=width*.6)bottom=Math.min(bottom,bounds.top-box.top-20);
    else if(bounds.left+bounds.width/2<box.left+width/2)left=Math.max(left,bounds.right-box.left+24);
    else right=Math.min(right,bounds.left-box.left-24);
  }
  top=Math.min(top,height-48);bottom=Math.max(top+24,bottom);
  return {left,right:Math.max(left+48,right),top,bottom};
}
