import { BASEMAP_COLORS } from './basemapColors';
import { lineDash, packetPalette, ROUTE_PRESETS, SCENE_BACKGROUND, type DisplayPreferences } from './displayPreferences';
import { TERMINAL_PAGE, type BasemapStyle } from './preferences';
import './visualPicker.css';

type Stroke = Pick<DisplayPreferences, 'width' | 'pattern' | 'opacity' | 'glow' | 'packetSize' | 'trailLength' | 'residueSeconds'>;
type Field = 'basemap' | 'palette' | 'effects' | 'preset';

// Only fixed geometry, built-in colours and validated numeric preferences go into SVG.
// No map tiles, live topology, animation clock, or audio context belong to a sample.
function frame(content: string, width = 96, height = 34): string {
  return `<svg aria-hidden="true" focusable="false" viewBox="0 0 ${width} ${height}" fill="none" stroke-linecap="round" stroke-linejoin="round">${content}</svg>`;
}

function sceneSample(style: BasemapStyle, graph: boolean): string {
  const c = BASEMAP_COLORS[style];
  const { Advert, ACK } = packetPalette(style !== 'dark');
  const background = graph
    ? `<rect width="96" height="34" fill="${SCENE_BACKGROUND[style]}"/>
       <path d="M0 9H96M0 25H96M16 0V34M32 0V34M48 0V34M64 0V34M80 0V34" stroke="${ACK}" opacity=".13"/>
       <g fill="${Advert}" opacity=".18"><circle cx="31" cy="19" r="16"/><circle cx="69" cy="14" r="12"/></g>`
    : `<rect width="96" height="34" fill="${c['#0b151b']}"/>
       <path d="M0 0H56L34 7 14 24H0Z" fill="${c['#142720']}"/>
       <path d="M26 35Q41 25 58 25T74 15L97 1V35Z" fill="${c['#071f2b']}" stroke="${c['#245061']}"/>
       <path d="M0 12L22 16 38 6 55 7 66 16 92 0M12 35L23 16 18 0M40 35L46 20 38 6 41 0M54 0L48 17 73 33" stroke="${c['#4b626c']}"/>`;
  return frame(`${background}<path d="M22 17L41 24 64 10 75 16M22 17L31 9 41 24" stroke="${Advert}" stroke-width="1.3"/>
    <g fill="${ACK}"><circle cx="31" cy="9" r="2"/><circle cx="75" cy="16" r="2"/></g>
    <g fill="${Advert}"><circle cx="22" cy="17" r="2.5"/><circle cx="41" cy="24" r="3"/><circle cx="64" cy="10" r="2.5"/></g>`);
}

function strokeSample(s: Stroke, effects: DisplayPreferences['effects'], large = false): string {
  const w = large ? 260 : 96;
  const x = Math.round(w * .71);
  const trail = s.trailLength * (large ? 39 : 13);
  const strength = effects === 'spectacle' ? 1 : effects === 'calm' ? .35 : 0;
  const dash = lineDash(s.width, s.pattern);
  const halo = s.glow * strength;
  const route = `d="M7 17H${w - 7}" ${dash.length ? `stroke-dasharray="${dash.join(' ')}"` : ''}`;
  const tail = Array.from({length: 6}, (_, i) =>
    `<path d="M${x - trail * (6-i) / 6} 17H${x}" opacity=".18" stroke-width="${1 + i * .44}"/>`).join('');
  return frame(`<g stroke="currentColor">
    ${halo ? `<path ${route} opacity="${halo * .24}" stroke-width="${s.width + 7}"/><path ${route} opacity="${halo * .55}" stroke-width="${s.width + 3}"/>` : ''}
    <path ${route} stroke-width="${s.width}" opacity="${s.opacity}"/>
    <circle cx="7" cy="17" r="3" fill="var(--sample-scene)"/><circle cx="${w - 7}" cy="17" r="3" fill="var(--sample-scene)"/>
    ${strength ? `<g opacity="${strength}">${tail}<circle cx="${x}" cy="17" r="9" opacity=".65"/>
    <circle cx="${x}" cy="17" r="14" opacity=".26"/></g>` : ''}
    <circle cx="${x}" cy="17" r="${s.packetSize * 3.6}" fill="currentColor"/>
    <circle cx="${x}" cy="17" r="${s.packetSize * 1.55}" stroke="none" fill="var(--sample-scene)"/>
    ${large ? `<path d="M7 29h${s.residueSeconds * 3}" opacity="${s.residueSeconds ? .5 : 0}" stroke-width="2"/>` : ''}
  </g>`, w);
}

