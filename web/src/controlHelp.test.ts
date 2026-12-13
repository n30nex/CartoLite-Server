// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { controlHelp, mountControlHelp } from './controlHelp';
import { mountLanguage } from './language';

afterEach(() => { document.body.replaceChildren(); localStorage.clear(); });

it('keeps keyboard focus and Escape inside an open tip, then lets the sheet close', () => {
  const sheet = document.createElement('section');
  const dismiss = vi.fn();
  sheet.addEventListener('keydown', dismiss);
  const credit = document.createElement('a');
  credit.href = '/fonts/terminal/README.txt';
  const help = controlHelp('terminal', credit);
  sheet.append(help);
  document.body.append(sheet);
  const summary = help.querySelector('summary')!;
  const escape = () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',
    { bubbles: true, cancelable: true, key: 'Escape' }));
  expect(help.open).toBe(false);
  summary.click();
  expect(help.open).toBe(true);
  credit.focus();
  expect(escape()).toBe(false);
  expect(help.open).toBe(false);
  expect(document.activeElement).toBe(summary);
  expect(dismiss).not.toHaveBeenCalled();
  expect(escape()).toBe(true);
  expect(dismiss).toHaveBeenCalledOnce();
});

it('moves only explanations and preserves live status, disabled guidance and descriptions', () => {
  document.body.innerHTML = `
    <section aria-describedby="traffic-layer-help"><p id="traffic-layer-help">Traffic info</p></section>
    <details id="terrain-options"><summary>Terrain</summary><div class="layer-group-body">
      <p class="layer-hint" id="building-status" aria-live="polite">Zoom in</p>
      <p class="layer-hint">Shading</p>
      <details class="camera-settings"><summary>Camera</summary>
        <p class="layer-hint" id="camera-status">Turn on 3D</p><p class="display-note">Scale</p>
      </details>
    </div></details>
    <div class="display-settings"><p class="display-note">Shared settings</p><p role="status">Retry</p></div>
    <button id="reset-appearance"></button><p class="layer-hint">Resets layers</p>`;
  const traffic = document.getElementById('traffic-layer-help');
  mountControlHelp('Map');
  mountControlHelp('Map');
  expect(document.querySelectorAll('.control-help')).toHaveLength(3);
  expect(document.querySelector('[data-help="traffic"] #traffic-layer-help')).toBe(traffic);
  expect(document.querySelector('[data-help="terrain"]')?.textContent).toContain('Scale');
  expect(document.querySelector('[data-help="display"]')?.textContent).toContain('Resets layers');
  expect(document.querySelector('.control-help :is([role="status"],[aria-live],#camera-status)')).toBeNull();
  expect(document.querySelectorAll('#building-status,#camera-status,[role="status"]')).toHaveLength(3);
});

it('keeps Terminal reset guidance separate and localizes open tips in place', () => {
  document.body.innerHTML = `
    <section class="display-settings"></section>
    <p class="terminal-basemap-note">Palette</p>
    <button id="reset-appearance"></button><p class="layer-hint">Resets shared settings</p>`;
  mountLanguage(document.querySelector<HTMLElement>('.display-settings')!);
  mountControlHelp('Terminal');
  const tip = document.querySelector<HTMLDetailsElement>('[data-help="display"]')!;
  expect(tip.querySelector('.terminal-basemap-note')?.textContent).toBe('Palette');
  expect(tip.textContent).toContain('Resets Terminal layers');
  expect(tip.textContent).not.toContain('Resets shared settings');
  const language = document.querySelector<HTMLSelectElement>('[data-language]')!;
  tip.open = true;
  language.value = 'fr-CA';
  language.dispatchEvent(new Event('change'));
  expect(tip.open).toBe(true);
  expect(tip.querySelector('summary')?.textContent).toBe('Conseils d’affichage');
  language.value = 'en';
  language.dispatchEvent(new Event('change'));
  expect(tip.querySelector('summary')?.textContent).toBe('Display tips');
});

it('explains schematic height in Netgraph without adding geographic map controls', () => {
  document.body.innerHTML = '<section class="display-settings"></section>';
  mountControlHelp('Netgraph');
  expect(document.querySelectorAll('.control-help')).toHaveLength(1);
  expect(document.querySelector('.control-help')?.textContent).toContain('Graph height is schematic.');
});
