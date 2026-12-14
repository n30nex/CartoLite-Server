import { shade, TERMINAL_FONTS, TERMINAL_PRESETS, terminalPreset, type TerminalPreset, type TerminalProfile } from './terminalProfile';

// A fixed illustrative river crossing. Only form controls update the drawing.
// It never samples map tiles, listens to events from the broker or runs a clock.
const artwork = `<svg viewBox="0 0 288 86" width="288" height="86" aria-hidden="true" focusable="false">
  <defs>
    <pattern id="terminal-sample-grid" width="6" height="12" viewBox="0 0 6 12" preserveAspectRatio="none" patternUnits="userSpaceOnUse">
      <rect class="terminal-pixel" width="100%" height="100%" fill="white"/>
      <path class="terminal-dots" fill="white" d="M1 1h1.6v1.8H1z M4 1h1.6v1.8H4z M1 4h1.6v1.8H1z M4 4h1.6v1.8H4z M1 7h1.6v1.8H1z M4 7h1.6v1.8H4z M1 10h1.6v1.8H1z M4 10h1.6v1.8H4z"/>
      <text class="terminal-ascii" x="0" y="10" fill="white">#</text>
    </pattern>
    <mask id="terminal-sample-mask"><rect width="288" height="86" fill="url(#terminal-sample-grid)"/></mask>
  </defs>
  <g mask="url(#terminal-sample-mask)">
    <path fill="var(--sample-vegetation)" d="M0 0H68L54 24H43L22 51H0Z M186 86L202 58L235 53L244 32L288 35V86Z"/>
    <path fill="var(--sample-urban)" d="M0 60L29 40L91 48L84 83L64 86H0Z M208 0H288V24L234 43L200 33Z"/>
    <path fill="var(--sample-water)" stroke="var(--sample-shore)" stroke-width="3" d="M129 -4L148 16L144 32L108 53L101 90H133L126 67L172 45L184 20L166 -4Z"/>
    <path fill="none" stroke="var(--sample-roads)" stroke-width="4" d="M6 86L80 34L94 37L138 13L180 20L210 0 M255 86L230 23L288 0"/>
    <path fill="var(--sample-buildings)" d="M10 67h16v8H10z M59 54h11v19H59z M242 12h24v10h-24z"/>
  </g>
  <g font-family="var(--sample-font)" font-size="var(--sample-size)" font-weight="var(--sample-weight)" stroke="var(--sample-background)" stroke-width="3" paint-order="stroke">
    <text x="43" y="23" fill="var(--sample-places)">BAY</text>
    <text x="40" y="65" fill="var(--sample-repeater)">R</text>
    <text x="216" y="35" fill="var(--sample-companion)">C</text>
    <text x="176" y="76" fill="var(--sample-labels)">BBS</text>
  </g>
  <path d="M62 54L208 30" stroke="var(--sample-text)" stroke-width="1.3"/>
  <g class="terminal-sample-packet" transform="translate(156 38) rotate(-9)" fill="var(--sample-core)">
    <path d="M-57 0H0" stroke="var(--sample-text)" stroke-width="3" stroke-linecap="round"/>
    <g class="terminal-signal"><circle cx="0" cy="0" r="3.5"/><circle r="10" stroke="var(--sample-text)" fill="none"/></g>
    <text class="terminal-character" font-family="var(--sample-font)" font-size="16" text-anchor="middle" y="5">*</text>
  </g>
  <g transform="translate(8 7)"><rect width="26" height="18" rx="1" fill="var(--sample-panel)" stroke="var(--sample-border)"/>
    <text x="13" y="13" text-anchor="middle" font-family="var(--sample-ui)" font-size="var(--sample-ui-size)" fill="var(--sample-ink)">Aa</text>
  </g>
</svg>`;

function presetChip(id: TerminalPreset) {
  const c = terminalPreset(id).colours;
  return `<button type="button" class="sample-tile" data-phosphor="${id}">
    <svg viewBox="0 0 84 26" width="84" height="26" aria-hidden="true" focusable="false">
      <rect width="84" height="26" fill="${c.background}"/>
      <path d="M0 3h13v6h13v10h14v7H0z" fill="${c.vegetation}"/>
      <path d="M43 0h24l-7 9-17 9v8H33v-9l14-8z" fill="${c.water}"/>
      <path d="M16 18L69 8" stroke="${c.text}" stroke-width="1.7"/>
      <circle cx="16" cy="18" r="3" fill="${c.advert}"/><circle cx="69" cy="8" r="3" fill="${c.ack}"/>
      <circle cx="48" cy="12" r="2" fill="${c.core}"/>
    </svg><span>${TERMINAL_PRESETS[id].label}</span>
  </button>`;
}

export function terminalPreviewMarkup() {
  return `<div class="terminal-preview" role="img" aria-label="Silent Terminal preview">${artwork}</div>
    <div class="sample-grid terminal-presets" role="group" aria-label="Terminal presets">
      ${(Object.keys(TERMINAL_PRESETS) as TerminalPreset[]).map(presetChip).join('')}
    </div>`;
}

export function updateTerminalPreview(settings: HTMLElement, profile: TerminalProfile) {
  const preview = settings.querySelector<HTMLElement>('.terminal-preview')!;
  const { colours, glyphs, size, traffic } = profile;
  preview.dataset.drawing = glyphs;
  preview.dataset.signal = traffic;
  preview.querySelector('.terminal-character')!.textContent = glyphs === 'ascii' ? '*' : '⣾';
  const pattern = preview.querySelector('pattern')!;
  const width = size * .6, height = size * 1.15;
  pattern.setAttribute('width', String(width));
  pattern.setAttribute('height', String(height));
  const set = (key: string, value: string) => preview.style.setProperty('--sample-' + key, value);
  for (const key of ['background','core','panel','ink','border','repeater','companion','text','labels'] as const) set(key, colours[key]);
  for (const key of ['water','shore','urban','vegetation','roads','buildings'] as const) set(key, shade(colours[key], profile.mapBrightness));
  set('places', shade(colours.places, profile.labelBrightness));
  set('font', TERMINAL_FONTS[profile.font].family);
  set('ui', TERMINAL_FONTS[profile.uiFont].family);
  set('size', profile.fontSize + 'px');
  set('ui-size', 11 * profile.uiScale + 'px');
  set('weight', String(profile.weight));
  set('glow', 3 * profile.liveGlow + 'px');
  const preset = terminalPreset(profile.palette);
  const custom = Object.entries(preset).some(([key,value]) => key !== 'colours' && profile[key as keyof TerminalProfile] !== value)
    || Object.entries(preset.colours).some(([key,value]) => colours[key as keyof typeof colours] !== value);
  settings.querySelector<HTMLElement>('.terminal-custom')!.hidden = !custom;
  for (const button of settings.querySelectorAll<HTMLButtonElement>('[data-phosphor]')) {
    button.setAttribute('aria-pressed', String(!custom && button.dataset.phosphor === profile.palette));
  }
}
