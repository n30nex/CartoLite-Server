import { DISPLAY_EVENT, displayPreferences, setBatterySaver } from './displayPreferences';
import { requestScreenAwake, releaseScreenAwake } from './screenAwake';

// Session controls are deliberately independent of saved graphics preferences.
export function mountViewingModes(parent: HTMLElement): void {
  const root = document.documentElement;
  const modes = document.createElement('details');
  modes.className = 'viewing-modes';
  modes.innerHTML = `<summary>Viewing modes</summary>
    <label><input type="checkbox" id="wall-mode"> Wall display</label>
    <label><input type="checkbox" id="battery-mode"> Battery saver</label>`;
  parent.append(modes);
  const wall = modes.querySelector<HTMLInputElement>('#wall-mode')!;
  const saver = modes.querySelector<HTMLInputElement>('#battery-mode')!;
  const session = new AbortController();
  const events = { signal: session.signal, passive: true, capture: true };
  let timer = 0;
  let lastInput = 0;
  function hide(): void {
    timer = 0;
    const remaining = lastInput + 5000 - performance.now();
    if (remaining > 0) { timer = window.setTimeout(hide, remaining); return; }
    if (document.hidden || !wall.checked || document.querySelector('dialog[open], .controls :focus-visible, #find-control :focus-visible, #find-button[aria-expanded=true], .controls button[aria-expanded=true]:not([hidden]), #layers-panel:not([hidden]), #display-panel:not([hidden])')) return;
    root.dataset.wallIdle = 'true';
  }
  function reveal(): void {
    if (root.dataset.wallIdle) delete root.dataset.wallIdle;
    if (!wall.checked || document.hidden) return;
    lastInput = performance.now();
    if (!timer) timer = window.setTimeout(hide, 5000);
  }
  function change(): void {
    if (saver.checked) {
      root.dataset.batterySaver = 'true';
      releaseScreenAwake();
    } else {
      delete root.dataset.batterySaver;
      void requestScreenAwake();
    }
    setBatterySaver(saver.checked);
    sessionCleanup();
    if (wall.checked) {
      root.dataset.wallDisplay = 'true';
      for (const name of ['pointermove','pointerdown','wheel','focusin','visibilitychange']) document.addEventListener(name, reveal, events);
      document.addEventListener('keydown', key, events);
      reveal();
    }
  }
  function key(event: KeyboardEvent): void {
    if (event.key === 'Escape' && event.target instanceof Element && event.target.closest('dialog[open], .control-help[open]')) return;
    if (event.key === 'Escape') { wall.checked = false; change(); }
    else reveal();
  }
  function sessionCleanup(): void {
    clearTimeout(timer); timer = 0;
    for (const name of ['pointermove','pointerdown','wheel','focusin','visibilitychange']) document.removeEventListener(name, reveal, true);
    document.removeEventListener('keydown', key, true);
    delete root.dataset.wallIdle;
    delete root.dataset.wallDisplay;
  }
  wall.addEventListener('change', change);
  saver.addEventListener('change', change);
  const sync = (): void => {
    for (const field of parent.querySelectorAll<HTMLSelectElement>('[data-display="quality"],[data-display="effects"]')) {
      field.disabled = saver.checked;
      field.value = String(displayPreferences()[field.dataset.display as 'quality' | 'effects']);
    }
  };
  window.addEventListener(DISPLAY_EVENT, sync, { signal: session.signal });
  window.addEventListener('pagehide', event => {
    if (!event.persisted) { sessionCleanup(); session.abort(); }
  });
}
