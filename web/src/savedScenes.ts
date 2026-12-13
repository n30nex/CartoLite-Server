import { browserStorage } from './browserStorage';
import { isSavedRouteWindow, UI_STORAGE_KEY, type SavedView, type SavedRouteWindow } from './preferences';

const key = UI_STORAGE_KEY + ':views';
const max = 8;
export interface Scene extends SavedView {
  name: string;
  pitch: number;
  bearing: number;
  routeWindow: SavedRouteWindow;
  layers: Record<string, boolean>;
}
function valid(view: Scene): boolean {
  const inRange = (value: number, min: number, max: number) => Number.isFinite(value) && value >= min && value <= max;
  return !!view && typeof view.name === 'string' && view.name.trim().length > 0 && view.name.length <= 36
    && Array.isArray(view.center) && view.center.length === 2 && inRange(view.center[0], -180, 180)
    && inRange(view.center[1], -85.051129, 85.051129) && inRange(view.zoom, 0, 18)
    && inRange(view.bearing, -180, 180) && inRange(view.pitch, 0, 65)
    && isSavedRouteWindow(view.routeWindow) && !!view.layers && typeof view.layers === 'object'
    && Object.values(view.layers).every(v => typeof v === 'boolean');
}

export function loadScenes(storage: Pick<Storage, 'getItem'>): Scene[] {
  try {
    const value = JSON.parse(storage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.slice(0, max).filter(valid) : [];
  } catch { return []; }
}

export function mountScenes(parent: HTMLElement, capture: () => Omit<Scene, 'name'>, recall: (scene: Scene) => void): void {
  if (parent.querySelector('.scene-bookmarks')) return;
  const root = document.createElement('details');
  root.className = 'scene-bookmarks';
  root.innerHTML = `<summary>Saved views</summary><p>Save this camera, layer selection and link window on this device.</p>
    <div><input aria-label="View name" placeholder="View name" maxlength="36" autocomplete="off"><button type="button">Save</button></div>
    <p role="status"></p><section aria-label="Saved views"></section>`;
  parent.prepend(root);
  const field = root.querySelector('input')!;
  const save = root.querySelector('button')!;
  const message = root.querySelector<HTMLElement>('[role=status]')!;
  const list = root.querySelector('section')!;
  const storage = browserStorage();
  let scenes = loadScenes(storage);
  const persist = (next: Scene[], status: string) => {
    scenes = next;
    try {
      storage.setItem(key, JSON.stringify(scenes));
      message.textContent = status;
    } catch { message.textContent = 'Storage unavailable. Changes last for this tab only.'; }
    render();
  };
  function render(): void {
    list.replaceChildren();
    for (const scene of scenes) {
      const row = document.createElement('div');
      const open = document.createElement('button');
      const remove = document.createElement('button');
      open.type = remove.type = 'button';
      open.textContent = scene.name;
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove ' + scene.name);
      open.addEventListener('click', () => {
        if (!root.isConnected) return;
        recall(scene);
        message.textContent = 'Restored ' + scene.name;
      });
      remove.addEventListener('click', () => {
        persist(scenes.filter(item => item !== scene), 'Removed ' + scene.name);
        field.focus();
      });
      row.append(open, remove); list.append(row);
    }
  }
  save.addEventListener('click', () => {
    const name = field.value.trim();
    if (!name) { field.focus(); message.textContent = 'Enter a view name.'; return; }
    if (scenes.some(s => s.name === name)) { message.textContent = 'Choose a different name.'; return; }
    if (scenes.length >= max) { message.textContent = 'Remove a view to save another.'; return; }
    const view = { name, ...capture() };
    if (!valid(view)) { message.textContent = 'Return to the map before saving.'; return; }
    persist([...scenes, view], 'Saved ' + name);
    field.value = '';
  });
  field.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); save.click(); }
  });
  render();
}
