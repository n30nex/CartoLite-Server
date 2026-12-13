import { t } from './language';
import { browserStorage } from './browserStorage';

const key = 'cartolite:favourites:v1';
const max = 64;
const valid = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128;
let temporary: Set<string> | undefined;

export function favourites(): Set<string> {
  if (temporary) return new Set(temporary);
  try {
    const ids: unknown = JSON.parse(browserStorage().getItem(key) ?? '[]');
    if (Array.isArray(ids)) return new Set(ids.slice(0, max).filter(valid));
  } catch { /* Invalid or blocked storage. */ }
  return new Set();
}

export function toggleFavourite(id: string): 'saved' | 'removed' | 'limit' {
  const ids = favourites();
  const removed = ids.delete(id);
  if (!removed && (ids.size >= max || !valid(id))) return 'limit';
  if (!removed) ids.add(id);
  try {
    browserStorage().setItem(key, JSON.stringify([...ids]));
    temporary = undefined;
  } catch { temporary = ids; }
  return removed ? 'removed' : 'saved';
}

export function favouriteButton(doc: Document, id: string): HTMLButtonElement {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'node-star';
  button.setAttribute('aria-label', t('Favourite on this device'));
  const sync = (): void => {
    const active = favourites().has(id);
    button.setAttribute('aria-pressed', String(active));
    button.textContent = active ? '★' : '☆';
    button.title = t(active ? 'Remove from favourites' : 'Add to favourites');
  };
  sync();
  button.addEventListener('click', () => {
    if (toggleFavourite(id) === 'limit') {
      const warning = doc.createElement('span');
      warning.setAttribute('role', 'status');
      warning.textContent = t('64 favourites saved. Remove one to add another.');
      const header = button.closest('header');
      if (header && !header.nextElementSibling?.matches('[role=status]')) header.after(warning);
    } else sync();
  });
  return button;
}
