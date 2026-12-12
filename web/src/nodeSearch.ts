import { relativeTime, roleLabel, type NodeSearchResult } from './nodeInspector';

export function wireNodeSearch(options: {
  input: HTMLInputElement;
  results: HTMLElement;
  metrics: HTMLElement;
  ready?: () => boolean;
  search: (query: string) => NodeSearchResult[];
  select: (nodeID: string) => void;
  dismiss: () => void;
}): () => void {
  const { input, results } = options;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  results.setAttribute('aria-label', 'Matching nodes');
  let previousQuery = '', previousResults = '';
  input.enterKeyHint = 'search';
  input.autocapitalize = 'off';
  const hint = document.createElement('p');
  hint.className = 'search-guide';
  hint.id = results.id + '-hint';
  hint.textContent = 'Type part of a public node name.';
  input.setAttribute('aria-describedby', hint.id);
  results.before(hint);

  const render = (): void => {
    const started = performance.now();
    const hasQuery = Boolean(input.value.trim());
    const waiting = options.ready?.() === false;
    const matches = hasQuery && !waiting ? options.search(input.value) : [];
    if (hint.hidden !== hasQuery) hint.hidden = hasQuery;
    if (input.getAttribute('aria-expanded') !== String(matches.length > 0)) input.setAttribute('aria-expanded', String(matches.length > 0));
    const rows = matches.map(({ node }) => [node.id, node.label, `${roleLabel(node.role)} · ${relativeTime(node.lastSeen)}`]);
    const signature = JSON.stringify([input.value, waiting, rows]);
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
    if (input.value.trim() && matches.length === 0) {
      const empty = document.createElement('p');
      empty.textContent = waiting ? 'Loading nodes…' : 'No matching public labels. Try a shorter name.';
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
      const needle = input.value.trim().toLocaleLowerCase();
      const folded = node.label.toLocaleLowerCase();
      const offset = folded.indexOf(needle);
      if (offset >= 0) {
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
      button.addEventListener('click', () => options.select(node.id));
      results.append(button);
    }
    results.scrollTop = scroll;
    options.metrics.dataset.nodeSearchApplyMs = (performance.now() - started).toFixed(1);
  };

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
