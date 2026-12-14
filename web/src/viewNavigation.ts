import { requestedNode } from './selection';
import './viewNavigation.css';

const views = {
  Map: {
    path: '/',
    hint: 'Live traffic on the map',
    icon: 'M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3ZM9 2v6m0 7v4m6-14v3m0 7v7M5 14l4-4 6 3 4-5',
  },
  Netgraph: {
    path: '/netgraph/',
    hint: 'Connections by region',
    icon: 'M12 2l3 3-3 3-3-3ZM5 14a3 3 0 1 0 .01 6A3 3 0 0 0 5 14ZM16 14h6v6h-6ZM10.5 7l-4 7M13.5 7l4 7M8 17h8',
  },
  Terminal: {
    path: '/terminal/',
    hint: 'Text-mode map',
    icon: 'M4 4h16l2 2v12l-2 2H4l-2-2V6ZM6 9l3.5 3L6 15m7 0h5',
  },
};
export type CartoView = keyof typeof views;

export function viewIcon(name: CartoView): string {
  return `<svg class="view-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${views[name].icon}"/></svg>`;
}

/** Keep native links for bookmarks, modifier clicks and opening another tab. */
export function createViewNavigation(view: CartoView, terminalEnabled: boolean): HTMLElement {
  const nav = document.createElement('nav');
  nav.className = 'dock-views';
  nav.setAttribute('aria-label', 'Views');
  const selected = requestedNode();
  for (const name of Object.keys(views) as CartoView[]) {
    if (name === 'Terminal' && !terminalEnabled) continue;
    const { path, hint } = views[name];
    const link = (name === 'Netgraph' && document.querySelector<HTMLAnchorElement>('#netgraph-link')) || document.createElement('a');
    link.href = selected ? path + '?' + new URLSearchParams({ node: selected }) : path;
    link.className = 'control-button view-link';
    link.innerHTML = viewIcon(name) + `<span>${name}</span><small class="view-hint" aria-hidden="true" title="${hint}"></small>`;
    link.setAttribute('aria-label', `Open CartoLite ${name === 'Map' ? 'map' : name}`);
    link.removeAttribute('title');
    if (view === name) link.setAttribute('aria-current', 'page');
    nav.append(link);
  }
  return nav;
}
