import './nodeSearch.css';
import { LANGUAGE_EVENT, refreshLanguage, t } from './language';
import { favourites } from './favourites';
import { trafficNow } from './clock';
import type { NodeV2 } from './types';
import { duplicateLocations, relativeTime, roleLabel, type NodeSearchResult } from './nodeInspector';

/** Keep the same trigger and combobox when resizing or changing views. */
export function mountNodeSearchControl(): void {
  const control = document.getElementById('find-control');
  const main = control?.closest('main');
  if (!control || !main || control.parentElement === main) return;
  if (window.top !== window) { control.hidden = true; return; }
  const button = control.querySelector<HTMLButtonElement>('#find-button')!;
  const panel = control.querySelector<HTMLElement>('#find-panel')!;
  const header = panel.querySelector('header')!;
  const input = panel.querySelector<HTMLInputElement>('#node-search')!;
  const shortcut = document.createElement('kbd');
  shortcut.setAttribute('aria-hidden', 'true');
  shortcut.textContent = '/';
  button.classList.add('glass');
  button.append(shortcut);
  header.querySelector('label')!.after(input);
  // A transformed dock would make the fixed control relative to the dock.
  main.append(control);
  // Keep Escape local when focus has moved from the combobox to its filters.
  control.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing || panel.hidden || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    button.click();
    button.focus({ preventScroll: true });
  });
}

