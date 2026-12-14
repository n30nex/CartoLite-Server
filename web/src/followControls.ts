import { IGNORE_LIMIT, clearIgnored, toggleIgnored, watchIgnored } from './followIgnore';
import { controlHelp } from './controlHelp';
import { LANGUAGE_EVENT, t } from './language';
import { followEndpoints } from './liveFollow';
import { duplicateLocations, roleLabel, searchNodes } from './nodeInspector';
import type { EndpointV2, NodeV2, PacketView } from './types';

export function mountFollowIgnore(
  actions: HTMLElement, nodes: () => Iterable<NodeV2>, current: () => PacketView | undefined,
  changed: (ids: ReadonlySet<string>) => void,
): () => void {
  const open = document.createElement('button');
  open.type = 'button';
  open.id = 'follow-ignore-button';
  open.setAttribute('aria-haspopup', 'dialog');
  open.setAttribute('aria-controls', 'follow-ignore');
  actions.append(open);
  const dialog = document.createElement('dialog');
  dialog.id = 'follow-ignore';
  dialog.setAttribute('aria-labelledby', 'follow-ignore-title');
  dialog.innerHTML = `<header><strong id="follow-ignore-title"></strong><button type="button" autofocus></button></header>
    <input type="search" autocomplete="off" maxlength="80">
    <div class="ignore-list"></div><footer><output></output><button type="button"></button></footer>`;
  document.body.append(dialog);
  const close = dialog.querySelector<HTMLButtonElement>('header button')!;
  const clear = dialog.querySelector<HTMLButtonElement>('footer button')!;
  const input = dialog.querySelector('input')!;
  const note = document.createElement('p');
  const help = controlHelp('ignore', note);
  input.before(help);
  const list = dialog.querySelector<HTMLElement>('.ignore-list')!;
  let ids: ReadonlySet<string> = new Set();
  // Pin the subjects the viewer saw when they opened the picker. The next
  // live packet must never replace the row under their finger.
  let subjects: EndpointV2[] = [];

  function render(): void {
    open.textContent = t('Ignore') + (ids.size ? ' · ' + ids.size : '');
    if (!dialog.open) return;
    close.textContent = t('Done');
    clear.textContent = t('Clear list');
    clear.disabled = !ids.size;
    dialog.querySelector('strong')!.textContent = t('Ignore in Follow');
    note.textContent = t('Skip activity involving these nodes in all Follow areas. Traffic and sound stay on.');
    dialog.querySelector('output')!.value = t('Ignored nodes') + ' · ' + ids.size + '/' + IGNORE_LIMIT;
    input.placeholder = t('Search public labels');
    input.setAttribute('aria-label', input.placeholder);
    const focusID = list.contains(document.activeElement) ? (document.activeElement as HTMLButtonElement).dataset.nodeId : undefined;
    const matches = input.value.trim() ? searchNodes(nodes(), input.value, 12).map(match => match.node) : null;
    const known = new Map<string, NodeV2>();
    if (!matches && ids.size) for (const node of nodes()) if (ids.has(node.id)) known.set(node.id, node);
    const locations = duplicateLocations(matches ?? [...subjects, ...known.values()]);
    const fragment = document.createDocumentFragment();
    const seen = new Set<string>();
    const row = (id: string, label: string, role?: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      const item = document.createElement('div');
      const name = document.createElement('span');
      const station = document.createElement('bdi');
      station.textContent = label || t('Unavailable node');
      name.append(station);
      if (role) name.append(' · ' + role);
      const location = locations.get(id);
      if (location) name.append(' · ' + location);
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.nodeId = id;
      button.textContent = t(ids.has(id) ? 'Allow' : 'Ignore');
      button.setAttribute('aria-label', button.textContent + ' · ' + name.textContent);
      button.disabled = !ids.has(id) && ids.size >= IGNORE_LIMIT;
      button.addEventListener('click', () => toggleIgnored(id));
      item.append(name, button);
      fragment.append(item);
    };
    const heading = (label: string) => {
      const title = document.createElement('strong');
      title.textContent = t(label);
      fragment.append(title);
    };
    if (matches) {
      for (const node of matches) row(node.id, node.label, roleLabel(node.role));
      if (!seen.size) heading('No matching nodes');
    } else {
      if (subjects.length) heading('Current activity');
      for (const point of subjects) row(point.id, point.label);
      if ([...ids].some(id => !seen.has(id))) {
        heading('Ignored nodes');
        for (const id of ids) {
          const node = known.get(id);
          row(id, node?.label ?? '', node && roleLabel(node.role));
        }
      }
    }
    list.replaceChildren(fragment);
    // Another tab can remove or reorder entries. Never redirect Enter to a
    // different station just because it now occupies the same row.
    if (focusID) {
      const same = [...list.querySelectorAll('button')].find(button => button.dataset.nodeId === focusID);
      if (same && !same.disabled) same.focus();
      else close.focus();
    }
  }

  open.addEventListener('click', () => {
    const packet = current();
    subjects = packet ? followEndpoints(packet) : [];
    help.open = false;
    input.value = '';
    dialog.showModal();
    dialog.scrollTop = 0;
    render();
    list.scrollTop = 0;
  });
  input.addEventListener('input', render);
  clear.addEventListener('click', () => { clearIgnored(); input.focus(); });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { subjects = []; list.replaceChildren(); open.focus(); });
  const unwatch = watchIgnored(next => { ids = next; changed(ids); render(); });
  window.addEventListener(LANGUAGE_EVENT, render);
  return () => {
    unwatch();
    window.removeEventListener(LANGUAGE_EVENT, render);
    dialog.remove();
    open.remove();
  };
}
