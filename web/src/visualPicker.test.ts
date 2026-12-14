import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountDisplayControls } from './displayControls';
import { DEFAULT_DISPLAY, DISPLAY_STORAGE_KEY, ROUTE_PRESETS, displayPreferences, updateDisplay } from './displayPreferences';

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn() }));
  document.body.innerHTML = '<section id="panel"></section>';
  mountDisplayControls(document.getElementById('panel')!, 'netgraph');
  updateDisplay(DEFAULT_DISPLAY);
});
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const tile = (value: string) => document.querySelector<HTMLButtonElement>('[data-choice="' + value + '"]')!;
const preview = () => document.querySelector('.route-preview')!.innerHTML;

it('compares every stroke against each background and silently reflects all six sliders', () => {
  const audio = vi.fn();
  vi.stubGlobal('AudioContext', audio);
  for (const style of ['dark', 'light', 'streets']) {
    tile(style).click();
    expect(displayPreferences().basemap).toBe(style);
    const samples = new Set<string>();
    for (const [id, preset] of Object.entries(ROUTE_PRESETS)) {
      tile(id).click();
      expect(displayPreferences()).toMatchObject({ preset: id, ...preset });
      expect(tile(id).getAttribute('aria-pressed')).toBe('true');
      samples.add(preview());
    }
    expect(samples.size).toBe(6);
    for (const slider of document.querySelectorAll<HTMLInputElement>('.display-advanced input[type="range"]')) {
      const old = preview();
      slider.value = slider.min;
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      expect(preview()).not.toBe(old);
      expect(displayPreferences().preset).toBe('custom');
      expect(document.querySelector('.advanced-sample')!.innerHTML).toBe(preview());
    }
    document.querySelector<HTMLButtonElement>('.display-reset')!.click();
    expect(displayPreferences().preset).toBe('crisp');
  }
  expect(audio).not.toHaveBeenCalled();
});

it('keeps previews non-mutating on focus, respects disabled controls and external updates', () => {
  const storage = vi.spyOn(Storage.prototype, 'setItem');
  tile('crisp').focus();
  tile('crisp').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  expect(document.activeElement).toBe(tile('neon'));
  expect(storage).not.toHaveBeenCalled();
  const native = document.querySelector<HTMLSelectElement>('[data-display="effects"]')!;
  native.disabled = true;
  localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify({ ...DEFAULT_DISPLAY, palette: 'ember' }));
  window.dispatchEvent(new StorageEvent('storage', { key: DISPLAY_STORAGE_KEY }));
  expect(tile('ember').getAttribute('aria-pressed')).toBe('true');
  expect(tile('minimal').disabled).toBe(true);
  tile('minimal').click();
  expect(displayPreferences().effects).toBe('spectacle');
  storage.mockImplementation(() => { throw new Error('Storage unavailable'); });
  tile('dotted').click();
  expect(displayPreferences().pattern).toBe('dotted');
});
