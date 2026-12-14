// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { confirmControl, displayMark, mountControlSignals, setControlState } from './controlSignals';
import { STATION_GLYPHS } from './stationIcons';

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  document.body.replaceChildren();
  delete document.documentElement.dataset.terminal;
  vi.useRealTimers();
});

it('keeps the accessible label and reuses the icon until the state changes', () => {
  const button = document.createElement('button');
  button.textContent = 'Follow';
  button.disabled = true;
  setControlState(button, 'follow', 'active');
  expect(button.getAttribute('aria-description')).toBe('Unavailable');
  button.disabled = false;
  setControlState(button, 'follow', 'active');
  const path = button.querySelector('path');
  expect(path).toBeTruthy();
  setControlState(button, 'follow', 'active');
  expect(button.querySelector('path')).toBe(path);
  setControlState(button, 'follow', 'held');
  expect(button.querySelector('path')!.getAttribute('d')).not.toBe(path!.getAttribute('d'));
  expect(button.getAttribute('aria-description')).toBe('On hold');
  expect(button.textContent).toBe('Follow');
  expect(button.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
});

it('replaces confirmations without letting an older timeout clear the new one', () => {
  vi.useFakeTimers();
  mountControlSignals();
  const status = document.querySelector('[role="status"]')!;
  confirmControl('Layers reset');
  expect(status.textContent).toBe('Layers reset');
  vi.advanceTimersByTime(1800);
  confirmControl('View reset');
  vi.advanceTimersByTime(700);
  expect(status.textContent).toBe('View reset');
  vi.advanceTimersByTime(1700);
  expect(status.textContent).toBe('');
  confirmControl('Display reset');
  window.dispatchEvent(new Event('pagehide'));
  expect(status.textContent).toBe('');
});

it('uses a single accessible name per action and identical map and legend glyphs', () => {
  document.body.innerHTML = `<button id="find-button"><svg aria-hidden="true"></svg>Find</button>
    <button id="layers-summary"><svg aria-hidden="true"></svg>Layers</button>
    <button id="display-button">${displayMark}Display</button>
    <div id="legend-items">
      <i class="node repeater"></i><i class="node companion"></i>
      <i class="node room"></i><i class="node sensor"></i>
    </div>`;
  mountControlSignals();
  expect([...document.querySelectorAll('button')].map(button => button.textContent)).toEqual(['Find', 'Layers', 'Display']);
  expect(document.querySelectorAll('button svg[aria-hidden=true]')).toHaveLength(3);
  const paths = [...document.querySelectorAll('#legend-items svg[aria-hidden=true] path')].map(el => el.getAttribute('d'));
  expect(paths).toEqual([STATION_GLYPHS.repeater, STATION_GLYPHS.companion, STATION_GLYPHS.room_server, STATION_GLYPHS.sensor]);
  expect(new Set(paths).size).toBe(4);
});

it('retains character marks instead of installing station sprites in Terminal', () => {
  document.body.innerHTML = '<div id="legend-items"><i class="node repeater"></i></div>';
  document.documentElement.dataset.terminal = 'true';
  mountControlSignals();
  expect(document.querySelector('#legend-items svg')).toBeNull();
});
