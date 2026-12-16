/** Selection contains only the already-public node ID, never packet identifiers. */
export function requestedNode(): string | null {
  const value = new URL(location.href).searchParams.get('node');
  return value && value.length <= 128 && !/[\u0000-\u001f]/.test(value) ? value : null;
}
export function rememberNode(id: string | null): void {
  const dialog = document.querySelector<HTMLDialogElement>('#repeater-dialog[open]');
  if (dialog && dialog.dataset.nodeId !== id) dialog.close();
  const url = new URL(location.href);
  if (id) url.searchParams.set('node', id); else url.searchParams.delete('node');
  history.replaceState(history.state, '', url);
  for (const link of document.querySelectorAll<HTMLAnchorElement>('.dock-views a')) {
    const target = new URL(link.href);
    if (target.origin !== location.origin || !['/', '/netgraph/', '/terminal/'].includes(target.pathname)) continue;
    if (id) target.searchParams.set('node', id); else target.searchParams.delete('node');
    link.href = target.pathname + target.search;
  }
}
export function replaceInspector(host: HTMLElement, content: HTMLElement): void {
  const active = document.activeElement instanceof HTMLElement && host.contains(document.activeElement) ? document.activeElement : null;
  const id = active?.closest<HTMLButtonElement>('button')?.dataset.nodeId;
  const route = active?.closest<HTMLButtonElement>('button')?.dataset.routeId;
  // Duplicate neighbour names are normal. Keep focus on the same action by
  // public ID, not a translated button name or its position in the list.
  const connection = active?.dataset.connectionTo;
  const summary = active?.matches('.inspector-window-note > summary, .scope-inspector > summary')
    ? active.parentElement?.className : undefined;
  const previous = host.firstElementChild as HTMLElement | null;
  if (previous?.dataset.nodeId && previous.dataset.nodeId === content.dataset.nodeId) {
    const totals = content.querySelector<HTMLDetailsElement>('details.inspector-window-note');
    if (totals && previous.querySelector('details.inspector-window-note[open]')) totals.open = true;
  }
  const label = active?.getAttribute('aria-label');
  host.replaceChildren(content);
  if (!active) return;
  const target = id ? [...host.querySelectorAll<HTMLButtonElement>('button[data-node-id]')].find(button => button.dataset.nodeId === id)
    : route ? [...host.querySelectorAll<HTMLButtonElement>('button[data-route-id]')].find(button => button.dataset.routeId === route)
    : connection ? [...host.querySelectorAll<HTMLButtonElement>('button[data-connection-to]')].find(button => button.dataset.connectionTo === connection)
    : summary ? [...host.querySelectorAll<HTMLElement>('details > summary')].find(element => element.parentElement?.className === summary)
    : [...host.querySelectorAll<HTMLElement>('[aria-label]')].find(element => element.getAttribute('aria-label') === label);
  (target ?? host.querySelector<HTMLElement>('.node-inspector-close') ?? host.querySelector<HTMLElement>('button'))?.focus({preventScroll:true});
}
