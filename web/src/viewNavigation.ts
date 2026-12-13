import { requestedNode } from './selection';
import './viewNavigation.css';

const views = {
  Map: {
    path: '/',
    hint: 'Live traffic on the map',
    icon: 'M3 5 9 3l6 2 6-2v16l-6 2-6-2-6 2V5Zm6-2v16m6-14v16',
  },
  Netgraph: {
    path: '/netgraph/',
    hint: 'Connections by region',
    icon: 'M5 5h4v4H5zm10 10h4v4h-4zM15 3h4v4h-4zM3 15h4v4H3zm6-8 6-2M7 9l-2 6m4-6 6 6m-8 2h8',
  },
  Terminal: {
    path: '/terminal/',
    hint: 'Text-mode map',
    icon: 'M3 4h18v16H3z M7 9l3 3-3 3m6 0h4',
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
