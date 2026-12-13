// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { confirmControl, mountControlSignals, setControlState } from './controlSignals';

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  document.body.replaceChildren();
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
