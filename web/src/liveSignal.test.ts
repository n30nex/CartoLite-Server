// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountSignal } from './liveSignal';
import { DISPLAY_EVENT } from './displayPreferences';

let badge: ReturnType<typeof mountSignal>;
let tally: HTMLElement;
let draws: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  document.body.innerHTML = '<main><header id="topbar"><span id="traffic-meter" data-level="0"></span></header></main>';
  draws = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), fillRect: draws,
  } as unknown as CanvasRenderingContext2D);
  badge = mountSignal(document.querySelector('main')!, document.body);
  tally = document.querySelector('.signal-tally')!;
});
afterEach(() => {
  badge.destroy();
  document.body.replaceChildren();
  delete document.documentElement.dataset.motion;
  delete document.body.dataset.qualityMode;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('stays idle on mount, coalesces bursts without losing totals and stops after the last packet', () => {
  expect(tally.dataset.total).toBe('0');
  expect(vi.getTimerCount()).toBe(0);
  for (let i = 0; i < 400; i++) badge.receive('Trace');
  expect(document.getElementById('traffic-meter')!.dataset.level).toBe('5');
  expect(vi.getTimerCount()).toBeLessThanOrEqual(4);
  vi.advanceTimersByTime(250);
  expect(tally.dataset.total).toBe('400');
  expect(draws).toHaveBeenCalled();
  vi.advanceTimersByTime(2600);
  expect(tally.dataset.sweeping).toBe('false');
  expect(document.getElementById('traffic-meter')!.dataset.level).toBe('0');
  expect(vi.getTimerCount()).toBe(0);
});

it('clears pending animation on hide and never plays the hidden interval on return', () => {
  badge.receive('ACK');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  badge.receive('Control');
  expect(vi.getTimerCount()).toBe(0);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(tally.dataset.total).toBe('2');
  expect(tally.dataset.sweeping).toBe('false');
  expect(draws).not.toHaveBeenCalled();
});

it('keeps accurate totals in reduced motion, low quality and live-layer off modes', () => {
  document.documentElement.dataset.motion = 'reduced';
  window.dispatchEvent(new Event(DISPLAY_EVENT));
  badge.receive('Text');
  document.documentElement.dataset.motion = 'full';
  document.body.dataset.qualityMode = 'low';
  badge.receive('Advert');
  document.body.dataset.qualityMode = 'full';
  badge.setMotionEnabled(false);
  badge.receive('ACK');
  vi.advanceTimersByTime(400);
  expect(draws).not.toHaveBeenCalled();
  expect(tally.dataset.total).toBe('3');
  badge.setMotionEnabled(true);
  badge.receive('Text');
  vi.advanceTimersByTime(100);
  expect(draws).toHaveBeenCalled();
  badge.destroy();
  expect(vi.getTimerCount()).toBe(0);
  expect(document.querySelector('.signal-tally')).toBeNull();
});

it('parks stale activity on a replacement snapshot while preserving the session tally', () => {
  badge.receive('Trace');
  badge.receive('Text');
  badge.resetActivity();
  expect(tally.dataset.total).toBe('2');
  expect(tally.dataset.sweeping).toBe('false');
  expect(document.getElementById('traffic-meter')!.dataset.level).toBe('0');
  expect(vi.getTimerCount()).toBe(0);
});