export function wireNodeSearch(options: {
  input: HTMLInputElement;
  results: HTMLElement;
  metrics: HTMLElement;
  ready?: () => boolean;
  viewport?: () => (node: NodeV2) => boolean;
  search: (query: string, accept?: (node: NodeV2) => boolean) => NodeSearchResult[];
  select: (nodeID: string) => void;
  dismiss: () => void;
}): () => void {
  const { input, results } = options;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  results.setAttribute('aria-label', t('Matching nodes'));
  // Announce the size of the visible list, never every row on each clock tick.
  results.removeAttribute('aria-live');
  const status = document.createElement('span');
  status.className = 'search-feedback';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  status.translate = false;
  results.before(status);
  let previousQuery = '', previousResults = '';
  input.enterKeyHint = 'search';
  input.autocapitalize = 'off';
  const hint = document.createElement('p');
  hint.className = 'search-guide';
  hint.id = results.id + '-hint';
  hint.textContent = 'Type part of a public node name. Use the arrow keys to choose and Enter to inspect.';
  input.setAttribute('aria-describedby', hint.id);
  results.before(hint);

  const filters = document.createElement('details');
  filters.className = 'find-filters';
  const summary = document.createElement('summary');
  summary.textContent = 'Filter nodes';
  const role = document.createElement('select');
  role.setAttribute('aria-label', 'Node type');
  role.add(new Option('All types', ''));
  for (const kind of ['repeater', 'companion', 'room_server', 'sensor', 'unknown'] as const) {
    role.add(new Option(kind.replace('_', ' '), kind));
  }
  const scope = document.createElement('select');
  scope.setAttribute('aria-label', 'Find within');
  scope.add(new Option('Everywhere', ''));
  scope.add(new Option('★ Favourites', 'star'));
  scope.add(new Option('In view', 'view'));
  scope.add(new Option('Heard in 24h', 'recent'));
  scope.add(new Option('Observers', 'observers'));
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.textContent = 'Clear filters';
  filters.append(summary, scope, role, reset);
  if (options.viewport) hint.before(filters);
  const render = (): void => {
    const activeFilters = Boolean(role.value || scope.value);
    const caption = [t('Filter nodes'), scope.value && scope.selectedOptions[0]?.text, role.value && role.selectedOptions[0]?.text].filter(Boolean).join(' · ');
    if (summary.textContent !== caption) summary.textContent = caption;
    const saved = scope.value === 'star' ? favourites() : undefined;
    const visible = scope.value === 'view' ? options.viewport?.() : undefined;
    const cutoff = trafficNow() - 86_400_000;
    const accept = (node: NodeV2): boolean => (
      (!role.value || role.value === node.role) && (!saved || saved.has(node.id))
      && (scope.value !== 'recent' || node.lastSeen >= cutoff)
      && (scope.value !== 'observers' || node.observer)
      && (!visible || visible(node))
    );
    const started = performance.now();
    const hasQuery = activeFilters || Boolean(input.value.trim());
    const waiting = options.ready?.() === false;
    const matches = hasQuery && !waiting ? options.search(input.value, activeFilters ? accept : undefined) : [];
    if (hint.hidden !== hasQuery) hint.hidden = hasQuery;
    if (input.getAttribute('aria-expanded') !== String(matches.length > 0)) input.setAttribute('aria-expanded', String(matches.length > 0));
    const locations = duplicateLocations(matches.map(match => match.node));
    const rows = matches.map(({ node }) => [node.id, node.label,
      [roleLabel(node.role), node.observer && t('observer'), relativeTime(node.lastSeen)].filter(Boolean).join(' · '),
      locations.get(node.id)]);
    const message = !hasQuery ? '' : matches.length ? t('Results shown') + ' · ' + matches.length
      : t(waiting ? 'Loading nodes…'
        : saved?.size === 0 ? 'Open a node and tap ☆ to save it here.'
        : activeFilters ? 'No matching nodes. Try clearing a filter.' : 'No matching public labels. Try a shorter name.');
    if (status.textContent !== message) status.textContent = message;
    const signature = JSON.stringify([input.value, caption, message, rows]);
    if (signature === previousResults) {
      const active = results.querySelector<HTMLElement>('[aria-selected="true"]');
      if (active) input.setAttribute('aria-activedescendant', active.id);
      options.metrics.dataset.nodeSearchApplyMs = (performance.now() - started).toFixed(1);
      return;
    }
    const activeNode = input.value === previousQuery
      ? results.querySelector<HTMLElement>('[aria-selected="true"]')?.dataset.nodeId : undefined;
    const scroll = input.value === previousQuery ? results.scrollTop : 0;
    previousQuery = input.value; previousResults = signature;
    input.removeAttribute('aria-activedescendant');
    results.replaceChildren();
    if (hasQuery && matches.length === 0) {
      const empty = document.createElement('p');
      empty.textContent = message;
      results.append(empty);
    }
    for (const [index, { node }] of matches.entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'node-search-result';
      button.id = `${results.id}-${index}`;
      button.dataset.nodeId = node.id;
      button.dataset.role = node.role;
      button.tabIndex = -1;
      button.setAttribute('role', 'option');
      const active = node.id === activeNode;
      button.setAttribute('aria-selected', String(active));
      if (active) input.setAttribute('aria-activedescendant', button.id);
      const label = document.createElement('strong');
      label.dir = 'auto';
      const needle = input.value.trim().toLocaleLowerCase();
      const folded = node.label.toLocaleLowerCase();
      const offset = folded.indexOf(needle);
      if (needle && offset >= 0) {
        // Locale folding can expand a code point. Map the match back to the
        // original string so both the highlighted text and its offsets survive.
        let start = offset, end = offset + needle.length;
        if (folded.length !== node.label.length) {
          let original = 0, lower = 0;
          for (const char of node.label) {
            const next = lower + char.toLocaleLowerCase().length;
            if (lower <= offset && offset < next) start = original;
            original += char.length;
            if (next >= offset + needle.length) { end = original; break; }
            lower = next;
          }
        }
        const hit = document.createElement('mark');
        hit.textContent = node.label.slice(start, end);
        label.append(node.label.slice(0, start), hit, node.label.slice(end));
      } else label.textContent = node.label;
      const context = document.createElement('span');
      context.textContent = rows[index]![2]!;
      button.append(label, context);
      const location = rows[index]![3];
      if (location) {
        const position = document.createElement('span');
        position.className = 'station-position';
        position.textContent = location;
        button.append(position);
      }
      button.addEventListener('click', () => options.select(node.id));
      results.append(button);
    }
    results.scrollTop = scroll;
    options.metrics.dataset.nodeSearchApplyMs = (performance.now() - started).toFixed(1);
  };

  refreshLanguage();
  window.addEventListener(LANGUAGE_EVENT, () => {
    results.setAttribute('aria-label', t('Matching nodes'));
    render();
  });
  filters.addEventListener('change', render);
  reset.addEventListener('click', () => {
    role.value = ''; scope.value = ''; filters.open = false;
    render(); input.focus();
  });
  input.addEventListener('input', render);
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      options.dismiss();
      return;
    }
    const buttons = [...results.querySelectorAll<HTMLButtonElement>('button[role="option"]')];
    if (!buttons.length) return;
    const current = buttons.findIndex((button) => button.id === input.getAttribute('aria-activedescendant'));
    if (event.key === 'Enter') {
      event.preventDefault();
      buttons[Math.max(0, current)]?.click();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = current < 0
        ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1)
        : Math.max(0, Math.min(buttons.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)));
      buttons.forEach((button, index) => button.setAttribute('aria-selected', String(index === next)));
      input.setAttribute('aria-activedescendant', buttons[next]!.id);
      buttons[next]!.scrollIntoView({ block: 'nearest' });
    }
  });
  // A viewer may type before the initial snapshot and handlers are ready.
  if (input.value.trim() && !input.closest('[hidden]')) render();
  return render;
}
