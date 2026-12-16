// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { retirePreview, revealScene, revealSubject } from './sceneMotion';

const root = document.documentElement;
const canvas = document.createElement('canvas');
const card = document.createElement('section');
card.append(canvas);
canvas.className = 'follow-copy';
const animate = vi.fn(() => ({ onfinish: null, oncancel: null } as Animation));
Object.defineProperty(canvas, 'animate', { value: animate });

beforeEach(() => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  root.dataset.motion = 'full';
  animate.mockClear();
});
afterEach(() => {
  delete root.dataset.motion;
  delete root.dataset.effects;
  delete root.dataset.batterySaver;
  vi.restoreAllMocks();
});

it('keeps the mobile preview until handoff and uses only short, finite scene and subject reveals', () => {
  const remove = vi.fn();
  revealScene(canvas);
  revealSubject(card);
  retirePreview(canvas, remove);
  expect(animate).toHaveBeenCalledTimes(3);
  expect(animate).toHaveBeenCalledWith([{ opacity: 0.72 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
  expect(remove).not.toHaveBeenCalled();
  const fade = animate.mock.results[2]!.value as Animation;
  expect(fade.oncancel).toBe(remove);
  expect(fade.onfinish).toBe(remove);
});

it.each(['reduced', 'minimal', 'hidden', 'battery'])('skips transitions and removes the preview immediately when %s', mode => {
  if (mode === 'hidden') vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  if (mode === 'reduced') root.dataset.motion = 'reduced';
  if (mode === 'minimal') root.dataset.effects = 'minimal';
  if (mode === 'battery') root.dataset.batterySaver = 'true';
  const remove = vi.fn();
  revealScene(canvas);
  revealSubject(card);
  retirePreview(canvas, remove);
  expect(animate).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalledOnce();
});