const layerArt: Record<string, string> = {
  routes: '<path d="M3 20L14 7 24 17 33 5M14 7L33 5" stroke="var(--kind-advert)" stroke-width="1.7"/>',
  'live-packets': '<path d="M3 21L23 9" stroke="var(--kind-text)" stroke-width="2"/><circle cx="23" cy="9" r="7" stroke="var(--kind-text)"/><circle cx="23" cy="9" r="3" fill="var(--kind-text)"/>',
  heatmap: '<circle cx="16" cy="12" r="12" fill="var(--kind-control)" opacity=".45"/><circle cx="16" cy="12" r="8" fill="var(--kind-text)" opacity=".75"/><circle cx="16" cy="12" r="4" fill="var(--kind-trace)"/>',
  clusters: '<circle cx="14" cy="12" r="10" fill="var(--kind-control)"/><circle cx="29" cy="8" r="5" fill="var(--kind-ack)"/><path d="M11 9L14 7V17M17 7V17" stroke="var(--tile-land)" stroke-width="1.6"/>',
  'node-labels': '<circle cx="6" cy="16" r="3" fill="var(--kind-advert)"/><rect x="10" y="4" width="23" height="11" rx="3" fill="var(--tile-ink)"/><path d="M14 8H27M14 11H21" stroke="var(--tile-land)" stroke-width="1.5"/>',
  'map-labels': '<path d="M7 16L11 6 15 16M9 13H13M25 11Q18 9 18 14T25 14V9" stroke="var(--tile-ink)" stroke-width="2"/>',
  roads: '<path d="M-1 8L11 18 28 2 37 5M6 0L18 11 27 25M6 24L11 18M23 0L37 15" stroke="var(--tile-ink)" stroke-width="1.5"/>',
  regions: '<path d="M0 4L14 2 21 15 15 24H0" fill="var(--kind-advert)" opacity=".42"/><path d="M14 2L36 4V24H15L21 15Z" fill="var(--kind-control)" opacity=".5"/><path d="M14 2L21 15 15 24" stroke="var(--tile-ink)"/>',
  hillshade: '<path d="M-1 21Q7 -4 23 2T37 18M4 24Q7 4 21 6T32 24M9 24Q11 9 20 10T27 24M15 24Q17 7 22 24" stroke="var(--tile-ink)" stroke-width="1.4"/>',
  terrain: '<path d="M1 21L12 7 17 12 23 2 35 21Z" fill="var(--tile-road)" stroke="var(--tile-ink)"/><path d="M23 2L26 21H13Z" fill="var(--tile-ink)"/>',
  buildings: '<path d="M4 18V9L11 6 18 9V18L11 21ZM18 18V5L25 2 32 5V18L25 21Z" fill="var(--tile-road)" stroke="var(--tile-ink)"/><path d="M4 9L11 12 18 9M11 12V21M18 5L25 8 32 5M25 8V21" stroke="var(--tile-ink)"/>',
};

function layerSamples(panel: HTMLElement): void {
  for (const button of panel.querySelectorAll<HTMLButtonElement>('.layer-toggles button')) {
    const art = layerArt[button.id.replace(/-button$/, '')];
    if (!art) continue;
    const sample = document.createElement('i');
    sample.className = 'layer-sample';
    sample.setAttribute('aria-hidden', 'true');
    sample.innerHTML = frame(`<path d="M-1 18L10 21 23 12 37 16V25H-1" fill="var(--tile-water)"/>${art}`, 36, 24);
    button.querySelector('.control-icon')?.remove();
    button.prepend(sample);
  }
}

