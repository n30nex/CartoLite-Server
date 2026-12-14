// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { terminalControls } from './terminalControls';
import { shade, TERMINAL_PRESETS, terminalPreset, type TerminalPreset } from './terminalProfile';

it('announces slider units and prevents incomplete colour codes from changing the saved palette', () => {
  const apply = vi.fn();
  const { settings } = terminalControls(terminalPreset('ansi'), apply);
  const hex = settings.querySelector<HTMLInputElement>('[aria-label="Terminal colour hex"]')!;
  const hint = settings.querySelector<HTMLElement>('#terminal-hex-help')!;
  const slider = (name: string) => settings.querySelector<HTMLInputElement>(`input[data-terminal="${name}"]`)!;
  expect(slider('uiScale').getAttribute('aria-valuetext')).toBe('100%');
  expect(slider('fontSize').getAttribute('aria-valuetext')).toBe('10px');
  slider('hue').value='145';
  slider('hue').dispatchEvent(new Event('input',{bubbles:true}));
  expect(slider('hue').getAttribute('aria-valuetext')).toBe('145°');
  apply.mockClear();
  hex.value = '#12';
  hex.dispatchEvent(new Event('input',{bubbles:true}));
  expect(hint.hidden).toBe(false);
  expect(hex.getAttribute('aria-invalid')).toBe('true');
  expect(hex.checkValidity()).toBe(false);
  expect(apply).not.toHaveBeenCalled();
  hex.value = '#123456';
  hex.dispatchEvent(new Event('input',{bubbles:true}));
  expect(hint.hidden).toBe(true);
  expect(hex.checkValidity()).toBe(true);
  expect(hex.getAttribute('aria-invalid')).toBe('false');
  expect(apply).toHaveBeenCalledTimes(1);
});

it('previews all six phosphors from the real profile and only applies on activation', () => {
  const apply = vi.fn();
  const { settings, sync } = terminalControls(terminalPreset('ansi'), apply);
  const sample = settings.querySelector<HTMLElement>('.terminal-preview')!;
  const chips = settings.querySelectorAll<HTMLButtonElement>('[data-phosphor]');
  expect(chips).toHaveLength(Object.keys(TERMINAL_PRESETS).length);
  expect(apply).not.toHaveBeenCalled();
  for (const chip of chips) {
    const id = chip.dataset.phosphor as TerminalPreset;
    const profile = terminalPreset(id);
    chip.click();
    expect(apply).toHaveBeenLastCalledWith(profile);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(settings.querySelectorAll('[data-phosphor][aria-pressed=true]')).toHaveLength(1);
    expect(sample.dataset.drawing).toBe(profile.glyphs);
    expect(sample.dataset.signal).toBe(profile.traffic);
    expect(sample.style.getPropertyValue('--sample-water')).toBe(shade(profile.colours.water, profile.mapBrightness));
    expect(sample.style.getPropertyValue('--sample-text')).toBe(profile.colours.text);
    expect(settings.querySelector<HTMLSelectElement>('[data-terminal="palette"]')!.value).toBe(id);
  }
  const remote = terminalPreset('cell');
  remote.colours.ink = '#334455';
  sync(remote);
  expect(sample.style.getPropertyValue('--sample-ink')).toBe('#334455');
  expect(settings.querySelector<HTMLElement>('.terminal-custom')!.hidden).toBe(false);
  expect(settings.querySelector('[data-phosphor][aria-pressed=true]')).toBeNull();
  expect(apply).toHaveBeenCalledTimes(chips.length);
  settings.querySelector<HTMLButtonElement>('[data-reset-terminal]')!.click();
  expect(apply).toHaveBeenLastCalledWith(terminalPreset('ansi'));
  expect(settings.querySelector<HTMLElement>('.terminal-custom')!.hidden).toBe(true);
});

it('previews the grid, weight, sizing, brightness and glow as the real controls change', () => {
  const apply = vi.fn();
  const { settings } = terminalControls(terminalPreset('ansi'), apply);
  const sample = settings.querySelector<HTMLElement>('.terminal-preview')!;
  const set = (name:string, value:string) => {
    const field = settings.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-terminal="${name}"]`)!;
    field.value = value;
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles:true }));
  };
  set('size','16'); set('glyphs','ascii'); set('font','vt323'); set('uiFont','pixel');
  set('weight','700'); set('fontSize','20'); set('uiScale','1.25');
  set('liveGlow','0.5'); set('mapBrightness','0.5'); set('labelBrightness','0.5');
  expect(sample.querySelector('pattern')!.getAttribute('width')).toBe('9.6');
  expect(sample.querySelector('.terminal-character')!.textContent).toBe('*');
  const property = (key:string) => sample.style.getPropertyValue('--sample-' + key);
  expect(property('font')).toContain('VT323');
  expect(property('ui')).toContain('Silkscreen');
  expect(property('weight')).toBe('700');
  expect(property('size')).toBe('20px');
  expect(property('ui-size')).toBe('13.75px');
  expect(property('glow')).toBe('1.5px');
  expect(property('water')).toBe(shade('#213c78',.5));
  expect(property('places')).toBe(shade('#a5b8c8',.5));
});
