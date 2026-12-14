import { LANGUAGE_EVENT, t } from './language';

type Control = 'follow' | 'sound' | 'terrain';
type State = 'off' | 'active' | 'held' | 'muted' | 'resume' | 'unavailable';
const descriptions = {
  off: 'Off', active: 'On', held: 'On hold', muted: 'Muted', resume: 'Tap to Resume', unavailable: 'Unavailable',
};

// Stroke-only marks inherit the current palette. A different silhouette carries
// each state, even in monochrome Terminal themes and forced colours.
const icons = {
  follow: 'M3 9V5a2 2 0 0 1 2-2h4m6 0h4a2 2 0 0 1 2 2v4m0 6v4a2 2 0 0 1-2 2h-4m-6 0H5a2 2 0 0 1-2-2v-4',
  sound: 'M3 9v6h4l5 4V5L7 9H3Z',
  terrain: 'M12 2 2 7v10l10 5 10-5V7ZM2 7l10 5 10-5M12 12v10',
};
const details = {
  follow: { off: 'M8 12h8m-4-4v8', active: 'M9 7.5 16 12l-7 4.5Z', held: 'M10 8v8m4-8v8' },
  sound: { muted: 'M16 10l5 5m0-5-5 5', active: 'M16 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12', resume: 'M16 8l5 4-5 4Z' },
  terrain: { off: '', active: 'M5 12v3l4 2m6 0 4-2v-3' },
};

export function setControlState(button: HTMLElement, kind: Control, state: State): void {
  const current = button.hasAttribute('disabled') ? 'unavailable' : state;
  if (button.dataset.controlState === current) return;
  button.dataset.controlState = current;
  button.setAttribute('aria-description', t(descriptions[current]));
  const marks: Partial<Record<State, string>> = details[kind];
  const path = current === 'unavailable'
    ? 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM6 18 18 6'
    : icons[kind] + (marks[current] ?? '');
  let icon = button.querySelector<SVGSVGElement>('svg');
  if (!icon) {
    if (kind === 'follow') button.querySelector('[aria-hidden="true"]')?.remove();
    icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    button.prepend(icon);
  }
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('class', 'control-icon action-mark');
  const shape = document.createElementNS(icon.namespaceURI, 'path');
  shape.setAttribute('d', path);
  if (current === 'unavailable') shape.setAttribute('fill', 'none');
  icon.replaceChildren(shape);
}

let timer: number | undefined;

/** One replaceable confirmation. Never use a timeout for an actionable error. */
export function confirmControl(message: string): void {
  const toast = document.getElementById('control-toast');
  if (!toast || document.hidden) return;
  window.clearTimeout(timer);
  toast.textContent = t(message);
  timer = window.setTimeout(() => { toast.textContent = ''; }, 2400);
}

export function mountControlSignals(): void {
  const toast = document.createElement('div');
  toast.id = 'control-toast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  toast.setAttribute('aria-atomic', 'true');
  document.body.append(toast);
  const clear = () => { window.clearTimeout(timer); toast.textContent = ''; };
  window.addEventListener('pagehide', clear);
  window.addEventListener(LANGUAGE_EVENT, () => {
    clear();
    for (const button of document.querySelectorAll<HTMLElement>('button[data-control-state]')) {
      button.setAttribute('aria-description', t(descriptions[button.dataset.controlState as State]));
    }
  });
}
