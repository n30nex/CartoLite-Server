import { LANGUAGE_EVENT, t } from './language';
import { stationSymbol } from './stationIcons';
import './stationSymbols.css';

type Control = 'follow' | 'sound' | 'terrain';
type State = 'off' | 'active' | 'held' | 'muted' | 'resume' | 'unavailable';
const descriptions = {
  off: 'Off', active: 'On', held: 'On hold', muted: 'Muted', resume: 'Tap to Resume', unavailable: 'Unavailable',
};

// Stroke-only marks inherit the current palette. A different silhouette carries
// each state, even in monochrome Terminal themes and forced colours.
const icons = {
  follow: 'M3 9V6l3-3h3M15 3h3l3 3v3M21 15v3l-3 3h-3M9 21H6l-3-3v-3',
  sound: 'M2 10l2-2h3l5-4v16l-5-4H4l-2-2ZM7 8v8',
  terrain: 'M12 2 2 7.5v9L12 22l10-5.5v-9ZM2 7.5 12 13l10-5.5M12 13v9',
};
const details = {
  follow: { off: 'M8.5 12h7M12 8.5v7', active: 'M7.5 12 17 7l-5 10-1-4Z', held: 'M10 8v8m4-8v8' },
  sound: { muted: 'M16 10l5 5m0-5-5 5', active: 'M16 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12', resume: 'M16 8l5 4-5 4Z' },
  terrain: { off: '', active: 'M5.5 13v2l3 1.7m7 0 3-1.7v-2M8 7.5l4-2 4 2' },
};

// Shared paths are static. Keep native buttons and their accessible names intact.
export const displayMark = '<svg class="control-icon action-mark" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 6h8M17 6h4M3 17h4M13 17h8"/><circle cx="14" cy="6" r="3"/><circle cx="10" cy="17" r="3"/></svg>';

function installDockMarks(): void {
  const find = document.querySelector('#find-button svg');
  if (find) find.innerHTML = '<circle cx="10.5" cy="10.5" r="7.5"/><path d="M16 16l5 5M7 11l2-2 2 3 3-3"/>';
  const layers = document.querySelector('#layers-summary svg');
  if (layers) {
    layers.classList.add('action-mark');
    layers.innerHTML = '<path d="M3 7l9-5 9 5-9 5ZM3 12l9 5 9-5M3 17l9 5 9-5"/>';
  }
  if (document.documentElement.hasAttribute('data-terminal')) return;
  for (const role of ['repeater', 'companion', 'room_server', 'sensor'] as const) {
    const mark = document.querySelector('#legend-items .node.' + (role === 'room_server' ? 'room' : role));
    if (mark) mark.innerHTML = stationSymbol(role);
  }
}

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
  icon.setAttribute('focusable', 'false');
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
  installDockMarks();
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
