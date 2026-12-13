import './controlHelp.css';
import { setCopy } from './language';
import type { CartoView } from './viewNavigation';

const titles = {
  traffic: 'Traffic & quick views',
  terrain: 'Reading terrain',
  display: 'Display tips',
  camera: 'Camera gestures',
  terminal: 'Terminal tips',
  ignore: 'How Ignore works',
};

/** Keep tips inside the active sheet. Native disclosure semantics handle touch,
 * keyboard activation and the expanded state without opening a second panel. */
export function controlHelp(topic: keyof typeof titles, ...notes: HTMLElement[]): HTMLDetailsElement {
  const details = document.createElement('details');
  details.className = 'control-help';
  details.dataset.help = topic;
  details.setAttribute('name', 'cartolite-control-help');
  const summary = document.createElement('summary');
  setCopy(summary, titles[topic]);
  details.append(summary, ...notes);
  // Touch and WebKit do not always focus the summary after activation.
  summary.addEventListener('click', () => summary.focus({ preventScroll: true }));
  details.addEventListener('toggle', () => {
    if (details.open && summary === document.activeElement) details.scrollIntoView?.({ block: 'nearest' });
  });
  details.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !details.open || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    details.open = false;
    summary.focus();
  });
  return details;
}

function tip(text: string): HTMLParagraphElement {
  const note = document.createElement('p');
  setCopy(note, text);
  return note;
}

export function mountControlHelp(view: CartoView): void {
  const settings = document.querySelector<HTMLElement>('.display-settings');
  if (!settings || settings.querySelector('.control-help')) return;
  const display = controlHelp('display');
  const shared = settings.querySelector('.display-note');
  if (shared) display.append(shared);
  if (view === 'Netgraph') {
    display.append(tip('Drag a region label to move its whole bubble.'),
      tip('Distance uses reported node positions. Graph height is schematic. Moving packets show the observed direction.'));
  } else {
    const traffic = document.getElementById('traffic-layer-help');
    if (traffic) {
      const help = controlHelp('traffic');
      traffic.before(help);
      help.append(traffic, tip('Quick views change layers without moving the camera or changing sound.'));
    }

    // Leave live building status and the disabled-camera reason next to their controls.
    const terrain = document.querySelector('#terrain-options .layer-group-body > .layer-hint:not([id])');
    if (terrain) {
      const help = controlHelp('terrain');
      terrain.before(help);
      help.append(terrain);
      const scale = document.querySelector('.camera-settings > .display-note');
      if (scale) help.append(scale);
    }

    if (view === 'Terminal') {
      const palette = document.querySelector('.terminal-basemap-note');
      if (palette) display.append(palette);
    }
    display.append(tip('Saved views keep your camera, layers and link window on this device.'));
    const reset = document.querySelector('#reset-appearance + .layer-hint');
    if (reset) {
      if (view === 'Terminal') setCopy(reset, 'Resets Terminal layers and display. Map, Netgraph and sound settings stay unchanged.');
      display.append(reset);
    }
  }
  display.append(tip('Wall display hides the dock after 5 seconds. Move or tap to reveal it. Escape exits.'),
    tip('Battery saver uses economy graphics and lets the browser sleep. Your saved style stays intact.'));
  settings.append(display);
}