function addChoices(select: HTMLSelectElement, key: Field, label: string, graph: boolean) {
  const grid = document.createElement('div');
  grid.className = 'sample-grid';
  grid.dataset.samples = key;
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', label);
  const choices = Array.from(select.options).filter(option => option.value !== 'custom').map(option => {
    const button = document.createElement('button');
    button.className = 'sample-tile';
    button.type = 'button';
    button.dataset.choice = option.value;
    const image = document.createElement('i');
    image.setAttribute('aria-hidden', 'true');
    image.className = key === 'palette' ? 'colour-strip' : 'scene-strip';
    if (key === 'palette') image.dataset.tone = option.value;
    if (key === 'basemap') image.innerHTML = sceneSample(option.value as BasemapStyle, graph);
    if (key === 'preset') image.innerHTML = strokeSample(ROUTE_PRESETS[option.value as keyof typeof ROUTE_PRESETS], 'spectacle');
    if (key === 'basemap') image.firstElementChild!.setAttribute('preserveAspectRatio', 'xMidYMid slice');
    const name = document.createElement('span');
    name.textContent = option.textContent;
    button.append(image, name);
    button.addEventListener('click', () => {
      if (select.disabled || option.disabled || select.value === option.value) return;
      select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    grid.append(button);
    return { button, option, image };
  });
  grid.addEventListener('keydown', event => {
    const index = choices.findIndex(entry => entry.button === event.target);
    const cols = key === 'palette' ? 4 : 3;
    const offset: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols };
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : index + (offset[event.key] ?? 0);
    if (index < 0 || (!(event.key in offset) && !['Home', 'End'].includes(event.key))) return;
    event.preventDefault();
    event.stopPropagation();
    choices[next]?.button.focus();
  });
  select.closest('label')!.after(grid);
  let lastStroke = '';
  return (settings: Readonly<DisplayPreferences>): void => {
    const stroke = key === 'effects' ? [settings.pattern, settings.width, settings.opacity, settings.glow, settings.packetSize, settings.trailLength].join('/') : '';
    const active = choices.findIndex(({ option }) => option.value === settings[key]);
    choices.forEach(({ button, option, image }, index) => {
      button.disabled = select.disabled || option.disabled;
      button.tabIndex = index === Math.max(0, active) ? 0 : -1;
      button.setAttribute('aria-pressed', String(index === active));
      if (stroke !== lastStroke) image.innerHTML = strokeSample(settings, option.value as DisplayPreferences['effects']);
    });
    lastStroke = stroke;
  };
}

export function mountVisualPicker(parent: HTMLElement, section: HTMLElement, surface: 'map' | 'netgraph') {
  const graph = surface === 'netgraph';
  const panel = !graph ? parent.closest<HTMLElement>('#layers-panel') : null;
  if (panel) layerSamples(panel);
  const groups: [Field, string][] = [
    ['basemap', graph ? 'Scene styles' : 'Map styles'], ['palette', 'Interface colours'],
    ['effects', 'Packet effects'], ['preset', 'Route presets'],
  ];
  const syncs = groups.flatMap(([key, label]) => {
    if (TERMINAL_PAGE && key === 'basemap') return [];
    const select = parent.querySelector<HTMLSelectElement>(key === 'basemap' && !graph ? '#basemap-style' : `select[data-display="${key}"]`);
    return select ? [addChoices(select, key, label, graph)] : [];
  });
  let lastSample = '';
  const preview = section.querySelector<HTMLElement>('.route-preview')!;
  preview.setAttribute('role', 'img');
  const advanced = document.createElement('div');
  advanced.className = 'advanced-sample';
  advanced.setAttribute('aria-hidden', 'true');
  section.querySelector('.display-advanced summary')!.after(advanced);
  return (settings: Readonly<DisplayPreferences>): void => {
    if (panel) {
      const colors = BASEMAP_COLORS[settings.basemap];
      for (const [name, id] of Object.entries({ land: '#0b151b', water: '#071f2b', ink: '#c1d0d6', road: '#4b626c' })) {
        panel.style.setProperty('--tile-' + name, colors[id]!);
      }
    }
    for (const sync of syncs) sync(settings);
    const sample = strokeSample(settings, settings.effects, true);
    if (sample !== lastSample) {
      preview.innerHTML = advanced.innerHTML = sample;
      lastSample = sample;
    }
  };
}
