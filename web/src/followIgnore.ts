import { browserStorage } from './browserStorage';
import { t } from './language';

export const FOLLOW_IGNORE_KEY = 'cartolite:follow-ignore:v1';
export const IGNORE_LIMIT = 128;
const valid = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128;

export function parseIgnored(raw: string | null): Set<string> {
  if (!raw || raw.length > 100000) return new Set();
  try {
    const ids: unknown = JSON.parse(raw);
    if (Array.isArray(ids)) return new Set(ids.filter(valid).slice(0, IGNORE_LIMIT));
  } catch { /* Ignore a damaged preference. */ }
  return new Set();
}

function read(): Set<string> {
  try { return parseIgnored(browserStorage().getItem(FOLLOW_IGNORE_KEY)); }
  catch { return new Set(); }
}

let ignored = read();
let ephemeral = false;
const listeners = new Set<(ids: ReadonlySet<string>) => void>();

function updateButton(button: HTMLButtonElement, id: string): void {
  const active = ignored.has(id);
  button.title = t(active ? 'Allow in Follow' : 'Ignore in Follow');
  button.setAttribute('aria-pressed', String(active));
  const name = button.closest('.node-inspector')?.querySelector('header strong')?.textContent;
  if (name) button.setAttribute('aria-label', button.title + ' · ' + name);
  button.disabled = !active && ignored.size >= IGNORE_LIMIT;
}

function publish(next: Set<string>): void {
  ignored = next;
  document.querySelectorAll<HTMLButtonElement>('.node-follow-ignore').forEach(button => {
    const id = button.closest<HTMLElement>('.node-inspector')?.dataset.nodeId;
    if (id) updateButton(button, id);
  });
  listeners.forEach(listener => listener(ignored));
}

function save(next: Set<string>): void {
  try {
    const store = browserStorage();
    if (next.size) store.setItem(FOLLOW_IGNORE_KEY, JSON.stringify([...next]));
    else store.removeItem(FOLLOW_IGNORE_KEY);
    ephemeral = false;
  } catch { ephemeral = true; }
  publish(next);
}

export function toggleIgnored(id: string): void {
  if (!valid(id)) return;
  const next = new Set(ignored);
  if (!next.delete(id)) {
    if (next.size >= IGNORE_LIMIT) return;
    next.add(id);
  }
  save(next);
}

export function clearIgnored(): void { save(new Set()); }

export function watchIgnored(listener: (ids: ReadonlySet<string>) => void): () => void {
  const storage = (event: StorageEvent) => {
    if (event.key === FOLLOW_IGNORE_KEY || event.key === null) publish(read());
  };
  const restore = (event: PageTransitionEvent) => { if (event.persisted && !ephemeral) publish(read()); };
  window.addEventListener('storage', storage);
  window.addEventListener('pageshow', restore);
  listeners.add(listener);
  listener(ignored);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', storage);
    window.removeEventListener('pageshow', restore);
  };
}

export function ignoreNodeButton(owner: Document, id: string, label: string): HTMLButtonElement {
  const button = owner.createElement('button');
  button.className = 'node-follow-ignore';
  button.innerHTML = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="7"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4 4l16 16"/></svg>';
  button.type = 'button';
  updateButton(button, id);
  button.setAttribute('aria-label', button.title + ' · ' + label);
  button.addEventListener('click', () => toggleIgnored(id));
  return button;
}
